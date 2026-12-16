import { execFileSync } from "node:child_process";
import { createSocket, type Socket as UdpSocket } from "node:dgram";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import {
  type AddressInfo,
  createServer as createTcpServer,
  type Server as TcpServer,
} from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createTlsServer, TLSSocket } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Account, Actor, AuditLog, LogInput } from "@basis-app/server";
import { networkApi } from "./api.ts";
import { ask, blockedHow, decodeAnswer, encodeQuery } from "./dns.ts";
import { Fence, hostOf, isPrivate, isPrivateRange, listOf, RateLimit } from "./fence.ts";
import { checkCertificate } from "./tls.ts";

/** The network tools' API (ADR 0002, step 2). Made-up names and addresses; servers run on 127.0.0.1 in the test. */

describe("fence", () => {
  it("knows private addresses and ranges, and ignores public ones in the setting", () => {
    expect(isPrivate("192.168.1.20")).toBe(true);
    expect(isPrivate("172.20.0.3")).toBe(true);
    expect(isPrivate("fd12:3456::1")).toBe(true);
    expect(isPrivate("8.8.8.8")).toBe(false);
    expect(isPrivateRange("192.168.1.0/24")).toBe(true);
    expect(isPrivateRange("8.8.8.0/24")).toBe(false);
    expect(isPrivateRange("0.0.0.0/0")).toBe(false);
    expect(listOf("192.168.1.0/24, 10.0.0.0/8\nnas.home.example")).toEqual([
      "192.168.1.0/24",
      "10.0.0.0/8",
      "nas.home.example",
    ]);
  });

  it("lets through what lies in the ranges or is listed, and only that", async () => {
    const names: Record<string, string[]> = {
      "nas.home.example": ["192.168.1.30"],
      "mail.example.org": ["203.0.113.10"],
      "split.example.org": ["192.168.1.31", "203.0.113.11"],
    };
    const fence = new Fence({
      ranges: ["192.168.1.0/24", "8.8.8.0/24"],
      names: ["mail.example.org"],
      resolve: async (h) => {
        if (!names[h]) throw new Error("unknown");
        return names[h]!;
      },
    });
    expect(fence.ranges).toEqual(["192.168.1.0/24"]);
    expect(await fence.check("nas.home.example")).toMatchObject({ ok: true });
    expect(await fence.check("192.168.1.1")).toMatchObject({ ok: true });
    expect(await fence.check("192.168.2.1")).toMatchObject({ ok: false, reason: "outside" });
    expect(await fence.check("mail.example.org")).toMatchObject({ ok: true });
    expect(await fence.check("split.example.org")).toMatchObject({ ok: false, reason: "outside" });
    expect(await fence.check("nowhere.example")).toMatchObject({ ok: false, reason: "unknown" });
    // Entries of a setting may carry a scheme and port; a DoH address is listed as a whole too.
    const listed = new Fence({
      names: [
        "smtp://Mail.Example.org:587",
        "[2001:db8::53]:853",
        "https://dns.example.net/dns-query",
      ],
      resolve: async () => ["203.0.113.10"],
    });
    expect(listed.listed("mail.example.org")).toBe(true);
    expect(listed.listed("2001:db8::53")).toBe(true);
    expect(listed.listed("https://dns.example.net/dns-query")).toBe(true);
    expect(listed.listed("dns.example.net")).toBe(true);
    expect(listed.listed("other.example.net")).toBe(false);
    expect(hostOf("nas.home.example.:443")).toBe("nas.home.example");
    expect(hostOf("fd00::1")).toBe("fd00::1");
    // Empty setting: the networks CustosHome is in.
    expect(new Fence({ own: () => ["10.1.0.0/16"] }).ranges).toEqual(["10.1.0.0/16"]);
  });

  it("counts uses per package in a window", () => {
    let now = 0;
    const limit = new RateLimit(3, 1000, () => now);
    expect(limit.take("p", 2)).toBe(true);
    expect(limit.take("p", 2)).toBe(false);
    expect(limit.take("q", 3)).toBe(true);
    now = 1001;
    expect(limit.take("p", 3)).toBe(true);
  });
});

