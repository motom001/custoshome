import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";

/**
 * The fence of the network tools (ADR 0002, decision 4): targets must lie in the home network. A package's setting
 * "Allowed ranges" names the ranges; empty means the private networks CustosHome itself is in. Only private ranges
 * count (RFC 1918, link-local, ULA): a public range in the setting is ignored. Names the owner lists (the own public
 * domain, the provider's resolver) are allowed as they are.
 */

const PRIVATE_V4 = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16"];
const PRIVATE_V6 = ["fc00::/7", "fe80::/10"];

const privateList = (() => {
  const b = new BlockList();
  for (const c of PRIVATE_V4) {
    const [net, bits] = c.split("/");
    b.addSubnet(net!, Number(bits), "ipv4");
  }
  for (const c of PRIVATE_V6) {
    const [net, bits] = c.split("/");
    b.addSubnet(net!, Number(bits), "ipv6");
  }
  return b;
})();

const family = (ip: string) => (isIP(ip) === 6 ? "ipv6" : "ipv4");

/** An address of the home network: RFC 1918, link-local or ULA. */
export function isPrivate(ip: string): boolean {
  return isIP(ip) !== 0 && privateList.check(ip, family(ip));
}

/** `192.168.1.0/24` → its parts, or null when it is no range. */
export function parseRange(text: string): { net: string; bits: number; v: 4 | 6 } | null {
  const m = /^([0-9a-fA-F:.]+)\/(\d{1,3})$/u.exec(text.trim());
  if (!m) return null;
  const v = isIP(m[1]!);
  const bits = Number(m[2]);
  if (v === 0 || bits > (v === 4 ? 32 : 128)) return null;
  return { net: m[1]!, bits, v: v as 4 | 6 };
}

const PRIVATE_BLOCKS = [...PRIVATE_V4, ...PRIVATE_V6].map((c) => parseRange(c)!);

/** The first address of an IPv4 range, with the host bits cleared. */
function v4Base(net: string, bits: number): string {
  const n = net.split(".").reduce((x, p) => (x << 8) + Number(p), 0) >>> 0;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  const base = (n & mask) >>> 0;
  return [24, 16, 8, 0].map((s) => (base >>> s) & 255).join(".");
}

/** The private block (`192.168.0.0/16` …) an address lies in. */
function blockOf(ip: string) {
  return PRIVATE_BLOCKS.find((b) => {
    const one = new BlockList();
    one.addSubnet(b.net, b.bits, b.v === 4 ? "ipv4" : "ipv6");
    return one.check(ip, b.v === 4 ? "ipv4" : "ipv6");
  });
}

/**
 * A private range: it lies wholly in one private block, so it is no wider than that block (192.168.0.0/8 would
 * reach 192.0.0.0 to 192.255.255.255, public addresses among them).
 */
export function isPrivateRange(text: string): boolean {
  const r = parseRange(text);
  if (!r || !isPrivate(r.net)) return false;
  const block = blockOf(r.net);
  return !!block && r.bits >= block.bits;
}

/**
 * Why an entry of "Allowed ranges" is not taken, and what was likely meant: `192.168.0.0/8` → the block
 * `192.168.0.0/16`; `8.8.8.0/24` → public. Null when the entry is a private range.
 */
export function rangeProblem(
  text: string,
): { range: string; problem: string; meant?: string } | null {
  if (isPrivateRange(text)) return null;
  const range = text.trim();
  const r = parseRange(range);
  if (!r) return { range, problem: "no range (write it like 192.168.1.0/24)" };
  const block = isPrivate(r.net) ? blockOf(r.net) : undefined;
  if (!block) return { range, problem: "not a private range" };
  const meant = `${block.v === 4 ? v4Base(block.net, block.bits) : block.net}/${block.bits}`;
  return { range, problem: `wider than the private block ${meant}`, meant };
}

/** The private IPv4 networks of this machine's interfaces, as ranges (the container's or the host's). */
export function ownRanges(): string[] {
  const out = new Set<string>();
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) {
      if (a.internal || !a.cidr) continue;
      const r = parseRange(a.cidr);
      if (!r || !isPrivate(r.net)) continue;
      // The network itself, not the address of this machine in it.
      if (r.v === 4) {
        const n = r.net.split(".").reduce((x, p) => (x << 8) + Number(p), 0) >>> 0;
        const mask = r.bits === 0 ? 0 : (0xffffffff << (32 - r.bits)) >>> 0;
        const base = (n & mask) >>> 0;
        out.add(`${[24, 16, 8, 0].map((s) => (base >>> s) & 255).join(".")}/${r.bits}`);
      } else out.add(a.cidr);
    }
  return [...out];
}

