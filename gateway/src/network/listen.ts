import { createSocket, type Socket } from "node:dgram";

import { decodeRecords, encodeName, TYPES } from "./dns.ts";

/**
 * Looking around the home network for the tool package `network_discovery` (ADR 0002, step 3): which devices
 * announce services over mDNS (Bonjour, Avahi) and which answer an SSDP search (UPnP). Both only ask and listen; a
 * device's UPnP description is read only from the address that answered, never from an address it names.
 *
 * Neither needs to bind the well-known ports: mDNS questions go from a free port, so responders answer by unicast
 * (RFC 6762, 6.7); SSDP answers M-SEARCH by unicast anyway. Inside a Docker bridge network nothing comes back:
 * multicast needs `network_mode: host` or a macvlan network (ADR 0002, section 6).
 */

export const MDNS_GROUP = { address: "224.0.0.251", port: 5353 };
export const SSDP_GROUP = { address: "239.255.255.250", port: 1900 };
const SERVICES = "_services._dns-sd._udp.local";
const TYPES_MAX = 64;
const SERVICES_MAX = 300;
const DEVICES_MAX = 200;
const DESCRIPTIONS_MAX = 32;
const DESCRIPTION_BYTES = 64 * 1024;
const TEXT_MAX = 200;

export interface MdnsService {
  /** The service type, e.g. `_hue._tcp`. */
  readonly type: string;
  /** The instance name, e.g. `Hue Bridge - 1A2B3C`. */
  readonly name: string;
  /** The host name it announces, e.g. `hue-bridge.local`. */
  readonly hostname: string | null;
  readonly port: number | null;
  readonly addresses: string[];
  readonly txt: Record<string, string>;
  /** The address the answer came from. */
  readonly from: string;
}

export interface SsdpDevice {
  /** What it answered to (`ST`), e.g. `urn:schemas-upnp-org:device:MediaRenderer:1`. */
  readonly st: string;
  readonly usn: string;
  readonly location: string | null;
  readonly server: string | null;
  readonly from: string;
  /** From the UPnP description at `location`, when it lies on the address that answered. */
  readonly deviceType?: string;
  readonly friendlyName?: string;
  readonly manufacturer?: string;
  readonly modelName?: string;
}

export interface ListenOptions {
  /** How long to listen, in milliseconds. */
  readonly ms: number;
  /** Only answers from addresses this accepts are kept (the fence). */
  readonly accept: (address: string) => boolean;
  /** For tests: where questions go instead of the multicast group. */
  readonly target?: { address: string; port: number };
  /** For tests: the socket. */
  readonly socket?: () => Socket;
}

const cut = (s: string) => s.slice(0, TEXT_MAX);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A question with several PTR, SRV, TXT or A entries, from a free port (legacy unicast, so answers come back here). */
export function encodeMdnsQuery(questions: { name: string; type: number }[]): Buffer {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(questions.length, 4);
  const parts: Buffer[] = [head];
  for (const q of questions) {
    const tail = Buffer.alloc(4);
    tail.writeUInt16BE(q.type, 0);
    tail.writeUInt16BE(1, 2);
    parts.push(encodeName(q.name), tail);
  }
  return Buffer.concat(parts);
}

/** TXT data as `decodeRecords` writes it (`"a=1" "b=2"`) into keys and values. */
export function txtOf(data: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of data.matchAll(/"((?:[^"\\]|\\.)*)"/gu)) {
    let s: string;
    try {
      s = JSON.parse(`"${m[1]}"`) as string;
    } catch {
      continue;
    }
    const eq = s.indexOf("=");
    const key = (eq < 0 ? s : s.slice(0, eq)).toLowerCase();
    if (!key || key in out || Object.keys(out).length >= 30) continue;
    out[cut(key)] = cut(eq < 0 ? "" : s.slice(eq + 1));
  }
  return out;
}

function openSocket(o: ListenOptions): Promise<Socket> {
  const s = o.socket ? o.socket() : createSocket({ type: "udp4", reuseAddr: true });
  return new Promise((resolve, reject) => {
    s.once("error", reject);
    s.bind(0, () => {
      s.off("error", reject);
      if (!o.target) {
        try {
          s.setMulticastTTL(1);
        } catch {
          // Not every platform lets one set it; 1 is the default for multicast anyway.
        }
      }
      resolve(s);
    });
  });
}