/** A made-up DNS server: answers from a table, flags AD for names under `signed.`, cuts answers over UDP for `big.` */
function dnsReply(query: Buffer, udp: boolean): Buffer {
  const id = query.readUInt16BE(0);
  let at = 12;
  const labels: string[] = [];
  while (query[at]) {
    labels.push(query.subarray(at + 1, at + 1 + query[at]!).toString());
    at += 1 + query[at]!;
  }
  const qEnd = at + 5;
  const name = labels.join(".");
  const type = query.readUInt16BE(at + 1);
  const table: Record<string, Buffer[]> = {
    "nas.home.example": [Buffer.from([192, 168, 1, 30])],
    "signed.example.org": [Buffer.from([192, 0, 2, 7])],
    "doubleclick.net": [Buffer.from([0, 0, 0, 0])],
    "big.example.org": Array.from({ length: 3 }, (_, i) => Buffer.from([192, 0, 2, i + 1])),
  };
  const cut = udp && name.startsWith("big.");
  const found = type === 1 && !cut ? (table[name] ?? []) : [];
  const nx = !(name in table) && name !== "ads.yahoo.com";
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(
    0x8180 | (name.startsWith("signed.") ? 0x0020 : 0) | (cut ? 0x0200 : 0) | (nx ? 3 : 0),
    2,
  );
  head.writeUInt16BE(1, 4);
  head.writeUInt16BE(found.length, 6);
  const rrs = found.map((ip) => {
    const rr = Buffer.alloc(12);
    rr.writeUInt16BE(0xc00c, 0); // the name of the question
    rr.writeUInt16BE(1, 2);
    rr.writeUInt16BE(1, 4);
    rr.writeUInt32BE(300, 6);
    rr.writeUInt16BE(4, 10);
    return Buffer.concat([rr, ip]);
  });
  return Buffer.concat([head, query.subarray(12, qEnd), ...rrs]);
}

describe("dns", () => {
  let udp: UdpSocket;
  let tcp: TcpServer;
  let port = 0;
  beforeAll(async () => {
    tcp = createTcpServer((s) => {
      let got = Buffer.alloc(0);
      s.on("data", (d: Buffer) => {
        got = Buffer.concat([got, d]);
        if (got.length >= 2 && got.length >= 2 + got.readUInt16BE(0)) {
          const answer = dnsReply(got.subarray(2), false);
          const len = Buffer.alloc(2);
          len.writeUInt16BE(answer.length);
          s.end(Buffer.concat([len, answer]));
        }
      });
    });
    await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", r));
    port = (tcp.address() as AddressInfo).port;
    udp = createSocket("udp4");
    udp.on("message", (m, from) => udp.send(dnsReply(m, true), from.port, from.address));
    await new Promise<void>((r) => udp.bind(port, "127.0.0.1", r));
  });
  afterAll(() => {
    udp.close();
    tcp.close();
  });

  it("encodes a question and reads the answer, with records, TTL and flags", () => {
    const q = encodeQuery(7, "nas.home.example", "A");
    const a = decodeAnswer(dnsReply(q, false), 7);
    expect(a).toMatchObject({
      rcode: "NOERROR",
      authenticated: false,
      answers: [{ name: "nas.home.example", type: "A", ttl: 300, data: "192.168.1.30" }],
    });
    expect(() => decodeAnswer(dnsReply(q, false), 8)).toThrow();
  });

  it("asks over UDP and TCP, and asks a cut answer again over TCP", async () => {
    const base = { server: "127.0.0.1", port, type: "A" as const };
    expect(await ask({ ...base, name: "signed.example.org", transport: "udp" })).toMatchObject({
      authenticated: true,
      answers: [{ data: "192.0.2.7" }],
    });
    expect(await ask({ ...base, name: "nowhere.example", transport: "tcp" })).toMatchObject({
      rcode: "NXDOMAIN",
    });
    const big = await ask({ ...base, name: "big.example.org", transport: "udp" });
    expect(big.answers).toHaveLength(3);
  });

  it("asks over HTTPS with the wire format", async () => {
    const fetcher = (async (_url: string, init?: RequestInit) =>
      new Response(new Uint8Array(dnsReply(Buffer.from(init!.body as Uint8Array), false)), {
        headers: { "content-type": "application/dns-message" },
      })) as typeof fetch;
    const a = await ask({
      name: "nas.home.example",
      type: "A",
      server: "https://dns.home.example/dns-query",
      transport: "doh",
      fetch: fetcher,
    });
    expect(a.answers[0]!.data).toBe("192.168.1.30");
  });

  it("tells a blocked answer from one that is not", () => {
    expect(blockedHow({ rcode: "NXDOMAIN", answers: [] })).toBe("NXDOMAIN");
    expect(
      blockedHow({
        rcode: "NOERROR",
        answers: [{ name: "x", type: "A", ttl: 1, data: "0.0.0.0" }],
      }),
    ).toBe("0.0.0.0");
    expect(
      blockedHow({
        rcode: "NOERROR",
        answers: [{ name: "x", type: "A", ttl: 1, data: "192.0.2.1" }],
      }),
    ).toBeNull();
  });

  it("answers package code with the right, inside the fence, and logs the call", async () => {
    const lines: Omit<LogInput, "at">[] = [];
    const log = { record: async (l: Omit<LogInput, "at">) => lines.push(l) } as unknown as AuditLog;
    let rights: string[] = ["network.dns"];
    const api = networkApi({
      log,
      rightsOf: async () => rights,
      settingsOf: async () => ({ ranges: "127.0.0.0/8, 192.168.1.0/24", servers: "" }),
      own: () => [],
    });
    const account = { id: "svc-dns", name: "dns_check", role: "member" } as unknown as Account;
    const actor: Actor = { account, via: "service", viaId: "dns_check" };
    const call = async (path: string, body: unknown) => {
      const a = (await api(actor, { method: "POST", path, body }))!;
      return {
        status: a.status,
        body: JSON.parse(new TextDecoder().decode(a.body)) as Record<string, unknown>,
      };
    };
    // 127.0.0.0/8 is no private range: the fence keeps it out even when the setting names it.
    expect(
      (await call("/network/dns", { name: "nas.home.example", server: "127.0.0.1", port })).status,
    ).toBe(403);
    expect(lines.at(-1)).toMatchObject({ action: "network.dns", result: "refused" });
    rights = [];
    expect((await call("/network/dns", { name: "x", server: "192.168.1.1" })).status).toBe(403);
    expect((await call("/network/other", {})).status).toBe(404);
    expect(await api(actor, { method: "GET", path: "/api/x" })).toBeNull();
    expect(
      (await api({ ...actor, via: "connection" }, { method: "POST", path: "/network/dns" }))!
        .status,
    ).toBe(403);
  });
});

