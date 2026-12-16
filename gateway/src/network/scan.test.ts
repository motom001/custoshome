import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { type AddressInfo, createServer as createTcpServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Account, Actor, AuditLog, LogInput } from "@basis-app/server";
import { networkApi } from "./api.ts";
import { addressesOf, checkPorts, identifyHttp, knockHosts, pool, readHttp } from "./scan.ts";

/**
 * Knocking, ports and web page titles for `network_scan` (ADR 0002, step 4), against servers on 127.0.0.1. Made-up
 * names and titles.
 */

const servers: (Server | HttpServer)[] = [];
let open = 0;
let closed = 0;
let http = 0;
let https = 0;
let dir: string;

const listen = async (s: Server | HttpServer) => {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
};

beforeAll(async () => {
  open = await listen(createTcpServer((c) => c.end()));
  // A port that was open a moment ago and is closed now: connecting is refused.
  const gone = createTcpServer();
  closed = await new Promise<number>((r) =>
    gone.listen(0, "127.0.0.1", () => {
      const p = (gone.address() as AddressInfo).port;
      gone.close(() => r(p));
    }),
  );
  http = await listen(
    createHttpServer((_, res) => {
      res.setHeader("server", "nginx");
      res.setHeader("content-type", "text/html");
      res.end("<html><head><title>  Example &amp; NAS\n Login </title></head><body></body></html>");
    }),
  );
  dir = mkdtempSync(join(tmpdir(), "scan-"));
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
      "/CN=router.home.example",
    ]),
    { stdio: "ignore" },
  );
  https = await listen(
    createHttpsServer(
      { key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) },
      (_, res) => {
        res.writeHead(302, { location: "/login", server: "Example-Router" });
        res.end("<title>Example Router</title>");
      },
    ),
  );
});

afterAll(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("network scan", () => {
  it("reads targets as addresses, within the limit", () => {
    expect(addressesOf("192.168.1.0/30")).toEqual(["192.168.1.1", "192.168.1.2"]);
    expect(addressesOf("192.168.1.10-12, 192.168.1.20")).toEqual([
      "192.168.1.10",
      "192.168.1.11",
      "192.168.1.12",
      "192.168.1.20",
    ]);
    expect(addressesOf("192.168.1.0/24")).toHaveLength(254);
    expect(addressesOf("10.0.0.250-10.0.1.5")).toHaveLength(12);
    expect(addressesOf("192.168.0.0/23")).toBeNull(); // 510 addresses
    expect(addressesOf("192.168.1.5-1")).toBeNull();
    expect(addressesOf("nas.home.example")).toBeNull();
    expect(addressesOf("")).toBeNull();
  });

  it("runs work in parallel and keeps the order", async () => {
    let running = 0;
    let most = 0;
    const out = await pool([5, 1, 3, 2, 4], 2, async (n) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, n * 5));
      running--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 30, 20, 40]);
    expect(most).toBe(2);
  });

  it("tells open from closed ports, and a host that answers from one that does not", async () => {
    expect(await checkPorts("127.0.0.1", [open, closed])).toMatchObject([
      { port: open, state: "open" },
      { port: closed, state: "closed" },
    ]);
    const [refused] = await knockHosts(["127.0.0.1"], [closed]);
    expect(refused).toMatchObject({ address: "127.0.0.1", up: true, how: `refused ${closed}` });
    const [up] = await knockHosts(["127.0.0.1"], [closed, open]);
    expect(up!.how).toBe(`open ${open}`);
  });

  it("reads the title, server and redirect of a web page, also behind a self-signed certificate", async () => {
    expect(
      await identifyHttp({
        host: "nas.home.example",
        address: "127.0.0.1",
        port: http,
        tls: false,
      }),
    ).toEqual({
      status: 200,
      title: "Example & NAS Login",
      server: "nginx",
      location: null,
      poweredBy: null,
      tls: false,
    });
    expect(
      await identifyHttp({
        host: "router.home.example",
        address: "127.0.0.1",
        port: https,
        tls: true,
      }),
    ).toMatchObject({
      status: 302,
      title: "Example Router",
      server: "Example-Router",
      location: "/login",
      tls: true,
    });
    expect(readHttp("not http")).toMatchObject({ status: null, title: null });
  });

  it("answers package code with the right network.scan, inside the fence, and logs counts", async () => {
    const lines: Omit<LogInput, "at">[] = [];
    const log = { record: async (l: Omit<LogInput, "at">) => lines.push(l) } as unknown as AuditLog;
    let rights = ["network.scan"];
    const api = networkApi({
      log,
      rightsOf: async () => rights,
      settingsOf: async () => ({ ranges: "" }),
      own: () => ["127.0.0.0/8"],
      resolve: async (h) => (h === "nas.home.example" ? ["127.0.0.1"] : ["203.0.113.5"]),
    });
    const account = { id: "svc-scan", name: "network_scan" } as unknown as Account;
    const actor: Actor = { account, via: "service", viaId: "network_scan" };
    const call = async (path: string, body: unknown) => {
      const r = (await api(actor, { method: "POST", path, body }))!;
      return {
        status: r.status,
        body: JSON.parse(new TextDecoder().decode(r.body)) as Record<string, unknown>,
      };
    };
    const ping = await call("/network/ping", { targets: "127.0.0.1-2", ports: [open] });
    expect(ping.status).toBe(200);
    expect(ping.body).toMatchObject({ checked: 2 });
    expect((ping.body.up as { address: string }[]).map((h) => h.address)).toContain("127.0.0.1");
    expect(lines.at(-1)).toMatchObject({
      action: "network.ping",
      result: "ok",
      details: { addresses: 2, ports: 1 },
    });
    const ports = await call("/network/ports", { host: "nas.home.example", ports: [open, closed] });
    expect(ports.body).toMatchObject({ address: "127.0.0.1", checked: 2 });
    expect(lines.at(-1)).toMatchObject({ action: "network.ports", details: { ports: 2, open: 1 } });
    const page = await call("/network/http", { host: "nas.home.example", port: http });
    expect(page.body).toMatchObject({ title: "Example & NAS Login", tls: false });
    expect(JSON.stringify(lines)).not.toContain("Example & NAS");
    // Outside the fence: refused before anything is sent.
    expect((await call("/network/ping", { targets: "192.168.1.0/30" })).status).toBe(403);
    expect((await call("/network/ports", { host: "www.example.org" })).status).toBe(403);
    expect(lines.at(-1)).toMatchObject({ action: "network.ports", result: "refused" });
    expect((await call("/network/ping", { targets: "10.0.0.0/16" })).status).toBe(400);
    expect((await call("/network/ports", { host: "nas.home.example", ports: [0] })).status).toBe(
      400,
    );
    rights = ["network.listen"];
    expect((await call("/network/ping", { targets: "127.0.0.1" })).status).toBe(403);
  });
});
