import { Socket } from "node:net";
import {
  checkServerIdentity,
  connect,
  type DetailedPeerCertificate,
  type TLSSocket,
} from "node:tls";

/**
 * The certificate of a server for the tool package `tls_check` (ADR 0002, step 2): plain TLS, or STARTTLS first
 * for SMTP, IMAP, POP3, FTP and LDAP. Reads who it is for, who signed it, when it ends, whether the chain is
 * trusted and the name fits, and the protocol and cipher. Sends nothing but the greeting the protocol needs; never
 * signs in.
 */

export const PROTOCOLS = [
  "https",
  "tls",
  "smtp",
  "smtps",
  "submission",
  "imap",
  "imaps",
  "pop3",
  "pop3s",
  "ftp",
  "ldap",
  "ldaps",
] as const;
export type TlsProtocol = (typeof PROTOCOLS)[number];

export const DEFAULT_PORTS: Record<TlsProtocol, number> = {
  https: 443,
  tls: 443,
  smtp: 25,
  smtps: 465,
  submission: 587,
  imap: 143,
  imaps: 993,
  pop3: 110,
  pop3s: 995,
  ftp: 21,
  ldap: 389,
  ldaps: 636,
};

/** The protocols that speak plain text first and then ask for TLS. */
const STARTTLS = new Set<TlsProtocol>(["smtp", "submission", "imap", "pop3", "ftp", "ldap"]);

export interface CertificateLine {
  readonly subject: string;
  readonly issuer: string;
  readonly validFrom: string;
  readonly validTo: string;
  readonly fingerprint256: string;
}

export interface CertificateCheck {
  readonly host: string;
  readonly port: number;
  readonly protocol: TlsProtocol;
  readonly address: string;
  /** The chain leads to a trusted root. */
  readonly trusted: boolean;
  /** Why it is not trusted, as Node says it (`SELF_SIGNED_CERT_IN_CHAIN` …). */
  readonly trustError: string | null;
  /** The certificate is for this host name. */
  readonly nameFits: boolean;
  readonly names: readonly string[];
  readonly validFrom: string;
  readonly validTo: string;
  /** Whole days until it ends; negative when it ended. */
  readonly daysLeft: number;
  readonly tlsVersion: string | null;
  readonly cipher: string | null;
  /** The server certificate first, then the ones that signed it. */
  readonly chain: readonly CertificateLine[];
  readonly ms: number;
}

const cn = (x: Record<string, string | string[] | undefined> | undefined) => {
  if (!x) return "";
  const v = x.CN ?? x.O ?? "";
  return Array.isArray(v) ? v.join(", ") : v;
};

function chainOf(cert: DetailedPeerCertificate): CertificateLine[] {
  const out: CertificateLine[] = [];
  const seen = new Set<string>();
  for (
    let c: DetailedPeerCertificate | undefined = cert;
    c && !seen.has(c.fingerprint256);
    c = c.issuerCertificate
  ) {
    seen.add(c.fingerprint256);
    out.push({
      subject: cn(c.subject as unknown as Record<string, string>),
      issuer: cn(c.issuer as unknown as Record<string, string>),
      validFrom: new Date(c.valid_from).toISOString(),
      validTo: new Date(c.valid_to).toISOString(),
      fingerprint256: c.fingerprint256,
    });
    if (out.length >= 6) break;
  }
  return out;
}

/** Reads lines until one fits `ok` (the greeting or the answer to STARTTLS); fails on one that fits `bad`. */
function expect(socket: Socket, ok: RegExp, bad?: RegExp): Promise<void> {
  return new Promise((resolve, reject) => {
    let got = "";
    const onData = (d: Buffer) => {
      got += d.toString("latin1");
      if (got.length > 16_384) return finish(new Error("the server talks too much"));
      const lines = got.split(/\r?\n/u);
      for (const line of lines.slice(0, -1)) {
        if (bad?.test(line)) return finish(new Error(`the server said: ${line.slice(0, 120)}`));
        if (ok.test(line)) return finish();
      }
    };
    const onEnd = () => finish(new Error("the server closed the connection"));
    const finish = (e?: Error) => {
      socket.off("data", onData);
      socket.off("end", onEnd);
      if (e) reject(e);
      else resolve();
    };
    socket.on("data", onData);
    socket.on("end", onEnd);
  });
}

/** LDAP StartTLS: an extended request with OID 1.3.6.1.4.1.1466.20037, message id 1. */
const LDAP_STARTTLS = Buffer.concat([
  Buffer.from([0x30, 0x1d, 0x02, 0x01, 0x01, 0x77, 0x18, 0x80, 0x16]),
  Buffer.from("1.3.6.1.4.1.1466.20037", "latin1"),
]);