describe("tls", () => {
  let dir: string;
  let key: Buffer;
  let cert: Buffer;
  const servers: TcpServer[] = [];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "tls-check-"));
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"].concat([
        "-keyout",
        join(dir, "k.pem"),
        "-out",
        join(dir, "c.pem"),
        "-days",
        "30",
        "-subj",
        "/CN=nas.home.example",
        "-addext",
        "subjectAltName=DNS:nas.home.example",
      ]),
      { stdio: "ignore" },
    );
    key = readFileSync(join(dir, "k.pem"));
    cert = readFileSync(join(dir, "c.pem"));
  });
  afterAll(() => {
    for (const s of servers) s.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const listen = async (s: TcpServer) => {
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return (s.address() as AddressInfo).port;
  };

  it("reads the certificate of a TLS server: names, end, trust and whether the name fits", async () => {
    const port = await listen(createTlsServer({ key, cert }, (s) => s.end()));
    const c = await checkCertificate({
      host: "nas.home.example",
      address: "127.0.0.1",
      port,
      protocol: "tls",
    });
    expect(c).toMatchObject({
      trusted: false,
      nameFits: true,
      names: ["nas.home.example"],
      protocol: "tls",
    });
    expect(c.trustError).toMatch(/SELF_SIGNED|self.signed/iu);
    expect(c.daysLeft).toBeGreaterThanOrEqual(28);
    expect(c.chain[0]).toMatchObject({ subject: "nas.home.example" });
    const other = await checkCertificate({
      host: "mail.home.example",
      address: "127.0.0.1",
      port,
      protocol: "tls",
    });
    expect(other.nameFits).toBe(false);
  });

  it("speaks SMTP up to STARTTLS, then reads the certificate", async () => {
    const said: string[] = [];
    const port = await listen(
      createTcpServer((s) => {
        s.write("220 mail.home.example ESMTP\r\n");
        s.on("data", (d) => {
          const line = d.toString().trim();
          said.push(line);
          if (line.startsWith("EHLO")) s.write("250-mail.home.example\r\n250 STARTTLS\r\n");
          if (line === "STARTTLS") {
            s.write("220 go ahead\r\n", () => {
              s.removeAllListeners("data");
              const t = new TLSSocket(s, { isServer: true, key, cert });
              t.on("error", () => {});
            });
          }
        });
      }),
    );
    const c = await checkCertificate({
      host: "nas.home.example",
      address: "127.0.0.1",
      port,
      protocol: "smtp",
    });
    expect(c.names).toEqual(["nas.home.example"]);
    expect(said).toEqual(["EHLO custoshome.invalid", "STARTTLS"]);
  });

  it("says when a server refuses STARTTLS", async () => {
    const port = await listen(
      createTcpServer((s) => {
        s.write("* OK ready\r\n");
        s.on("data", () => s.write("a1 NO not here\r\n"));
      }),
    );
    await expect(
      checkCertificate({ host: "nas.home.example", address: "127.0.0.1", port, protocol: "imap" }),
    ).rejects.toThrow(/NO not here/u);
  });
});
