import type { Actor, AuditLog } from "@basis-app/server";
import {
  AD_DOMAINS,
  ask,
  blockedHow,
  type DnsAnswer,
  RECORD_TYPES,
  type RecordType,
  type Transport,
} from "./dns.ts";
import { Fence, hostOf, listOf, RateLimit } from "./fence.ts";
import { browseMdns, searchSsdp, type ListenOptions } from "./listen.ts";
import {
  addressesOf,
  checkPorts,
  COMMON_PORTS,
  identifyHttp,
  KNOCK_PORTS,
  knockHosts,
  SCAN_HOSTS_MAX,
  SCAN_PORTS_MAX,
} from "./scan.ts";
import { checkCertificate, DEFAULT_PORTS, PROTOCOLS, type TlsProtocol } from "./tls.ts";

/**
 * CustosHome's API for the network tool packages (ADR 0002, decisions 3 and 4), answered to package code that calls
 * `api` with its service account. Each path needs the right the package declared and the owner confirmed at
 * install (`network.tls`, `network.dns`); targets must pass the fence of the package's own settings ("Allowed
 * ranges", and the names the owner lists). Every call is in the log with who, what and how many, never answers.
 *
 * - `POST /network/tls`          `{ host, address?, port?, protocol? }` → the certificate check; `address` is where to
 *                                 connect (a reverse proxy), `host` the name sent as SNI and checked
 * - `POST /network/dns`          `{ name, type?, server, transport?, port?, serverName? }` → one answer
 * - `POST /network/dns/compare`  `{ name, type?, servers: [{ server, transport?, … }] }` → one answer per server
 * - `POST /network/adblock`      `{ server, transport?, … }` → which known ad domains the server blocks, and how
 * - `POST /network/mdns`         `{ seconds? }` → the services devices announce over mDNS
 * - `POST /network/ssdp`         `{ seconds?, target? }` → the devices that answer an SSDP search
 * - `POST /network/ping`         `{ targets, ports? }` → which addresses answer a TCP knock
 * - `POST /network/ports`        `{ host, ports? }` → open, closed or filtered per port
 * - `POST /network/http`         `{ host, port?, tls? }` → status, title and server line of the web page
 */

/** The rights of package code that CustosHome offers (registry.yaml `code.rights`, the same names). */
export const NETWORK_RIGHTS = {
  "network.tls": "custoshome.right.network.tls",
  "network.dns": "custoshome.right.network.dns",
  "network.listen": "custoshome.right.network.listen",
  "network.scan": "custoshome.right.network.scan",
} as const;

/** Labels of the rights in the install preview; added to the package manager's texts (`TEXTS_EN`, `TEXTS_DE`). */
export const NETWORK_RIGHT_TEXTS = {
  en: {
    "custoshome.right.network.tls":
      "Check the certificates of servers in the home network and of names you list",
    "custoshome.right.network.dns":
      "Ask DNS servers in the home network and those you list (names to look up are free)",
    "custoshome.right.network.listen":
      "Ask which devices of the home network announce themselves (mDNS, SSDP) and read their UPnP description",
    "custoshome.right.network.scan":
      "Knock on addresses and ports of the home network and read the title of web pages (at most 256 addresses)",
  },
  de: {
    "custoshome.right.network.tls":
      "Zertifikate von Servern im Heimnetz und von Namen, die du einträgst, prüfen",
    "custoshome.right.network.dns":
      "DNS-Server im Heimnetz und die, die du einträgst, befragen (die gefragten Namen sind frei)",
    "custoshome.right.network.listen":
      "Fragen, welche Geräte im Heimnetz sich melden (mDNS, SSDP), und ihre UPnP-Beschreibung lesen",
    "custoshome.right.network.scan":
      "An Adressen und Ports im Heimnetz anklopfen und den Titel von Webseiten lesen (höchstens 256 Adressen)",
  },
} as const;

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}

export interface ApiAnswer {
  readonly status: number;
  readonly body: Uint8Array;
}

