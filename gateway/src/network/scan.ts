import { isIPv4, Socket } from "node:net";
import type { Duplex } from "node:stream";

import { checkCertificate } from "./tls.ts";

/**
 * Looking at hosts of the home network for the tool package `network_scan` (ADR 0002, step 4): which addresses
 * answer, which TCP ports are open, and what a web page calls itself. Only connects and reads: no data is sent but
 * an HTTP `GET /`, and every connection is closed at once.
 *
 * "Ping" is a TCP knock, not ICMP: an unprivileged container may not open ICMP sockets everywhere, and a host that
 * refuses a connection has answered too. A host that drops everything stays unseen; the answer says so.
 */

export const SCAN_HOSTS_MAX = 256;
export const SCAN_PORTS_MAX = 100;
export const SCAN_PARALLEL = 32;
/** Ports knocked on to see whether a host is there. */
export const KNOCK_PORTS = [80, 443, 22, 445, 8080] as const;
/** Ports checked when none are named: what home systems and NAS commonly offer. */
export const COMMON_PORTS = [
  21, 22, 23, 25, 53, 80, 110, 139, 143, 443, 445, 465, 554, 587, 631, 993, 995, 1883, 1900, 3000,
  3306, 3389, 5000, 5001, 5432, 5900, 6052, 8000, 8006, 8008, 8009, 8080, 8081, 8096, 8123, 8443,
  8883, 9000, 9090, 9443, 32400, 49000,
] as const;

export type PortState = "open" | "closed" | "filtered" | "unreachable";

const ipToInt = (ip: string) => ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);
const intToIp = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join(".");

/**
 * The addresses of a target text: `192.168.1.0/24`, `192.168.1.10-40`, `192.168.1.10-192.168.1.40` or single
 * addresses, separated by commas or spaces. IPv4 only. Null when one part is not valid or there are more than
 * `max`; a /24 or larger leaves out the network and broadcast address.
 */
export function addressesOf(text: string, max = SCAN_HOSTS_MAX): string[] | null {
  const out = new Set<string>();
  for (const part of text.split(/[\s,;]+/u).filter(Boolean)) {
    let from: number;
    let to: number;
    const cidr = /^(\d+\.\d+\.\d+\.\d+)\/(\d{1,2})$/u.exec(part);
    const span = /^(\d+\.\d+\.\d+\.)(\d+)-(\d+)$/u.exec(part);
    const full = /^(\d+\.\d+\.\d+\.\d+)-(\d+\.\d+\.\d+\.\d+)$/u.exec(part);
    if (cidr && isIPv4(cidr[1]!)) {
      const bits = Number(cidr[2]);
      if (bits < 16 || bits > 32) return null;
      const size = 2 ** (32 - bits);
      from = Math.floor(ipToInt(cidr[1]!) / size) * size;
      to = from + size - 1;
      if (bits <= 30) {
        from += 1;
        to -= 1;
      }
    } else if (span && isIPv4(`${span[1]}${span[2]}`) && isIPv4(`${span[1]}${span[3]}`)) {
      from = ipToInt(`${span[1]}${span[2]}`);
      to = ipToInt(`${span[1]}${span[3]}`);
    } else if (full && isIPv4(full[1]!) && isIPv4(full[2]!)) {
      from = ipToInt(full[1]!);
      to = ipToInt(full[2]!);
    } else if (isIPv4(part)) {
      from = to = ipToInt(part);
    } else return null;
    if (to < from || to - from + 1 + out.size > max) return null;
    for (let n = from; n <= to; n++) out.add(intToIp(n));
  }
  return out.size ? [...out] : null;
}

/** Runs `work` over `items`, at most `parallel` at a time, keeping the order. */
export async function pool<T, R>(
  items: readonly T[],
  parallel: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length });
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, lane));
  return out;
}

/** One TCP knock: open (connected), closed (refused), filtered (no answer in time) or unreachable. */
export function knock(
  address: string,
  port: number,
  ms = 1500,
): Promise<{ state: PortState; ms: number }> {
  const started = performance.now();
  return new Promise((resolve) => {
    const s = new Socket();
    let done = false;
    const end = (state: PortState) => {
      if (done) return;
      done = true;
      s.destroy();
      resolve({ state, ms: Math.round(performance.now() - started) });
    };
    s.setTimeout(ms, () => end("filtered"));
    s.once("connect", () => end("open"));
    s.once("error", (e: NodeJS.ErrnoException) =>
      end(
        e.code === "ECONNREFUSED" ? "closed" : e.code === "ETIMEDOUT" ? "filtered" : "unreachable",
      ),
    );
    s.connect(port, address);
  });
}