/** Splits a setting of ranges or names: commas, spaces or new lines. */
export const listOf = (text: unknown): string[] =>
  typeof text === "string"
    ? text
        .split(/[\s,;]+/u)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/**
 * The host of a listed entry: `smtp://mail.home.example:587`, `mail.home.example:587` and `[fd00::1]:853` name
 * the hosts `mail.home.example` and `fd00::1`; a DoH address keeps its whole URL besides (`listed` checks both).
 */
export function hostOf(entry: string): string {
  let s = entry.trim().toLowerCase();
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//u.exec(s);
  if (scheme) s = s.slice(scheme[0].length);
  s = s.replace(/[/?#].*$/u, "");
  const bracket = /^\[([^\]]+)\]/u.exec(s);
  if (bracket) return bracket[1]!;
  if (isIP(s) === 6) return s;
  return s.replace(/:\d+$/u, "").replace(/\.$/u, "");
}

export interface FenceOptions {
  /** The setting "Allowed ranges"; empty: `ownRanges()`. */
  readonly ranges?: readonly string[];
  /** Used when `ranges` is empty, before `own`: the ranges other network packages of this CustosHome name. */
  readonly shared?: readonly string[];
  /** Names (or addresses) the owner allows besides the ranges. */
  readonly names?: readonly string[];
  /** For tests: how a name becomes addresses. */
  readonly resolve?: (host: string) => Promise<string[]>;
  /** For tests: the ranges when the setting is empty. */
  readonly own?: () => string[];
}

export type FenceAnswer =
  | { ok: true; addresses: string[] }
  | { ok: false; reason: "outside" | "unknown"; addresses: string[] };

export class Fence {
  readonly ranges: string[];
  /** Entries of the setting that were not taken, with why and what was likely meant. */
  readonly refused: { range: string; problem: string; meant?: string }[];
  /** Where the ranges come from: the package's setting, another network package's, or CustosHome's own networks. */
  readonly from: "setting" | "shared" | "own";
  private readonly names: Set<string>;
  private readonly list = new BlockList();
  private readonly resolve: (host: string) => Promise<string[]>;

  constructor(options: FenceOptions = {}) {
    const given = (options.ranges ?? []).filter(isPrivateRange);
    this.refused = (options.ranges ?? []).map(rangeProblem).filter((p) => p !== null);
    const shared = (options.shared ?? []).filter(isPrivateRange);
    this.from = given.length ? "setting" : shared.length ? "shared" : "own";
    this.ranges = given.length
      ? given
      : shared.length
        ? [...new Set(shared)]
        : (options.own ?? ownRanges)();
    for (const c of this.ranges) {
      const r = parseRange(c);
      if (r) this.list.addSubnet(r.net, r.bits, r.v === 4 ? "ipv4" : "ipv6");
    }
    this.names = new Set((options.names ?? []).map(hostOf));
    for (const n of options.names ?? [])
      if (/^https:\/\//iu.test(n)) this.names.add(n.trim().toLowerCase());
    this.resolve =
      options.resolve ??
      (async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address));
  }

  /** The name or address is listed by the owner; `*.home.example` lists every name below home.example. */
  listed(host: string): boolean {
    const h = hostOf(host);
    if (this.names.has(host.toLowerCase()) || this.names.has(h)) return true;
    for (let at = h.indexOf("."); at > 0; at = h.indexOf(".", at + 1))
      if (this.names.has(`*${h.slice(at)}`)) return true;
    return false;
  }

  /** An address inside the allowed ranges. */
  inside(ip: string): boolean {
    return isIP(ip) !== 0 && this.list.check(ip, family(ip));
  }

  /**
   * Whether a target may be reached: listed by the owner, or an address (or a name all of whose addresses are)
   * inside the ranges. The addresses come back so that the call uses exactly those (no second lookup).
   */
  async check(host: string): Promise<FenceAnswer> {
    const bare = host.replace(/^\[|\]$/gu, "");
    let addresses: string[];
    if (isIP(bare)) addresses = [bare];
    else {
      try {
        addresses = await this.resolve(bare);
      } catch {
        addresses = [];
      }
    }
    if (addresses.length === 0) return { ok: false, reason: "unknown", addresses };
    if (this.listed(bare)) return { ok: true, addresses };
    return addresses.every((a) => this.inside(a))
      ? { ok: true, addresses }
      : { ok: false, reason: "outside", addresses };
  }
}

/** At most `max` uses per `windowMs`, per key (a package). */
export class RateLimit {
  private readonly uses = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly clock: () => number;
  constructor(max: number, windowMs: number, clock: () => number = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.clock = clock;
  }

  /** Takes `n` uses; false (and takes none) when that would go over the limit. */
  take(key: string, n = 1): boolean {
    const now = this.clock();
    const kept = (this.uses.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (kept.length + n > this.max) {
      this.uses.set(key, kept);
      return false;
    }
    for (let i = 0; i < n; i++) kept.push(now);
    this.uses.set(key, kept);
    return true;
  }
}