export interface NetworkApiOptions {
  readonly log: AuditLog;
  /** The rights of the service account that asks (its package's confirmed `code.rights`). */
  rightsOf(actor: Actor): Promise<readonly string[]>;
  /** The saved settings of the package that asks (`ranges`, `hosts`, `servers`). */
  settingsOf(packageId: string): Promise<Readonly<Record<string, unknown>>>;
  /** The ranges other network packages name ("Allowed ranges"); used by a package whose own setting is empty. */
  sharedRanges?(): Promise<readonly string[]>;
  /** For tests. */
  readonly resolve?: (host: string) => Promise<string[]>;
  readonly own?: () => string[];
  readonly fetch?: typeof fetch;
  readonly clock?: () => number;
  /** For tests: where mDNS and SSDP questions go instead of the multicast groups. */
  readonly listenTargets?: { mdns: ListenOptions["target"]; ssdp: ListenOptions["target"] };
}

const enc = new TextEncoder();
const reply = (status: number, body: unknown): ApiAnswer => ({
  status,
  body: enc.encode(JSON.stringify(body)),
});

/** DNS: at most 60 lookups a minute and 50 names a call; TLS: at most 30 checks a minute. Per package. */
export const DNS_PER_MINUTE = 60;
export const DNS_PER_CALL = 50;
export const TLS_PER_MINUTE = 30;
/** mDNS and SSDP: at most 10 a minute per package, one at a time in all of CustosHome, 1 to 10 seconds each. */
export const LISTEN_PER_MINUTE = 10;
/** Scans: at most 10 a minute per package, one at a time in all of CustosHome, 60 seconds each. */
export const SCANS_PER_MINUTE = 10;
const SCAN_MS = 60_000;
/** A search or scan waits at most this long for the one before it, then says it is busy. */
export const WAIT_MS = 30_000;
const TRANSPORTS: readonly Transport[] = ["udp", "tcp", "dot", "doh"];

const str = (x: unknown, max = 255) =>
  typeof x === "string" && x.trim() && x.length <= max ? x.trim() : null;
const int = (x: unknown, min: number, max: number) =>
  typeof x === "number" && Number.isInteger(x) && x >= min && x <= max ? x : null;

interface Server {
  server: string;
  transport: Transport;
  port?: number;
  serverName?: string;
  /** How the server as written was understood (a web page address …). */
  note?: string;
}

/** The transport a scheme names: `tls://` is DNS over TLS, `https://` DNS over HTTPS. */
const SCHEMES: Record<string, Transport> = {
  udp: "udp",
  tcp: "tcp",
  tls: "dot",
  dot: "dot",
  https: "doh",
};

/**
 * A server as the owner or the assistant writes it, made plain: `tls://dns.home.example` asks over DNS over TLS,
 * `192.168.1.2:5353` on that port, and the address of a web page (`http://192.168.1.2:8085`, AdGuard Home's or
 * Pi-hole's) means its host on port 53: the port of a web page is never the DNS port.
 */
export function plainServer(
  server: string,
  transport: Transport | undefined,
): { server: string; transport: Transport; port?: number; note?: string } {
  const s = server.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//iu.exec(s)?.[1]?.toLowerCase();
  if (scheme === "https" && (transport === undefined || transport === "doh"))
    return { server: s, transport: "doh" };
  const host = hostOf(s);
  const port = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:\[[^\]]+\]|[^:/[\]]+):(\d{1,5})(?:[/?#]|$)/iu.exec(
    s,
  )?.[1];
  if (scheme === "http" || scheme === "https")
    return {
      server: host,
      transport: transport ?? "udp",
      note: `${s} is the address of a web page; asked ${host} on the DNS port instead`,
    };
  return {
    server: host,
    transport: transport ?? (scheme ? SCHEMES[scheme] : undefined) ?? "udp",
    ...(port ? { port: Number(port) } : {}),
  };
}

