import { createSocket } from "node:dgram";
import { isIP, Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

/**
 * DNS questions for the tool package `dns_check` (ADR 0002, step 2): one name and type to one server, over UDP,
 * TCP, DNS over TLS or DNS over HTTPS. Its own small wire format (RFC 1035), so that the answer shows what the
 * server really said: records with TTL, the response code and whether the server says DNSSEC was checked (`AD`).
 */

export const TYPES = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  CAA: 257,
} as const;
export type RecordType = keyof typeof TYPES;
export const RECORD_TYPES = Object.keys(TYPES) as RecordType[];
const TYPE_NAMES = new Map<number, string>(Object.entries(TYPES).map(([k, v]) => [v, k]));

export const RCODES = [
  "NOERROR",
  "FORMERR",
  "SERVFAIL",
  "NXDOMAIN",
  "NOTIMP",
  "REFUSED",
  "YXDOMAIN",
  "YXRRSET",
  "NXRRSET",
  "NOTAUTH",
  "NOTZONE",
];

export type Transport = "udp" | "tcp" | "dot" | "doh";

export interface DnsRecord {
  readonly name: string;
  readonly type: string;
  readonly ttl: number;
  readonly data: string;
}

export interface DnsAnswer {
  readonly rcode: string;
  /** The server says it checked DNSSEC (flag `AD`). */
  readonly authenticated: boolean;
  /** The answer was cut (flag `TC`); over UDP the question is asked again over TCP. */
  readonly truncated: boolean;
  readonly answers: readonly DnsRecord[];
  readonly ms: number;
}