function ldapStartTls(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    let got = Buffer.alloc(0);
    const onData = (d: Buffer) => {
      got = Buffer.concat([got, d]);
      // An extended response (0x78) whose result code is success (ENUMERATED 0).
      const at = got.indexOf(0x78);
      if (at >= 0 && got.length > at + 5) {
        socket.off("data", onData);
        const code = got.indexOf(Buffer.from([0x0a, 0x01]), at);
        if (code >= 0 && got[code + 2] === 0) resolve();
        else reject(new Error("the server refused StartTLS"));
      }
    };
    socket.on("data", onData);
    socket.write(LDAP_STARTTLS);
  });
}

/** Speaks the plain part of a STARTTLS protocol until the server is ready for TLS. */
async function startTls(socket: Socket, protocol: TlsProtocol): Promise<void> {
  switch (protocol) {
    case "smtp":
    case "submission":
      await expect(socket, /^220 /u, /^[45]\d\d /u);
      socket.write("EHLO custoshome.invalid\r\n");
      await expect(socket, /^250 /u, /^[45]\d\d /u);
      socket.write("STARTTLS\r\n");
      return expect(socket, /^220 /u, /^[45]\d\d /u);
    case "imap":
      await expect(socket, /^\* (OK|PREAUTH)/iu, /^\* BYE/iu);
      socket.write("a1 STARTTLS\r\n");
      return expect(socket, /^a1 OK/iu, /^a1 (NO|BAD)/iu);
    case "pop3":
      await expect(socket, /^\+OK/u, /^-ERR/u);
      socket.write("STLS\r\n");
      return expect(socket, /^\+OK/u, /^-ERR/u);
    case "ftp":
      await expect(socket, /^220 /u, /^[45]\d\d /u);
      socket.write("AUTH TLS\r\n");
      return expect(socket, /^234 /u, /^[45]\d\d /u);
    case "ldap":
      return ldapStartTls(socket);
    default:
      return;
  }
}

export interface CertificateQuestion {
  readonly host: string;
  /** The address to connect to (from the fence); the host name stays for SNI and the name check. */
  readonly address: string;
  readonly port?: number;
  readonly protocol?: TlsProtocol;
  readonly timeoutMs?: number;
  /** After the certificate is read, one more step over the same connection (the HTTP title of `network_scan`). */
  readonly exchange?: (socket: TLSSocket) => Promise<unknown>;
}

export async function checkCertificate(
  q: CertificateQuestion,
): Promise<CertificateCheck & { exchanged?: unknown }> {
  const protocol = q.protocol ?? "https";
  const port = q.port ?? DEFAULT_PORTS[protocol];
  const ms = q.timeoutMs ?? 10_000;
  const started = performance.now();
  const plain = new Socket();
  plain.setTimeout(ms, () => plain.destroy(new Error("timeout")));
  let secure: TLSSocket | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      plain.once("error", reject);
      plain.connect(port, q.address, () => {
        plain.off("error", reject);
        resolve();
      });
    });
    const failed = new Promise<never>((_, reject) => plain.once("error", reject));
    if (STARTTLS.has(protocol)) await Promise.race([startTls(plain, protocol), failed]);
    const servername = /^[\d.:]+$/u.test(q.host) ? undefined : q.host;
    secure = connect({
      socket: plain,
      ...(servername ? { servername } : {}),
      rejectUnauthorized: false,
    });
    const tls = secure;
    await Promise.race([
      new Promise<void>((resolve, reject) => {
        tls.once("secureConnect", resolve);
        tls.once("error", reject);
      }),
      failed,
    ]);
    const cert = tls.getPeerCertificate(true);
    if (!cert || !cert.valid_to) throw new Error("the server showed no certificate");
    const names = (cert.subjectaltname ?? "")
      .split(/,\s*/u)
      .filter((n) => n.startsWith("DNS:") || n.startsWith("IP Address:"))
      .map((n) => n.replace(/^(DNS|IP Address):/u, ""));
    const validTo = new Date(cert.valid_to);
    const exchanged = q.exchange ? await q.exchange(tls) : undefined;
    return {
      host: q.host,
      port,
      protocol,
      address: q.address,
      trusted: tls.authorized,
      trustError: tls.authorized ? null : String(tls.authorizationError ?? "unknown"),
      nameFits: checkServerIdentity(q.host, cert) === undefined,
      names,
      validFrom: new Date(cert.valid_from).toISOString(),
      validTo: validTo.toISOString(),
      daysLeft: Math.floor((validTo.getTime() - Date.now()) / 86_400_000),
      tlsVersion: tls.getProtocol(),
      cipher: tls.getCipher()?.name ?? null,
      chain: chainOf(cert),
      ms: Math.round(performance.now() - started),
      ...(q.exchange ? { exchanged } : {}),
    };
  } finally {
    secure?.destroy();
    plain.destroy();
  }
}