function serverOf(x: unknown): Server | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (o.transport !== undefined && !TRANSPORTS.includes(o.transport as Transport)) return null;
  const given = str(o.server, 2000);
  if (!given) return null;
  const plain = plainServer(given, o.transport as Transport | undefined);
  const { server, transport } = plain;
  if (!server) return null;
  if (transport === "doh" && !server.startsWith("https://")) return null;
  const port = o.port === undefined ? plain.port : int(o.port, 1, 65535);
  if (port === null) return null;
  const serverName = o.serverName === undefined ? undefined : str(o.serverName);
  if (serverName === null) return null;
  return {
    server,
    transport,
    ...(port !== undefined ? { port } : {}),
    ...(serverName ? { serverName } : {}),
    ...(plain.note ? { note: plain.note } : {}),
  };
}

/**
 * An OpenSSL error said plainly. Alert 112 (unrecognized name): the server, often a reverse proxy, serves no site
 * for the name sent as SNI, or got none because the host was an address.
 */
export function plainTlsError(message: string, host: string): string {
  if (/unrecognized name|alert number 112/iu.test(message))
    return /^[\d.:[\]]+$/u.test(host)
      ? "the server wants a name (SNI) and an address sends none: name the host it serves and give the address apart"
      : `the server serves no site for ${host} (TLS alert 112, unrecognized name)`;
  const alert = /alert number (\d+)/u.exec(message);
  const reason = /:([a-z0-9 ]+):[^:]*:\d+:SSL alert/iu.exec(message)?.[1];
  if (alert)
    return `the server ended the handshake (TLS alert ${alert[1]}${reason ? `, ${reason}` : ""})`;
  return message.trim();
}