/** A name as labels; throws when it is no valid name. */
export function encodeName(name: string): Buffer {
  const clean = name.replace(/\.$/u, "");
  if (clean.length > 253) throw new Error("name too long");
  const parts: Buffer[] = [];
  for (const label of clean ? clean.split(".") : []) {
    const b = Buffer.from(label, "utf8");
    if (b.length === 0 || b.length > 63) throw new Error("label not valid");
    parts.push(Buffer.from([b.length]), b);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

/** A question with recursion desired, the AD bit asking whether DNSSEC was checked, and EDNS0 for 1232 bytes. */
export function encodeQuery(id: number, name: string, type: RecordType): Buffer {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(0x0120, 2); // RD + AD
  head.writeUInt16BE(1, 4); // one question
  head.writeUInt16BE(1, 10); // one additional record: OPT
  const q = Buffer.alloc(4);
  q.writeUInt16BE(TYPES[type], 0);
  q.writeUInt16BE(1, 2); // IN
  const opt = Buffer.from([0, 0, 41, 0x04, 0xd0, 0, 0, 0, 0, 0, 0]); // root, OPT, 1232, no flags, no data
  return Buffer.concat([head, encodeName(name), q, opt]);
}

export function readName(buf: Buffer, start: number): { name: string; end: number } {
  const labels: string[] = [];
  let at = start;
  let end = -1;
  for (let jumps = 0; jumps < 64; jumps++) {
    const len = buf[at];
    if (len === undefined) throw new Error("name runs past the answer");
    if (len === 0) {
      if (end < 0) end = at + 1;
      return { name: labels.join(".") || ".", end };
    }
    if ((len & 0xc0) === 0xc0) {
      if (end < 0) end = at + 2;
      at = buf.readUInt16BE(at) & 0x3fff;
      continue;
    }
    labels.push(buf.subarray(at + 1, at + 1 + len).toString("utf8"));
    at += 1 + len;
  }
  throw new Error("too many jumps in a name");
}

function ipv6(b: Buffer): string {
  const parts: string[] = [];
  for (let i = 0; i < 16; i += 2) parts.push(b.readUInt16BE(i).toString(16));
  // The longest run of zeros becomes "::".
  const s = parts.join(":");
  const runs = [...s.matchAll(/(?:^|:)0(?::0)+(?::|$)/gu)].sort(
    (a, b) => b[0].length - a[0].length,
  );
  return runs[0] ? s.replace(runs[0][0], "::") : s;
}

export function rdata(buf: Buffer, type: number, at: number, len: number): string {
  const d = buf.subarray(at, at + len);
  switch (type) {
    case TYPES.A:
      return [...d].join(".");
    case TYPES.AAAA:
      return ipv6(d);
    case TYPES.NS:
    case TYPES.CNAME:
    case TYPES.PTR:
      return readName(buf, at).name;
    case TYPES.MX:
      return `${d.readUInt16BE(0)} ${readName(buf, at + 2).name}`;
    case TYPES.SRV:
      return `${d.readUInt16BE(0)} ${d.readUInt16BE(2)} ${d.readUInt16BE(4)} ${readName(buf, at + 6).name}`;
    case TYPES.TXT: {
      const out: string[] = [];
      for (let i = 0; i < d.length;) {
        const n = d[i]!;
        out.push(d.subarray(i + 1, i + 1 + n).toString("utf8"));
        i += 1 + n;
      }
      return out.map((s) => JSON.stringify(s)).join(" ");
    }
    case TYPES.SOA: {
      const m = readName(buf, at);
      const r = readName(buf, m.end);
      const serial = buf.readUInt32BE(r.end);
      return `${m.name} ${r.name} ${serial}`;
    }
    case TYPES.CAA: {
      const tagLen = d[1]!;
      return `${d[0]} ${d.subarray(2, 2 + tagLen).toString("utf8")} ${JSON.stringify(d.subarray(2 + tagLen).toString("utf8"))}`;
    }
    default:
      return d.toString("hex");
  }
}

/** The answer to the question with `id`; throws when it is no answer to it. */
export function decodeAnswer(buf: Buffer, id: number): Omit<DnsAnswer, "ms"> {
  if (buf.length < 12 || buf.readUInt16BE(0) !== id)
    throw new Error("not the answer to this question");
  const flags = buf.readUInt16BE(2);
  if (!(flags & 0x8000)) throw new Error("not an answer");
  const qd = buf.readUInt16BE(4);
  const an = buf.readUInt16BE(6);
  let at = 12;
  for (let i = 0; i < qd; i++) at = readName(buf, at).end + 4;
  const answers: DnsRecord[] = [];
  for (let i = 0; i < an; i++) {
    const n = readName(buf, at);
    const type = buf.readUInt16BE(n.end);
    const ttl = buf.readUInt32BE(n.end + 4);
    const len = buf.readUInt16BE(n.end + 8);
    const start = n.end + 10;
    if (start + len > buf.length) throw new Error("record runs past the answer");
    answers.push({
      name: n.name,
      type: TYPE_NAMES.get(type) ?? String(type),
      ttl,
      data: rdata(buf, type, start, len),
    });
    at = start + len;
  }
  return {
    rcode: RCODES[flags & 0x0f] ?? String(flags & 0x0f),
    authenticated: (flags & 0x0020) !== 0,
    truncated: (flags & 0x0200) !== 0,
    answers,
  };
}

/**
 * Every record of a message, answers, authority and additional alike, without checking id or flags: mDNS answers
 * carry what belongs together (PTR, SRV, TXT, A) across the sections. `cls` without the cache-flush bit.
 */
export function decodeRecords(buf: Buffer): (DnsRecord & { cls: number })[] {
  if (buf.length < 12) throw new Error("message too short");
  const qd = buf.readUInt16BE(4);
  const total = buf.readUInt16BE(6) + buf.readUInt16BE(8) + buf.readUInt16BE(10);
  let at = 12;
  for (let i = 0; i < qd; i++) at = readName(buf, at).end + 4;
  const out: (DnsRecord & { cls: number })[] = [];
  for (let i = 0; i < total && i < 200; i++) {
    const n = readName(buf, at);
    const type = buf.readUInt16BE(n.end);
    const cls = buf.readUInt16BE(n.end + 2) & 0x7fff;
    const ttl = buf.readUInt32BE(n.end + 4);
    const len = buf.readUInt16BE(n.end + 8);
    const start = n.end + 10;
    if (start + len > buf.length) throw new Error("record runs past the message");
    if (type !== 41)
      out.push({
        name: n.name,
        type: TYPE_NAMES.get(type) ?? String(type),
        cls,
        ttl,
        data: rdata(buf, type, start, len),
      });
    at = start + len;
  }
  return out;
}

const withTimeout = <T>(
  ms: number,
  work: (done: (v: T) => void, fail: (e: Error) => void) => () => void,
) =>
  new Promise<T>((resolve, reject) => {
    let close = () => {};
    const timer = setTimeout(() => {
      close();
      reject(new Error("timeout"));
    }, ms);
    close = work(
      (v) => {
        clearTimeout(timer);
        close();
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        close();
        reject(e);
      },
    );
  });

function overUdp(server: string, port: number, query: Buffer, ms: number): Promise<Buffer> {
  return withTimeout(ms, (done, fail) => {
    const s = createSocket(isIP(server) === 6 ? "udp6" : "udp4");
    s.on("message", (m) => done(m));
    s.on("error", fail);
    s.send(query, port, server, (e) => e && fail(e));
    return () => s.close();
  });
}

/** TCP and DoT: the message with a two-byte length in front. */
function framed(
  socket: Socket,
  query: Buffer,
  done: (b: Buffer) => void,
  fail: (e: Error) => void,
) {
  let got = Buffer.alloc(0);
  socket.on("data", (d: Buffer) => {
    got = Buffer.concat([got, d]);
    if (got.length >= 2 && got.length >= 2 + got.readUInt16BE(0))
      done(got.subarray(2, 2 + got.readUInt16BE(0)));
  });
  socket.on("error", fail);
  socket.on("end", () => fail(new Error("closed")));
  const len = Buffer.alloc(2);
  len.writeUInt16BE(query.length);
  return Buffer.concat([len, query]);
}

function overTcp(server: string, port: number, query: Buffer, ms: number): Promise<Buffer> {
  return withTimeout(ms, (done, fail) => {
    const s = new Socket();
    const msg = framed(s, query, done, fail);
    s.connect(port, server, () => s.write(msg));
    return () => s.destroy();
  });
}

function overTls(
  server: string,
  port: number,
  name: string | undefined,
  query: Buffer,
  ms: number,
): Promise<Buffer> {
  return withTimeout(ms, (done, fail) => {
    // Resolvers in the home network often show a certificate for their public name, or a self-signed one: the
    // answer is what counts here, so the certificate is not checked (tls_check does that).
    const s = tlsConnect({
      host: server,
      port,
      ...(name ? { servername: name } : {}),
      rejectUnauthorized: false,
    });
    const msg = framed(s, query, done, fail);
    s.on("secureConnect", () => s.write(msg));
    return () => s.destroy();
  });
}

async function overHttps(
  url: string,
  query: Buffer,
  ms: number,
  fetcher: typeof fetch,
): Promise<Buffer> {
  const r = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/dns-message", accept: "application/dns-message" },
    body: new Uint8Array(query),
    signal: AbortSignal.timeout(ms),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

export interface DnsQuestion {
  readonly name: string;
  readonly type: RecordType;
  /** An address (UDP, TCP, DoT) or an https URL (DoH). */
  readonly server: string;
  readonly transport: Transport;
  readonly port?: number;
  /** The name of a DoT server, for its certificate (SNI). */
  readonly serverName?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

/** Asks one question; over UDP a cut answer is asked again over TCP. */
export async function ask(q: DnsQuestion): Promise<DnsAnswer> {
  const id = Math.floor(Math.random() * 0xffff);
  const query = encodeQuery(id, q.name, q.type);
  const ms = q.timeoutMs ?? 5000;
  const started = performance.now();
  const port = q.port ?? (q.transport === "dot" ? 853 : 53);
  const raw =
    q.transport === "udp"
      ? await overUdp(q.server, port, query, ms)
      : q.transport === "tcp"
        ? await overTcp(q.server, port, query, ms)
        : q.transport === "dot"
          ? await overTls(q.server, port, q.serverName, query, ms)
          : await overHttps(q.server, query, ms, q.fetch ?? fetch);
  let answer = decodeAnswer(raw, id);
  if (q.transport === "udp" && answer.truncated)
    answer = decodeAnswer(await overTcp(q.server, port, query, ms), id);
  return { ...answer, ms: Math.round(performance.now() - started) };
}

/**
 * Ad and tracker domains for `adblock.test`: widely blocked by the common lists, made of the big networks only, so
 * that an answer that is not blocked means the blocker does not work, not that a list misses a small one.
 */
export const AD_DOMAINS = [
  "doubleclick.net",
  "ad.doubleclick.net",
  "googleadservices.com",
  "pagead2.googlesyndication.com",
  "adservice.google.com",
  "app-measurement.com",
  "ads.yahoo.com",
  "adnxs.com",
  "scorecardresearch.com",
  "static.ads-twitter.com",
  "ads.linkedin.com",
  "analytics.tiktok.com",
] as const;

/** How a blocker answered: a sinkhole address, NXDOMAIN or REFUSED; null when it is not blocked. */
export function blockedHow(answer: Pick<DnsAnswer, "rcode" | "answers">): string | null {
  if (answer.rcode === "NXDOMAIN" || answer.rcode === "REFUSED") return answer.rcode;
  const ips = answer.answers.filter((r) => r.type === "A" || r.type === "AAAA");
  if (ips.length > 0 && ips.every((r) => r.data === "0.0.0.0" || r.data === "::"))
    return ips[0]!.data;
  if (answer.rcode === "NOERROR" && answer.answers.length === 0) return "empty";
  return null;
}
