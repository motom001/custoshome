/**
 * Finding the systems of a home (ADR 0002): packages name the signs they are recognised by (content kind
 * `discovery`), finders are installed packages with the read tool `<package>.discovery.findings`, and the page "Found"
 * shows which package fits what was found. Only reads: installing and entering access data stay with the admin.
 *
 * The signs of every package of the catalogue come from the signed catalogue (`key` and `name` of each content
 * item), so a package matches before it is installed. Its `values` (patterns for settings) are read from the
 * installed content, to show the address to enter.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect } from "node:net";
import type {
  Catalogue,
  ContentKind,
  Logger,
  PackageManager,
  PackageToolHandle,
} from "@basis-app/packages";

import type { DiscoveryView, Suggestion } from "./found.ts";

export type { DiscoveryView, Suggestion };
export const DISCOVERY_KIND = "discovery";
/** CustosHome's own image: its container is no finding. */
export const OWN_IMAGE = "ghcr.io/motom001/custoshome";
/** The read tool a finder brings, after the package id: `docker.discovery.findings`. */
export const FINDINGS_TOOL = "discovery.findings";
const TYPES = ["docker.image", "mdns", "ssdp", "http.title", "port", "mac"] as const;
/** Signs that only hint (a port, the maker of a network card): shown under "Maybe". */
const HINT_TYPES = new Set(["port", "mac"]);
const SIGNS_MAX = 50;
const FINDINGS_MAX = 500;
const TEXT_MAX = 300;
const HIDDEN_KEY = "custoshome.discovery.hidden";
const HIDDEN_MAX = 500;
const FINDER_MS = 20_000;

/** One sign of a package: `key` is `<type>:<value>`, e.g. `docker.image:ghcr.io/motom001/ablago`. */
export interface Sign {
  type: string;
  value: string;
  name: string;
  /** Patterns for settings by setting key, e.g. `{ address: "http://{host}:{port}" }`. */
  values: Record<string, string>;
  hint: boolean;
}