/** Which services devices of the home network announce over mDNS. */
export async function browseMdns(o: ListenOptions): Promise<MdnsService[]> {
  const to = o.target ?? MDNS_GROUP;
  const s = await openSocket(o);
  const types = new Set<string>();
  /** Instance name (`<name>.<type>.local`) → what is known of it. */
  const instances = new Map<
    string,
    {
      type: string;
      from: string;
      srv?: { port: number; host: string };
      txt?: Record<string, string>;
    }
  >();
  const hosts = new Map<string, Set<string>>();
  s.on("message", (msg, rinfo) => {
    if (!o.accept(rinfo.address)) return;
    let records;
    try {
      records = decodeRecords(msg);
    } catch {
      return;
    }
    for (const r of records) {
      const name = r.name.toLowerCase();
      if (r.type === "PTR" && name === SERVICES) {
        if (types.size < TYPES_MAX) types.add(r.data.toLowerCase().replace(/\.local$/u, ""));
      } else if (r.type === "PTR" && /^_[^.]+\._(tcp|udp)\.local$/u.test(name)) {
        if (types.size < TYPES_MAX) types.add(name.replace(/\.local$/u, ""));
        const key = r.data;
        if (!instances.has(key) && instances.size < SERVICES_MAX)
          instances.set(key, { type: name.replace(/\.local$/u, ""), from: rinfo.address });
      } else if (r.type === "SRV") {
        const [, , port, host] = r.data.split(" ");
        const i = [...instances.entries()].find(([k]) => k.toLowerCase() === name)?.[1];
        if (i && port && host) i.srv = { port: Number(port), host: host.toLowerCase() };
      } else if (r.type === "TXT") {
        const i = [...instances.entries()].find(([k]) => k.toLowerCase() === name)?.[1];
        if (i) i.txt = txtOf(r.data);
      } else if (r.type === "A" || r.type === "AAAA") {
        const set = hosts.get(name) ?? new Set<string>();
        if (set.size < 8) set.add(r.data);
        hosts.set(name, set);
      }
    }
  });
  const send = (questions: { name: string; type: number }[]) =>
    new Promise<void>((resolve) => {
      if (!questions.length) return resolve();
      s.send(encodeMdnsQuery(questions), to.port, to.address, () => resolve());
    });
  try {
    // 1. Which service types are there; 2. which instances of each; 3. where each instance is; 4. its address.
    const step = Math.max(100, Math.floor(o.ms / 4));
    await send([{ name: SERVICES, type: TYPES.PTR }]);
    await sleep(step);
    const asked = new Set<string>();
    const ask = async (questions: { name: string; type: number }[]) => {
      for (let i = 0; i < questions.length; i += 16) await send(questions.slice(i, i + 16));
    };
    await ask([...types].map((t) => ({ name: `${t}.local`, type: TYPES.PTR })));
    for (const t of types) asked.add(t);
    await sleep(step);
    await ask([
      ...[...types]
        .filter((t) => !asked.has(t))
        .map((t) => ({ name: `${t}.local`, type: TYPES.PTR })),
      ...[...instances.entries()]
        .filter(([, i]) => !i.srv)
        .flatMap(([name]) => [
          { name, type: TYPES.SRV },
          { name, type: TYPES.TXT },
        ]),
    ]);
    await sleep(step);
    await ask(
      [...new Set([...instances.values()].map((i) => i.srv?.host))]
        .filter((h): h is string => !!h && !hosts.has(h))
        .map((name) => ({ name, type: TYPES.A })),
    );
    await sleep(Math.max(100, o.ms - 3 * step));
  } finally {
    s.close();
  }
  const out: MdnsService[] = [];
  for (const [full, i] of instances) {
    const suffix = `.${i.type}.local`;
    const name = full.toLowerCase().endsWith(suffix) ? full.slice(0, -suffix.length) : full;
    const addresses = i.srv ? [...(hosts.get(i.srv.host) ?? [])] : [];
    out.push({
      type: i.type,
      name: cut(name),
      hostname: i.srv ? cut(i.srv.host) : null,
      port: i.srv?.port ?? null,
      addresses: addresses.length ? addresses : [i.from],
      txt: i.txt ?? {},
      from: i.from,
    });
  }
  // Types nobody named an instance of still count: some devices answer only the type list.
  for (const t of types)
    if (!out.some((x) => x.type === t))
      out.push({ type: t, name: "", hostname: null, port: null, addresses: [], txt: {}, from: "" });
  return out.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}