export function networkApi(o: NetworkApiOptions) {
  const dnsLimit = new RateLimit(DNS_PER_MINUTE, 60_000, o.clock);
  const tlsLimit = new RateLimit(TLS_PER_MINUTE, 60_000, o.clock);
  const listenLimit = new RateLimit(LISTEN_PER_MINUTE, 60_000, o.clock);
  const scanLimit = new RateLimit(SCANS_PER_MINUTE, 60_000, o.clock);

  const fenceFor = async (packageId: string, names: "hosts" | "servers") => {
    const s = await o.settingsOf(packageId);
    const own = listOf(s.ranges);
    return new Fence({
      ranges: own,
      ...(own.length === 0 && o.sharedRanges ? { shared: await o.sharedRanges() } : {}),
      names: listOf(s[names]),
      ...(o.resolve ? { resolve: o.resolve } : {}),
      ...(o.own ? { own: o.own } : {}),
    });
  };

  /** What a refusal tells about the fence: its ranges, where they come from, and entries not taken. */
  const about = (fence: Fence) => ({
    ranges: fence.ranges,
    from: fence.from,
    ...(fence.refused.length ? { refused: fence.refused } : {}),
  });

  /**
   * One search (mDNS, SSDP) or one scan at a time in all of CustosHome: the next one waits for the one before, at
   * most `WAIT_MS`, instead of failing at once.
   */
  const queue = () => {
    let tail: Promise<void> = Promise.resolve();
    return async <T>(work: () => Promise<T>): Promise<T | "busy"> => {
      const before = tail;
      let done!: () => void;
      const mine = new Promise<void>((r) => (done = r));
      tail = before.then(() => mine);
      let timer: NodeJS.Timeout | undefined;
      const waited = await Promise.race([
        before.then(() => true),
        new Promise<false>((r) => (timer = setTimeout(() => r(false), WAIT_MS))),
      ]);
      clearTimeout(timer);
      if (!waited) {
        // Give up the place: the one after waits only for the one before.
        void before.then(done);
        return "busy";
      }
      try {
        return await work();
      } finally {
        done();
      }
    };
  };
  const listenQueue = queue();
  const scanQueue = queue();

  const logged = (
    actor: Actor,
    action: string,
    target: string,
    result: "ok" | "refused" | "failed",
    details: Record<string, unknown>,
  ) =>
    o.log.record({
      actor: actor.account?.id ?? null,
      via: actor.via,
      viaId: actor.viaId,
      action,
      target,
      result,
      details,
    });

  /** A DNS server passes the fence: its address (or the host of a DoH URL) inside, or listed. */
  const serverAllowed = async (fence: Fence, s: Server) => {
    const host = s.transport === "doh" ? new URL(s.server).hostname : s.server;
    if (fence.listed(s.server) || fence.listed(host)) return { ok: true as const, address: host };
    const f = await fence.check(host);
    return f.ok
      ? { ok: true as const, address: s.transport === "doh" ? host : f.addresses[0]! }
      : { ok: false as const, reason: f.reason };
  };

  const askAt = (name: string, type: RecordType, s: Server, address: string) =>
    ask({
      name,
      type,
      server: s.transport === "doh" ? s.server : address,
      transport: s.transport,
      ...(s.port ? { port: s.port } : {}),
      ...(s.serverName ? { serverName: s.serverName } : {}),
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });

  return async (actor: Actor, request: ApiRequest): Promise<ApiAnswer | null> => {
    const path = request.path.replace(/\/+$/u, "");
    if (!path.startsWith("/network/")) return null;
    if (request.method.toUpperCase() !== "POST") return reply(405, { error: "POST only" });
    const pkg = actor.viaId;
    if (actor.via !== "service" || !pkg) return reply(403, { error: "package code only" });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const rights = await o.rightsOf(actor);

    if (path === "/network/tls") {
      if (!rights.includes("network.tls"))
        return reply(403, { error: "right network.tls missing" });
      const host = str(body.host);
      const via = body.address === undefined ? undefined : str(body.address);
      const protocol = (body.protocol ?? "https") as TlsProtocol;
      const port = body.port === undefined ? DEFAULT_PORTS[protocol] : int(body.port, 1, 65535);
      if (!host || via === null || !PROTOCOLS.includes(protocol) || port === null)
        return reply(400, { error: "host, address, port or protocol not valid" });
      const fence = await fenceFor(pkg, "hosts");
      // With an address (a reverse proxy in the home network), that address must pass the fence; the host is then
      // only the name sent as SNI and checked against the certificate, wherever it resolves.
      const f = await fence.check(via ? hostOf(via) : host);
      if (!f.ok) {
        await logged(actor, "network.tls", host, "refused", { port, protocol, reason: f.reason });
        return reply(403, {
          error: "outside the allowed ranges",
          reason: f.reason,
          ...(via ? { address: via } : {}),
          ...about(fence),
        });
      }
      if (!tlsLimit.take(pkg)) return reply(429, { error: "too many checks, at most 30 a minute" });
      try {
        const check = await checkCertificate({ host, address: f.addresses[0]!, port, protocol });
        await logged(actor, "network.tls", host, "ok", { port, protocol });
        return reply(200, check);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await logged(actor, "network.tls", host, "failed", {
          port,
          protocol,
          error: message.slice(0, 120),
        });
        return reply(502, { error: plainTlsError(message, host) });
      }
    }

    if (path === "/network/dns" || path === "/network/dns/compare" || path === "/network/adblock") {
      if (!rights.includes("network.dns"))
        return reply(403, { error: "right network.dns missing" });
      const type = (body.type ?? "A") as RecordType;
      if (!RECORD_TYPES.includes(type)) return reply(400, { error: "type not valid" });
      const servers =
        path === "/network/dns/compare"
          ? Array.isArray(body.servers)
            ? body.servers.slice(0, 10).map(serverOf)
            : []
          : [serverOf(body)];
      if (servers.length === 0 || servers.some((s) => !s))
        return reply(400, { error: "server not valid" });
      const names =
        path === "/network/adblock"
          ? Array.isArray(body.domains) && body.domains.length
            ? body.domains.map((d) => str(d)).filter((d): d is string => !!d)
            : [...AD_DOMAINS]
          : [str(body.name)].filter((d): d is string => !!d);
      if (names.length === 0) return reply(400, { error: "name missing" });
      if (names.length > DNS_PER_CALL) return reply(400, { error: "at most 50 names a call" });
      const fence = await fenceFor(pkg, "servers");
      const allowed: { s: Server; address: string }[] = [];
      for (const s of servers as Server[]) {
        const a = await serverAllowed(fence, s);
        if (!a.ok) {
          await logged(actor, "network.dns", s.server, "refused", { reason: a.reason });
          return reply(403, {
            error: "server outside the allowed ranges",
            server: s.server,
            reason: a.reason,
            ...about(fence),
          });
        }
        allowed.push({ s, address: a.address });
      }
      const lookups = names.length * allowed.length;
      if (!dnsLimit.take(pkg, lookups))
        return reply(429, { error: "too many lookups, at most 60 a minute" });
      const one = async (name: string, s: Server, address: string) => {
        try {
          return {
            server: s.server,
            transport: s.transport,
            ...(s.note ? { note: s.note } : {}),
            name,
            ...(await askAt(name, type, s, address)),
          };
        } catch (error) {
          return {
            server: s.server,
            transport: s.transport,
            ...(s.note ? { note: s.note } : {}),
            name,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      };
      const target = allowed.map((a) => a.s.server).join(", ");
      if (path === "/network/adblock") {
        const { s, address } = allowed[0]!;
        const results = await Promise.all(names.map((n) => one(n, s, address)));
        const lines = results.map((r) => ({
          name: r.name,
          ...("error" in r
            ? { error: r.error, blocked: null }
            : { rcode: r.rcode, blocked: blockedHow(r as DnsAnswer), answers: r.answers }),
        }));
        const blocked = lines.filter((l) => l.blocked).length;
        await logged(actor, "network.adblock", target, "ok", { names: names.length, blocked });
        return reply(200, {
          server: s.server,
          transport: s.transport,
          blocked,
          of: lines.length,
          results: lines,
        });
      }
      const results = await Promise.all(
        allowed.map(({ s, address }) => one(names[0]!, s, address)),
      );
      await logged(actor, "network.dns", target, "ok", {
        name: names[0],
        type,
        servers: allowed.length,
      });
      return reply(200, path === "/network/dns" ? results[0] : { name: names[0], type, results });
    }
    if (path === "/network/mdns" || path === "/network/ssdp") {
      if (!rights.includes("network.listen"))
        return reply(403, { error: "right network.listen missing" });
      const seconds = body.seconds === undefined ? 3 : int(body.seconds, 1, 10);
      const target = body.target === undefined ? "ssdp:all" : str(body.target, 200);
      if (seconds === null || target === null || /[\r\n]/u.test(target))
        return reply(400, { error: "seconds (1 to 10) or target not valid" });
      if (!listenLimit.take(pkg))
        return reply(429, { error: "too many searches, at most 10 a minute" });
      const fence = await fenceFor(pkg, "hosts");
      const action = path === "/network/mdns" ? "network.mdns" : "network.ssdp";
      const answer = await listenQueue(async () => {
        try {
          const common = { ms: seconds * 1000, accept: (a: string) => fence.inside(a) };
          if (path === "/network/mdns") {
            const services = await browseMdns({
              ...common,
              ...(o.listenTargets?.mdns ? { target: o.listenTargets.mdns } : {}),
            });
            await logged(actor, action, fence.ranges.join(", "), "ok", {
              seconds,
              services: services.length,
            });
            return reply(200, { seconds, ...about(fence), services });
          }
          const devices = await searchSsdp({
            ...common,
            target_st: target,
            ...(o.fetch ? { fetch: o.fetch } : {}),
            ...(o.listenTargets?.ssdp ? { target: o.listenTargets.ssdp } : {}),
          });
          await logged(actor, action, fence.ranges.join(", "), "ok", {
            seconds,
            target,
            devices: devices.length,
          });
          return reply(200, { seconds, target, ...about(fence), devices });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await logged(actor, action, fence.ranges.join(", "), "failed", {
            error: message.slice(0, 120),
          });
          return reply(502, { error: message });
        }
      });
      return answer === "busy"
        ? reply(429, { error: "another search is still running, try again shortly" })
        : answer;
    }
    if (path === "/network/ping" || path === "/network/ports" || path === "/network/http") {
      if (!rights.includes("network.scan"))
        return reply(403, { error: "right network.scan missing" });
      const fence = await fenceFor(pkg, "hosts");
      const action = `network.${path.slice("/network/".length)}`;
      const ports = (x: unknown, max: number) =>
        Array.isArray(x) && x.length >= 1 && x.length <= max
          ? x.every((p) => int(p, 1, 65535) !== null)
            ? [...new Set(x as number[])]
            : null
          : null;
      // What to knock on, checked against the fence before anything is sent.
      let addresses: string[];
      let host = "";
      let portList: number[] = [];
      if (path === "/network/ping") {
        const targets = str(body.targets, 2000);
        const list = targets ? addressesOf(targets) : null;
        if (!list)
          return reply(400, {
            error: `targets not valid: IPv4 addresses, ranges like 192.168.1.0/24 or 192.168.1.10-40, at most ${SCAN_HOSTS_MAX}`,
          });
        portList = body.ports === undefined ? [...KNOCK_PORTS] : (ports(body.ports, 10) ?? []);
        if (!portList.length) return reply(400, { error: "ports: 1 to 10 port numbers" });
        addresses = list;
        const outside = list.filter((a) => !fence.inside(a));
        if (outside.length) {
          await logged(actor, action, targets!, "refused", { outside: outside.length });
          return reply(403, {
            error: "outside the allowed ranges",
            outside: outside.slice(0, 5),
            ...about(fence),
          });
        }
      } else {
        host = str(body.host) ?? "";
        if (path === "/network/ports")
          portList =
            body.ports === undefined
              ? [...COMMON_PORTS]
              : (ports(body.ports, SCAN_PORTS_MAX) ?? []);
        else {
          const tls = body.tls === true;
          const p = body.port === undefined ? (tls ? 443 : 80) : int(body.port, 1, 65535);
          portList = p === null ? [] : [p];
        }
        if (!host || !portList.length)
          return reply(400, {
            error: `host and ports (1 to ${SCAN_PORTS_MAX} port numbers) needed`,
          });
        const f = await fence.check(host);
        // Only the ranges count here: a scan never goes to a listed public name.
        if (!f.ok || !f.addresses.every((a) => fence.inside(a))) {
          await logged(actor, action, host, "refused", { reason: f.ok ? "outside" : f.reason });
          return reply(403, {
            error: "outside the allowed ranges",
            reason: f.ok ? "outside" : f.reason,
            ...about(fence),
          });
        }
        addresses = [f.addresses[0]!];
      }
      if (!scanLimit.take(pkg)) return reply(429, { error: "too many scans, at most 10 a minute" });
      const target = path === "/network/ping" ? str(body.targets, 2000)! : host;
      const answer = await scanQueue(async () => {
        const started = Date.now();
        try {
          const work = (async () => {
            if (path === "/network/ping") {
              const hosts = await knockHosts(addresses, portList);
              const up = hosts.filter((h) => h.up);
              await logged(actor, action, target, "ok", {
                addresses: addresses.length,
                ports: portList.length,
                up: up.length,
              });
              return { targets: target, ports: portList, checked: addresses.length, up };
            }
            if (path === "/network/ports") {
              const states = await checkPorts(addresses[0]!, portList);
              const open = states.filter((x) => x.state === "open");
              await logged(actor, action, host, "ok", {
                ports: portList.length,
                open: open.length,
              });
              return { host, address: addresses[0], checked: portList.length, ports: states };
            }
            const tls = body.tls === true;
            const identity = await identifyHttp({
              host,
              address: addresses[0]!,
              port: portList[0]!,
              tls,
            });
            await logged(actor, action, host, "ok", { port: portList[0], tls });
            return { host, address: addresses[0], port: portList[0], ...identity };
          })();
          const answer = await Promise.race([
            work,
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error("the scan took longer than 60 seconds")),
                SCAN_MS,
              ).unref(),
            ),
          ]);
          return reply(200, { ...answer, ms: Date.now() - started });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await logged(actor, action, target, "failed", { error: message.slice(0, 120) });
          return reply(502, { error: message });
        }
      });
      return answer === "busy"
        ? reply(429, { error: "another scan is still running, try again shortly" })
        : answer;
    }
    return reply(404, { error: "no such path" });
  };
}