export interface HostAnswer {
  readonly address: string;
  /** Answered on a port: connected or refused. */
  readonly up: boolean;
  /** How it answered, e.g. `open 443` or `refused 80`. */
  readonly how: string | null;
  readonly ms: number | null;
}

/** Which addresses answer a TCP knock on any of `ports`. */
export async function knockHosts(
  addresses: readonly string[],
  ports: readonly number[] = KNOCK_PORTS,
  ms = 1500,
): Promise<HostAnswer[]> {
  return pool(addresses, SCAN_PARALLEL, async (address) => {
    const answers = await Promise.all(
      ports.map(async (port) => ({ port, ...(await knock(address, port, ms)) })),
    );
    const best =
      answers.find((a) => a.state === "open") ?? answers.find((a) => a.state === "closed") ?? null;
    return {
      address,
      up: !!best,
      how: best ? `${best.state === "open" ? "open" : "refused"} ${best.port}` : null,
      ms: best?.ms ?? null,
    };
  });
}

/** The state of each port of one address. */
export async function checkPorts(
  address: string,
  ports: readonly number[],
  ms = 1500,
): Promise<{ port: number; state: PortState; ms: number }[]> {
  return pool(ports, SCAN_PARALLEL, async (port) => ({
    port,
    ...(await knock(address, port, ms)),
  }));
}

export interface HttpIdentity {
  readonly status: number | null;
  readonly title: string | null;
  readonly server: string | null;
  /** Where a redirect points (not followed). */
  readonly location: string | null;
  readonly poweredBy: string | null;
}

const decodeEntities = (s: string) =>
  s
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;|&apos;/gu, "'")
    .replace(/&#(\d{1,5});/gu, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/gu, "&");

/** Reads status, a few headers and the `<title>` of an HTTP answer (headers and the start of the body). */
export function readHttp(raw: string): HttpIdentity {
  const end = raw.search(/\r?\n\r?\n/u);
  const head = end < 0 ? raw : raw.slice(0, end);
  const body = end < 0 ? "" : raw.slice(end);
  const lines = head.split(/\r?\n/u);
  const status = /^HTTP\/\d(?:\.\d)? (\d{3})/u.exec(lines[0] ?? "")?.[1];
  const header = (name: string) => {
    const line = lines.find((l) => l.toLowerCase().startsWith(`${name}:`));
    return line
      ? line
          .slice(name.length + 1)
          .trim()
          .slice(0, 200) || null
      : null;
  };
  const title = /<title[^>]*>([^<]{0,300})<\/title>/iu.exec(body)?.[1];
  return {
    status: status ? Number(status) : null,
    title: title ? decodeEntities(title).replace(/\s+/gu, " ").trim().slice(0, 200) || null : null,
    server: header("server"),
    location: header("location"),
    poweredBy: header("x-powered-by"),
  };
}

/** Sends `GET /` on an open stream and reads at most 64 KB of the answer. */
function getRoot(stream: Duplex, host: string, ms: number): Promise<HttpIdentity> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => finish(), ms);
    const finish = () => {
      clearTimeout(timer);
      stream.removeAllListeners("data");
      stream.destroy();
      resolve(readHttp(Buffer.concat(chunks).toString("utf8")));
    };
    stream.on("data", (b: Buffer) => {
      chunks.push(b);
      size += b.length;
      if (size > 64 * 1024 || /<\/title>/iu.test(b.toString("latin1"))) finish();
    });
    stream.once("end", finish);
    stream.once("error", (e) => {
      clearTimeout(timer);
      if (size) finish();
      else reject(e);
    });
    stream.write(
      `GET / HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: CustosHome network_scan\r\nAccept: text/html\r\nConnection: close\r\n\r\n`,
    );
  });
}

/** What the web page on `address:port` calls itself; over TLS when `tls`, whatever its certificate. */
export async function identifyHttp(q: {
  host: string;
  address: string;
  port: number;
  tls: boolean;
  ms?: number;
}): Promise<HttpIdentity & { tls: boolean }> {
  const ms = q.ms ?? 5000;
  if (q.tls) {
    const c = await checkCertificate({
      host: q.host,
      address: q.address,
      port: q.port,
      protocol: "https",
      timeoutMs: ms,
      exchange: (socket) => getRoot(socket, q.host, ms),
    });
    return { ...(c.exchanged as HttpIdentity), tls: true };
  }
  const s = new Socket();
  s.setTimeout(ms, () => s.destroy(new Error("timeout")));
  await new Promise<void>((resolve, reject) => {
    s.once("error", reject);
    s.connect(q.port, q.address, () => {
      s.off("error", reject);
      resolve();
    });
  });
  return { ...(await getRoot(s, q.host, ms)), tls: false };
}