/** The headers of an SSDP answer (`HTTP/1.1 200 OK` and lines of `Name: value`), names in lower case. */
export function ssdpHeaders(text: string): Record<string, string> | null {
  const lines = text.split(/\r?\n/u);
  if (!/^HTTP\/1\.[01] 200/iu.test(lines[0] ?? "")) return null;
  const out: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const c = line.indexOf(":");
    if (c > 0) out[line.slice(0, c).trim().toLowerCase()] = cut(line.slice(c + 1).trim());
  }
  return out;
}

/** The first `<tag>` of a UPnP description, unescaped. */
const tagOf = (xml: string, tag: string) => {
  const m = new RegExp(`<${tag}>([^<]{1,${TEXT_MAX}})</${tag}>`, "u").exec(xml);
  return m?.[1]
    ?.replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&amp;/gu, "&")
    .trim();
};

async function description(
  location: string,
  from: string,
  fetcher: typeof fetch,
): Promise<Partial<SsdpDevice>> {
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return {};
  }
  // Only the device that answered, over plain HTTP: an answer cannot send CustosHome elsewhere.
  if (url.protocol !== "http:" || url.hostname.replace(/^\[|\]$/gu, "") !== from) return {};
  try {
    const r = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(2000) });
    if (!r.ok || !r.body) return {};
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (size > DESCRIPTION_BYTES) {
        await reader.cancel();
        break;
      }
    }
    const xml = Buffer.concat(chunks).toString("utf8");
    const out: Record<string, string> = {};
    for (const tag of ["deviceType", "friendlyName", "manufacturer", "modelName"]) {
      const v = tagOf(xml, tag);
      if (v) out[tag] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Which devices answer an SSDP search, with their UPnP description where it can be read. */
export async function searchSsdp(
  o: ListenOptions & { target_st?: string; fetch?: typeof fetch },
): Promise<SsdpDevice[]> {
  const to = o.target ?? SSDP_GROUP;
  const st = o.target_st ?? "ssdp:all";
  const s = await openSocket(o);
  const devices = new Map<string, SsdpDevice>();
  s.on("message", (msg, rinfo) => {
    if (!o.accept(rinfo.address) || devices.size >= DEVICES_MAX) return;
    const h = ssdpHeaders(msg.toString("utf8"));
    if (!h || !h.st) return;
    const usn = h.usn ?? `${rinfo.address} ${h.st}`;
    const key = `${usn}|${h.st}`;
    if (devices.has(key)) return;
    devices.set(key, {
      st: h.st,
      usn,
      location: h.location ?? null,
      server: h.server ?? null,
      from: rinfo.address,
    });
  });
  const mx = Math.max(1, Math.min(5, Math.floor(o.ms / 1000)));
  const search = Buffer.from(
    [
      "M-SEARCH * HTTP/1.1",
      `HOST: ${to.address}:${to.port}`,
      'MAN: "ssdp:discover"',
      `MX: ${mx}`,
      `ST: ${st}`,
      "",
      "",
    ].join("\r\n"),
  );
  try {
    for (let i = 0; i < 2; i++) {
      await new Promise<void>((resolve) => s.send(search, to.port, to.address, () => resolve()));
      await sleep(Math.floor(o.ms / 2));
    }
  } finally {
    s.close();
  }
  const list = [...devices.values()];
  const fetcher = o.fetch ?? fetch;
  const locations = [...new Set(list.map((d) => `${d.from} ${d.location ?? ""}`))]
    .filter((x) => !x.endsWith(" "))
    .slice(0, DESCRIPTIONS_MAX);
  const described = new Map<string, Partial<SsdpDevice>>();
  await Promise.all(
    locations.map(async (x) => {
      const [from, location] = x.split(" ") as [string, string];
      described.set(x, await description(location, from, fetcher));
    }),
  );
  return list
    .map((d) => ({ ...d, ...described.get(`${d.from} ${d.location ?? ""}`) }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.st.localeCompare(b.st));
}