/** What a finder found. `host` empty: on the host Docker runs on. */
export interface Finding {
  type: string;
  value: string;
  source: string;
  host?: string;
  port?: number;
  /** Docker: addresses on Docker networks, unpublished ports, network mode, domain-like names, state line. */
  networks?: Array<{ name: string; ip: string }>;
  private?: number[];
  mode?: string;
  domains?: string[];
  status?: string;
  /** Package id of the finder. */
  finder: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const cut = (s: string) => s.slice(0, TEXT_MAX);
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const DOMAIN =
  /^(?=.{4,200}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

/** Addresses CustosHome may knock on to check a finding: private IPv4 ranges and loopback only. */
export function privateAddress(ip: string): boolean {
  const m = IPV4.exec(ip);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** One way to reach a finding, in the order CustosHome tries them. */
export interface Candidate {
  host: string;
  port: number;
  /** published: a port Docker publishes; network: the address on a Docker network; domain: a name. */
  kind: "published" | "network" | "host" | "domain";
}

/** The port a pattern for settings names itself ("https://{host}:8043"), if any. */
export function patternPort(pattern: string): number | undefined {
  const m = /\{host\}:(\d{1,5})(?:\/|$)/.exec(pattern);
  const n = m ? Number(m[1]) : NaN;
  return n > 0 && n < 65536 ? n : undefined;
}

/** Host and port of an address in a setting ("https://192.168.1.30:8043/", "192.168.1.30:8043"), or null. */
export function addressOf(text: string): { host: string; port: number } | null {
  const t = text.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `tcp://${t}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const fallback: Record<string, number> = { "http:": 80, "https:": 443, "ws:": 80, "wss:": 443 };
  const port = url.port ? Number(url.port) : fallback[url.protocol];
  return host && port ? { host, port } : null;
}

/**
 * Whether a setting already points at this way to the service. The same host and port, or a domain by name. A way
 * on the Docker host (a published port, the host's network) also counts when the setting names the same port on any
 * private address: the host's own address in the home and the Docker gateway CustosHome sees are the same machine.
 */
export function sameService(c: Candidate, text: string): boolean {
  if (text.includes(show(c))) return true;
  // An address alone: the usual port is meant (a NAS in the settings of a file server package).
  if (c.kind !== "domain" && text.trim().toLowerCase() === c.host.toLowerCase()) return true;
  const a = addressOf(text);
  if (!a) return false;
  if (c.kind === "domain") return a.host === c.host.toLowerCase();
  if (a.port !== c.port) return false;
  if (a.host === c.host.toLowerCase()) return true;
  return (c.kind === "published" || c.kind === "host") && privateAddress(a.host);
}

/** Ports a web interface usually listens on, the likeliest first. */
const WEB_PORTS = [80, 443, 8080, 8443, 3000, 8000, 8123, 5000, 9000, 8081, 8888];

/**
 * The ports worth a knock, at most four: those the package's patterns name, then the container's ports that look
 * like a web interface, then the rest. So a DNS server is reached on 80 or 3000, not on 53.
 */
export function rankPorts(pattern: number[], own: number[]): number[] {
  const web = (p: number) => {
    const i = WEB_PORTS.indexOf(p);
    return i < 0 ? WEB_PORTS.length : i;
  };
  const rest = [...own].sort((a, b) => web(a) - web(b) || a - b);
  return [...new Set([...pattern, ...rest])].slice(0, 4);
}

/**
 * The ways to reach a finding (ADR 0002): a published port on the Docker host, the container's address on its
 * Docker networks with the ports it listens on, the host itself with the host's network, then names that look like a
 * domain (a reverse proxy in front). At most eight, each once.
 */
export function candidates(f: Finding, dockerHost: string, ports: number[]): Candidate[] {
  const out: Candidate[] = [];
  const add = (c: Candidate) => {
    if (out.length < 8 && !out.some((o) => o.host === c.host && o.port === c.port)) out.push(c);
  };
  const listen = rankPorts(ports, f.private ?? []);
  if (f.port) add({ host: f.host || dockerHost, port: f.port, kind: "published" });
  for (const n of f.networks ?? [])
    for (const port of listen) add({ host: n.ip, port, kind: "network" });
  if (f.mode === "host") for (const port of listen) add({ host: dockerHost, port, kind: "host" });
  for (const d of f.domains ?? []) add({ host: d, port: 443, kind: "domain" });
  return out;
}

/** Whether something answers on a TCP port, within `ms`: only the knock, nothing is sent. */
export function tcpProbe(host: string, port: number, ms = 1500): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const end = (ok: boolean) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(ms, () => end(false));
    socket.once("connect", () => end(true));
    socket.once("error", () => end(false));
  });
}

const show = (c: Candidate) =>
  c.kind === "domain" ? c.host : `${c.host.includes(":") ? `[${c.host}]` : c.host}:${c.port}`;

/** Splits `type:value` at the first colon; null if the type is unknown or the value empty. */
export function parseSignKey(key: string): { type: string; value: string } | null {
  const i = key.indexOf(":");
  if (i < 0) return null;
  const type = key.slice(0, i).trim();
  const value = key.slice(i + 1).trim();
  if (!(TYPES as readonly string[]).includes(type) || !value || value.length > TEXT_MAX)
    return null;
  return { type, value };
}

/** Problems of a `discovery` content; none: it can be installed. */
export function checkDiscovery(content: unknown): string[] {
  if (!Array.isArray(content)) return ["discovery must be a list of signs."];
  if (content.length > SIGNS_MAX) return [`discovery holds at most ${SIGNS_MAX} signs.`];
  const problems: string[] = [];
  content.forEach((x, i) => {
    if (!isObj(x)) return void problems.push(`sign ${i + 1} must be a map.`);
    if (typeof x.key !== "string" || !parseSignKey(x.key))
      problems.push(`sign ${i + 1}: key must be <type>:<value>, type one of ${TYPES.join(", ")}.`);
    if (typeof x.name !== "string" || !x.name.trim())
      problems.push(`sign ${i + 1}: name is missing.`);
    if (x.values !== undefined) {
      if (!isObj(x.values) || !Object.values(x.values).every((v) => typeof v === "string"))
        problems.push(`sign ${i + 1}: values must map setting keys to text.`);
    }
    if (x.hint !== undefined && typeof x.hint !== "boolean")
      problems.push(`sign ${i + 1}: hint is true or false.`);
  });
  return problems;
}

/** The signs of a `discovery` content as installed; invalid entries are left out. */
export function readSigns(content: unknown): Sign[] {
  if (!Array.isArray(content)) return [];
  const out: Sign[] = [];
  for (const x of content.slice(0, SIGNS_MAX)) {
    if (!isObj(x) || typeof x.key !== "string") continue;
    const k = parseSignKey(x.key);
    if (!k) continue;
    const values: Record<string, string> = {};
    if (isObj(x.values))
      for (const [key, v] of Object.entries(x.values)) if (typeof v === "string") values[key] = v;
    out.push({
      ...k,
      name: typeof x.name === "string" ? cut(x.name) : k.value,
      values,
      hint: x.hint === true || HINT_TYPES.has(k.type),
    });
  }
  return out;
}

/** An image without registry defaults, tag and digest: `docker.io/library/nginx:1.27` → `nginx`. */
export function imageName(image: string): string {
  let s = image.trim().toLowerCase();
  const at = s.indexOf("@");
  if (at >= 0) s = s.slice(0, at);
  const slash = s.lastIndexOf("/");
  const colon = s.lastIndexOf(":");
  if (colon > slash) s = s.slice(0, colon);
  if (s.startsWith("docker.io/")) s = s.slice("docker.io/".length);
  if (s.startsWith("index.docker.io/")) s = s.slice("index.docker.io/".length);
  if (s.startsWith("library/")) s = s.slice("library/".length);
  return s;
}

/** Whether a sign fits a finding. */
export function matches(sign: { type: string; value: string }, f: Finding): boolean {
  if (sign.type !== f.type) return false;
  switch (sign.type) {
    case "docker.image":
      return imageName(f.value) === imageName(sign.value);
    case "mac": {
      const norm = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, "");
      return norm(f.value).startsWith(norm(sign.value));
    }
    case "http.title":
      return f.value.toLowerCase().includes(sign.value.toLowerCase());
    default:
      return f.value.toLowerCase() === sign.value.toLowerCase();
  }
}

/** Fills `{host}` and `{port}`; null if the pattern needs a port the finding does not have. */
export function fill(pattern: string, host: string, port?: number): string | null {
  if (pattern.includes("{port}") && !port) return null;
  const h = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  // A pattern "http://{host}:{port}" on a TLS port means https.
  const scheme =
    port && (port === 443 || port === 8443) && pattern.startsWith("http://{host}:{port}")
      ? pattern.replace("http://", "https://")
      : pattern;
  return scheme.replaceAll("{host}", h).replaceAll("{port}", port ? String(port) : "");
}

/**
 * The address under which CustosHome reaches ports Docker publishes on all addresses of its host: inside a
 * container on a bridge network the default gateway (the host); with the host's network, the host itself.
 */
export function dockerHostAddress(route = "/proc/net/route"): string {
  const own = process.env.DOCKER_HOST_ADDRESS?.trim();
  if (own) return own;
  try {
    for (const line of readFileSync(route, "utf8").split("\n").slice(1)) {
      const [, destination, gateway] = line.trim().split(/\s+/);
      if (destination !== "00000000" || !gateway || gateway.length !== 8) continue;
      const ip = [3, 2, 1, 0].map((i) => parseInt(gateway.slice(i * 2, i * 2 + 2), 16)).join(".");
      // Docker's bridge networks lie in 172.16.0.0/12; a gateway elsewhere is the router of the home network.
      const [a, b] = ip.split(".").map(Number);
      if (a === 172 && b! >= 16 && b! <= 31) return ip;
    }
  } catch {
    // Not Linux, or no /proc: CustosHome runs on the host itself.
  }
  return "127.0.0.1";
}

/** Reads the answer of a finder: `data.findings`, a list. */
export function readFindings(data: unknown, finder: string): Finding[] {
  const list = isObj(data) && Array.isArray(data.findings) ? data.findings : [];
  const out: Finding[] = [];
  for (const x of list.slice(0, FINDINGS_MAX)) {
    if (!isObj(x) || typeof x.type !== "string" || typeof x.value !== "string" || !x.value)
      continue;
    const port = typeof x.port === "number" && x.port > 0 && x.port < 65536 ? x.port : undefined;
    const networks = Array.isArray(x.networks)
      ? x.networks
          .filter((n): n is Obj => isObj(n) && typeof n.ip === "string" && IPV4.test(n.ip))
          .slice(0, 8)
          .map((n) => ({ name: typeof n.name === "string" ? cut(n.name) : "", ip: n.ip as string }))
      : [];
    const priv = Array.isArray(x.private)
      ? x.private.filter((n): n is number => Number.isInteger(n) && n > 0 && n < 65536).slice(0, 8)
      : [];
    const domains = Array.isArray(x.domains)
      ? x.domains.filter((d): d is string => typeof d === "string" && DOMAIN.test(d)).slice(0, 8)
      : [];
    out.push({
      type: cut(x.type),
      value: cut(x.value),
      source: typeof x.source === "string" ? cut(x.source) : finder,
      ...(typeof x.host === "string" && x.host ? { host: cut(x.host) } : {}),
      ...(port ? { port } : {}),
      ...(networks.length ? { networks } : {}),
      ...(priv.length ? { private: priv } : {}),
      ...(typeof x.mode === "string" && x.mode ? { mode: cut(x.mode) } : {}),
      ...(domains.length ? { domains } : {}),
      ...(typeof x.status === "string" && x.status ? { status: cut(x.status) } : {}),
      finder,
    });
  }
  return out;
}

interface CatalogueSigns {
  id: string;
  name: string;
  description: string;
  /** German name and description, from the catalogue. */
  de: { name: string; description: string } | null;
  signs: Sign[];
}

/** The signs of every package in the catalogue, from the newest version's contents. */
export function catalogueSigns(catalogue: Catalogue): CatalogueSigns[] {
  const out: CatalogueSigns[] = [];
  for (const p of catalogue.packages) {
    // Versions come newest first; the current one is what an install gets.
    const v = p.versions.find((x) => x.version === p.current) ?? p.versions[0];
    const named = v?.contents?.[DISCOVERY_KIND] ?? [];
    const signs = readSigns(named.map((n) => ({ key: n.key, name: n.name })));
    if (signs.length)
      out.push({
        id: p.id,
        name: p.name,
        description: p.description,
        de: p.de ? { name: p.de.name, description: p.de.description } : null,
        signs,
      });
  }
  return out;
}

export interface DiscoveryOptions {
  manager: Pick<PackageManager, "installed" | "contents" | "settingValues"> &
    Partial<Pick<PackageManager, "instances">>;
  /** The signed catalogue, fetched anew at most every 15 minutes. */
  catalogue: () => Promise<Catalogue>;
  /** The tools of installed packages; finders are those named `<package>.discovery.findings`. */
  tools: () => PackageToolHandle[];
  /** Small settings of the server, for the hidden suggestions. */
  settings: {
    get<T>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<void>;
  };
  /** Knocks on a candidate address; default `tcpProbe`. Only private addresses and found domains are tried. */
  probe?: (host: string, port: number) => Promise<boolean>;
  /** Whether the Docker socket is mounted (then the docker package is suggested before any finder runs). */
  dockerSocket?: boolean;
  /** Where ports Docker publishes on all addresses can be reached; default `dockerHostAddress()`. */
  dockerHost?: () => string;
  logger?: Logger;
  clock?: () => number;
}

export class Discovery {
  private last: DiscoveryView | null = null;
  private lastState = { packages: "", settings: "" };

  private readonly o: DiscoveryOptions;

  constructor(o: DiscoveryOptions) {
    this.o = o;
  }

  /** The content kind for the package manager: checks `discovery` and names its signs in the preview. */
  kind(): ContentKind {
    return {
      kind: DISCOVERY_KIND,
      label: "custoshome.kind.discovery",
      check: (content) => checkDiscovery(content),
      preview: (content, before) => {
        const names = (c: unknown) => readSigns(c).map((s) => s.name);
        const now = names(content);
        const was = new Set(before ? names(before) : []);
        return {
          added: now.filter((n) => !was.has(n)),
          changed: [],
          removed: [...was].filter((n) => !now.includes(n)),
        };
      },
      apply: async () => {},
      kept: () => [],
    };
  }

  /** The last search, or a new one if there was none or `again`. */
  async view(again = false): Promise<DiscoveryView> {
    // An install, update or removal, or a new finder, makes the last search stale: then it runs again by itself.
    // Changed settings (a new connection) only need the findings matched again, without asking the finders.
    const state = await this.state();
    if (!this.last || again || state.packages !== this.lastState.packages) {
      this.last = await this.search();
    } else if (state.settings !== this.lastState.settings) {
      this.last = await this.search(this.last);
    }
    this.lastState = state;
    return this.last;
  }

  /**
   * What the last search depends on besides the home: installed packages and finders, and the settings of every
   * connection. A new connection makes its finding known, so it disappears from the suggestions at once. The settings
   * go in only as a hash: they may hold secrets.
   */
  private async state(): Promise<{ packages: string; settings: string }> {
    const installed = await this.o.manager.installed();
    const finders = this.o
      .tools()
      .filter((t) => t.name === `${t.package}.${FINDINGS_TOOL}`)
      .map((t) => t.package)
      .sort();
    const texts = await this.settingTexts(installed);
    return {
      packages: JSON.stringify([installed.map((p) => `${p.id}@${p.version}`).sort(), finders]),
      settings: createHash("sha256")
        .update(JSON.stringify(texts.map((t) => [t.id, t.text])))
        .digest("hex"),
    };
  }

  /** Every text value in the settings of every connection of the installed packages. */
  private async settingTexts(
    installed: Array<{ id: string; name: string }>,
  ): Promise<Array<{ id: string; name: string; text: string }>> {
    const out: Array<{ id: string; name: string; text: string }> = [];
    for (const p of installed) {
      const instances = (await this.o.manager.instances?.(p.id).catch(() => null)) ?? null;
      for (const instance of instances?.map((i) => i.id) ?? [undefined]) {
        const values = await this.o.manager.settingValues(p.id, instance).catch(() => ({}));
        for (const v of Object.values(values))
          if (typeof v === "string" && v) out.push({ id: p.id, name: p.name, text: v });
      }
    }
    return out;
  }

  /** Findings of the last search still to set up (suggested and maybe), for the count beside the overview; 0 before. */
  open(): number {
    return this.last ? this.last.suggested.length + this.last.maybe.length : 0;
  }

  /** Hides a suggestion ("not now"), or shows it again. */
  async hide(key: string, hidden: boolean): Promise<DiscoveryView> {
    const list = new Set((await this.o.settings.get<string[]>(HIDDEN_KEY)) ?? []);
    if (hidden) list.add(key.slice(0, 400));
    else list.delete(key);
    await this.o.settings.set(HIDDEN_KEY, [...list].slice(-HIDDEN_MAX));
    this.last = await this.search(this.last);
    return this.last;
  }

  /** Runs every finder, matches the findings against the signs of the catalogue. */
  private async search(reuse?: DiscoveryView | null): Promise<DiscoveryView> {
    const now = new Date((this.o.clock ?? Date.now)()).toISOString();
    const dockerHost = (this.o.dockerHost ?? dockerHostAddress)();
    const installed = await this.o.manager.installed();
    const installedIds = new Set(installed.map((p) => p.id));

    // Findings, from every finder.
    const finders: DiscoveryView["finders"] = [];
    const findings: Finding[] = [];
    const runs = (reuse ? [] : this.o.tools())
      .filter((tool) => tool.name === `${tool.package}.${FINDINGS_TOOL}`)
      // A package with several instances (basis-app ADR 0004) finds once per instance: each Docker host on its own.
      .flatMap((tool) =>
        tool.instances?.length
          ? tool.instances.map((i) => ({ tool, input: { instance: i.id } }))
          : [{ tool, input: {} }],
      );
    for (const { tool, input } of runs) {
      try {
        const answer = await Promise.race([
          tool.run(input),
          new Promise<never>((_, no) => setTimeout(() => no(new Error("no answer")), FINDER_MS)),
        ]);
        findings.push(...readFindings(answer.data, tool.package));
        finders.push({ package: tool.package, ok: true, text: cut(answer.text) });
      } catch (e) {
        finders.push({ package: tool.package, ok: false, text: cut((e as Error).message) });
        this.o.logger?.warn("A finder failed", { package: tool.package });
      }
    }

    // Signs of the catalogue, and of what is installed (with their patterns for settings).
    let catalogue: DiscoveryView["catalogue"] = { ok: true };
    let packages: CatalogueSigns[] = [];
    try {
      packages = catalogueSigns(await this.o.catalogue());
    } catch (e) {
      catalogue = { ok: false, error: cut((e as Error).message) };
    }
    const installedSigns = new Map<string, Sign[]>();
    for (const p of installed) {
      const signs = readSigns((await this.o.manager.contents(p.id))[DISCOVERY_KIND]);
      if (!signs.length) continue;
      installedSigns.set(p.id, signs);
      if (!packages.some((c) => c.id === p.id))
        packages.push({ id: p.id, name: p.name, description: "", de: null, signs });
    }

    // Addresses that are already in the settings of an installed package, in any of its connections (ADR 0004).
    const settingTexts = await this.settingTexts(installed);

    const hiddenKeys = new Set((await this.o.settings.get<string[]>(HIDDEN_KEY)) ?? []);
    const view: DiscoveryView = {
      searched: reuse?.searched ?? now,
      finders: reuse?.finders ?? finders,
      catalogue,
      suggested: [],
      maybe: [],
      unknown: [],
      quiet: [],
      known: [],
      hidden: [],
    };
    const all = reuse ? null : findings;
    const seen = new Set<string>();

    // Before any finder: the docker package when the socket is mounted.
    if (this.o.dockerSocket && !installedIds.has("docker")) {
      const docker = packages.find((p) => p.id === "docker");
      const s: Suggestion = {
        key: "docker|socket",
        package: "docker",
        name: docker?.name ?? "Docker",
        description: docker?.description ?? "",
        de: docker?.de ?? null,
        sign: { type: "docker.socket", value: "/var/run/docker.sock", name: "Docker socket" },
        finding: {
          type: "docker.socket",
          value: "/var/run/docker.sock",
          source: "CustosHome",
          finder: "custoshome",
          where: "",
        },
        reachable: null,
        tried: [],
        installed: false,
        hint: false,
        values: null,
      };
      (hiddenKeys.has(s.key) ? view.hidden : view.suggested).push(s);
    } else if (this.o.dockerSocket) {
      const docker = installed.find((p) => p.id === "docker");
      if (docker)
        view.known.push({ package: "docker", name: docker.name, where: "/var/run/docker.sock" });
    }

    const probed = new Map<string, Promise<boolean>>();
    for (const f of all ?? this.lastFindings) {
      if (f.type === "docker.image" && imageName(f.value) === OWN_IMAGE) continue;
      const host = f.host || (f.type === "docker.image" ? dockerHost : "");
      const where = host && f.port ? `${host.includes(":") ? `[${host}]` : host}:${f.port}` : "";
      let matched = false;
      for (const p of packages) {
        const sign = p.signs.find((s) => matches(s, f));
        if (!sign) continue;
        matched = true;
        const key = `${p.id}|${f.source}|${f.value}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const own = installedSigns.get(p.id)?.find((s) => matches(s, f));
        const patterns = Object.values(own?.values ?? {});
        const ways = candidates(
          f,
          dockerHost,
          patterns.map(patternPort).filter((n): n is number => !!n),
        );
        const known = ways.find((c) =>
          settingTexts.some((t) => t.id === p.id && sameService(c, t.text)),
        );
        if (known) {
          view.known.push({ package: p.id, name: p.name, where: show(known) });
          continue;
        }
        const reach = await this.reach(ways, probed);
        const chosen = reach.found ?? ways[0];
        const values = own
          ? Object.fromEntries(
              Object.entries(own.values)
                .map(
                  ([k, pattern]) =>
                    [
                      k,
                      !chosen
                        ? null
                        : chosen.kind === "domain"
                          ? /^https?:/.test(pattern)
                            ? `https://${chosen.host}`
                            : null
                          : fill(pattern, chosen.host, chosen.port),
                    ] as const,
                )
                .filter((x): x is readonly [string, string] => x[1] !== null),
            )
          : null;
        const s: Suggestion = {
          key,
          package: p.id,
          name: p.name,
          description: p.description,
          de: p.de,
          sign: { type: sign.type, value: sign.value, name: sign.name },
          finding: {
            type: f.type,
            value: f.value,
            source: f.source,
            finder: f.finder,
            where: chosen ? show(chosen) : "",
          },
          reachable: reach.found ? true : reach.tried.length ? false : null,
          tried: reach.tried,
          ...(f.status ? { status: f.status } : {}),
          installed: installedIds.has(p.id),
          hint: sign.hint,
          values,
        };
        if (hiddenKeys.has(key)) view.hidden.push(s);
        else (sign.hint ? view.maybe : view.suggested).push(s);
      }
      if (!matched && HINT_TYPES.has(f.type)) {
        const key = `${f.finder}|${f.type}|${f.value}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const q = view.quiet.find((x) => x.finder === f.finder && x.type === f.type);
        if (q) q.count++;
        else
          view.quiet.push({
            finder: f.finder,
            name: installed.find((p) => p.id === f.finder)?.name ?? f.finder,
            type: f.type,
            count: 1,
          });
      } else if (!matched) {
        const key = `${f.type}:${f.value}|${where}`;
        if (seen.has(key)) continue;
        seen.add(key);
        view.unknown.push({
          key,
          type: f.type,
          value: f.value,
          source: f.source,
          where,
          hidden: hiddenKeys.has(key),
        });
      }
    }
    if (all) this.lastFindings = all;
    return view;
  }

  private lastFindings: Finding[] = [];

  /** Tries the candidates in order until one answers; only private addresses and found domains are knocked on. */
  private async reach(
    ways: Candidate[],
    probed: Map<string, Promise<boolean>>,
  ): Promise<{ found: Candidate | null; tried: string[] }> {
    const probe = this.o.probe ?? tcpProbe;
    const tried: string[] = [];
    for (const c of ways) {
      if (c.kind !== "domain" && !privateAddress(c.host)) continue;
      const k = `${c.host}|${c.port}`;
      if (!probed.has(k))
        probed.set(
          k,
          probe(c.host, c.port).catch(() => false),
        );
      tried.push(show(c));
      if (await probed.get(k)) return { found: c, tried };
    }
    return { found: null, tried };
  }
}

/** Keeps the finder tools of the runner at hand: wrap the tool target of `runner.onTools`. */
export function finderTools(): {
  add(tool: PackageToolHandle): void;
  remove(name: string): void;
  list(): PackageToolHandle[];
} {
  const tools = new Map<string, PackageToolHandle>();
  return {
    add: (tool) => {
      if (tool.name.endsWith(`.${FINDINGS_TOOL}`)) tools.set(tool.name, tool);
    },
    remove: (name) => void tools.delete(name),
    list: () => [...tools.values()],
  };
}
