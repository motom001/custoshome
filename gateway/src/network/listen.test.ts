import { createSocket, type Socket } from "node:dgram";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Account, Actor, AuditLog, LogInput } from "@basis-app/server";
import { networkApi } from "./api.ts";
import { encodeName, readName, TYPES } from "./dns.ts";
import { browseMdns, searchSsdp, ssdpHeaders, txtOf } from "./listen.ts";

/**
 * mDNS and SSDP for `network_discovery` (ADR 0002, step 3), against made-up responders on 127.0.0.1 that answer by
 * unicast as real devices answer a question from a free port. Made-up names and addresses.
 */

const rr = (name: string, type: number, data: Buffer) => {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(0x8001, 2); // IN with the cache-flush bit, as mDNS responders send
  head.writeUInt32BE(120, 4);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeName(name), head, data]);
};
const srv = (port: number, host: string) => {
  const b = Buffer.alloc(6);
  b.writeUInt16BE(port, 4);
  return Buffer.concat([b, encodeName(host)]);
};
const txt = (...items: string[]) =>
  Buffer.concat(items.map((s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s)])));
const a = (ip: string) => Buffer.from(ip.split(".").map(Number));
const message = (answers: Buffer[], additional: Buffer[] = []) => {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(0x8400, 2);
  head.writeUInt16BE(answers.length, 6);
  head.writeUInt16BE(additional.length, 10);
  return Buffer.concat([head, ...answers, ...additional]);
};

const HUE = "Hue Bridge - 1A2B3C._hue._tcp.local";
const PRINTER = "Office Printer._ipp._tcp.local";

/** Answers what a Hue bridge and a printer would; the printer needs its SRV, TXT and address asked for. */
function mdnsAnswer(name: string, type: number): Buffer | null {
  const n = name.toLowerCase();
  if (n === "_services._dns-sd._udp.local" && type === TYPES.PTR)
    return message([
      rr(name, TYPES.PTR, encodeName("_hue._tcp.local")),
      rr(name, TYPES.PTR, encodeName("_ipp._tcp.local")),
    ]);
  if (n === "_hue._tcp.local")
    return message(
      [rr(name, TYPES.PTR, encodeName(HUE))],
      [
        rr(HUE, TYPES.SRV, srv(443, "hue-bridge.local")),
        rr(HUE, TYPES.TXT, txt("bridgeid=001788fffe1a2b3c", "modelid=BSB002")),
        rr("hue-bridge.local", TYPES.A, a("192.168.1.40")),
      ],
    );
  if (n === "_ipp._tcp.local") return message([rr(name, TYPES.PTR, encodeName(PRINTER))]);
  if (n === PRINTER.toLowerCase() && type === TYPES.SRV)
    return message([rr(PRINTER, TYPES.SRV, srv(631, "printer.local"))]);
  if (n === PRINTER.toLowerCase() && type === TYPES.TXT)
    return message([rr(PRINTER, TYPES.TXT, txt("ty=Example LaserJet", "rp=ipp/print"))]);
  if (n === "printer.local" && type === TYPES.A)
    return message([rr("printer.local", TYPES.A, a("192.168.1.50"))]);
  return null;
}

let mdns: Socket;
let ssdp: Socket;
let http: Server;
let mdnsPort = 0;
let ssdpPort = 0;
let httpPort = 0;
const searches: string[] = [];
const fetched: string[] = [];

beforeAll(async () => {
  mdns = createSocket("udp4");
  mdns.on("message", (msg, rinfo) => {
    let at = 12;
    for (let i = 0; i < msg.readUInt16BE(4); i++) {
      const q = readName(msg, at);
      const type = msg.readUInt16BE(q.end);
      at = q.end + 4;
      const answer = mdnsAnswer(q.name, type);
      if (answer) mdns.send(answer, rinfo.port, rinfo.address);
    }
  });
  await new Promise<void>((r) => mdns.bind(0, "127.0.0.1", r));
  mdnsPort = (mdns.address() as AddressInfo).port;

  http = createServer((req, res) => {
    fetched.push(req.url ?? "");
    res.setHeader("content-type", "text/xml");
    res.end(
      `<?xml version="1.0"?><root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>` +
        `<friendlyName>Living room &amp; kitchen</friendlyName><manufacturer>Example Audio</manufacturer>` +
        `<modelName>Speaker One</modelName></device></root>`,
    );
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  httpPort = (http.address() as AddressInfo).port;

  ssdp = createSocket("udp4");
  ssdp.on("message", (msg, rinfo) => {
    const text = msg.toString();
    searches.push(text);
    const st = /\r\nST: ([^\r]+)/u.exec(text)?.[1] ?? "";
    const reply = (lines: string[]) =>
      ssdp.send(
        Buffer.from(["HTTP/1.1 200 OK", ...lines, "", ""].join("\r\n")),
        rinfo.port,
        rinfo.address,
      );
    reply([
      `ST: ${st === "ssdp:all" ? "urn:schemas-upnp-org:device:MediaRenderer:1" : st}`,
      "USN: uuid:00000000-0000-4000-8000-000000000001::urn:schemas-upnp-org:device:MediaRenderer:1",
      `LOCATION: http://127.0.0.1:${httpPort}/description.xml`,
      "SERVER: Linux/5.10 UPnP/1.0 Example/1.0",
    ]);
    // An answer that names another address: its description is never read.
    reply([
      "ST: upnp:rootdevice",
      "USN: uuid:00000000-0000-4000-8000-000000000002::upnp:rootdevice",
      "LOCATION: http://192.0.2.9:49000/elsewhere.xml",
    ]);
    // Not an answer at all.
    ssdp.send(Buffer.from("NOTIFY * HTTP/1.1\r\nNT: x\r\n\r\n"), rinfo.port, rinfo.address);
  });
  await new Promise<void>((r) => ssdp.bind(0, "127.0.0.1", r));
  ssdpPort = (ssdp.address() as AddressInfo).port;
});

afterAll(async () => {
  mdns.close();
  ssdp.close();
  await new Promise<void>((r) => http.close(() => r()));
});

describe("mDNS and SSDP", () => {
  it("reads TXT entries and SSDP headers", () => {
    expect(txtOf('"a=1" "B=two words" "flag" "a=again"')).toEqual({
      a: "1",
      b: "two words",
      flag: "",
    });
    expect(ssdpHeaders("HTTP/1.1 200 OK\r\nST: x\r\nLocation: http://h/\r\n\r\n")).toEqual({
      st: "x",
      location: "http://h/",
    });
    expect(ssdpHeaders("NOTIFY * HTTP/1.1\r\n")).toBeNull();
  });

  it("finds service types, instances, ports and addresses over mDNS", async () => {
    const services = await browseMdns({
      ms: 600,
      accept: () => true,
      target: { address: "127.0.0.1", port: mdnsPort },
    });
    expect(services).toEqual([
      {
        type: "_hue._tcp",
        name: "Hue Bridge - 1A2B3C",
        hostname: "hue-bridge.local",
        port: 443,
        addresses: ["192.168.1.40"],
        txt: { bridgeid: "001788fffe1a2b3c", modelid: "BSB002" },
        from: "127.0.0.1",
      },
      {
        type: "_ipp._tcp",
        name: "Office Printer",
        hostname: "printer.local",
        port: 631,
        addresses: ["192.168.1.50"],
        txt: { ty: "Example LaserJet", rp: "ipp/print" },
        from: "127.0.0.1",
      },
    ]);
  });

  it("keeps nothing from outside the fence", async () => {
    const services = await browseMdns({
      ms: 300,
      accept: () => false,
      target: { address: "127.0.0.1", port: mdnsPort },
    });
    expect(services).toEqual([]);
  });

  it("finds devices over SSDP and reads only the description on the address that answered", async () => {
    fetched.length = 0;
    const devices = await searchSsdp({
      ms: 400,
      accept: () => true,
      target: { address: "127.0.0.1", port: ssdpPort },
    });
    expect(searches.at(-1)).toContain('MAN: "ssdp:discover"');
    expect(devices).toHaveLength(2);
    expect(devices.find((d) => d.st.startsWith("urn:"))).toMatchObject({
      from: "127.0.0.1",
      server: "Linux/5.10 UPnP/1.0 Example/1.0",
      deviceType: "urn:schemas-upnp-org:device:MediaRenderer:1",
      friendlyName: "Living room & kitchen",
      manufacturer: "Example Audio",
      modelName: "Speaker One",
    });
    expect(devices.find((d) => d.st === "upnp:rootdevice")).not.toHaveProperty("deviceType");
    expect(fetched).toEqual(["/description.xml"]);
  });

  it("answers package code with the right network.listen and logs counts only", async () => {
    const lines: Omit<LogInput, "at">[] = [];
    const log = { record: async (l: Omit<LogInput, "at">) => lines.push(l) } as unknown as AuditLog;
    let rights = ["network.listen"];
    let ranges = "";
    const api = networkApi({
      log,
      rightsOf: async () => rights,
      settingsOf: async () => ({ ranges }),
      own: () => ["127.0.0.0/8"],
      listenTargets: {
        mdns: { address: "127.0.0.1", port: mdnsPort },
        ssdp: { address: "127.0.0.1", port: ssdpPort },
      },
    });
    const account = { id: "svc-nd", name: "network_discovery" } as unknown as Account;
    const actor: Actor = { account, via: "service", viaId: "network_discovery" };
    const call = async (path: string, body: unknown) => {
      const r = (await api(actor, { method: "POST", path, body }))!;
      return {
        status: r.status,
        body: JSON.parse(new TextDecoder().decode(r.body)) as Record<string, unknown>,
      };
    };
    const m = await call("/network/mdns", { seconds: 1 });
    expect(m.status).toBe(200);
    expect((m.body.services as unknown[]).length).toBe(2);
    expect(lines.at(-1)).toMatchObject({
      action: "network.mdns",
      result: "ok",
      details: { seconds: 1, services: 2 },
    });
    const s = await call("/network/ssdp", { seconds: 1, target: "upnp:rootdevice" });
    expect(s.status).toBe(200);
    expect(searches.at(-1)).toContain("ST: upnp:rootdevice");
    expect(lines.at(-1)).toMatchObject({ action: "network.ssdp", details: { devices: 2 } });
    expect(JSON.stringify(lines)).not.toContain("Hue Bridge");
    // Two searches at once: the second waits for the first instead of failing.
    const both = await Promise.all([
      call("/network/mdns", { seconds: 1 }),
      call("/network/ssdp", { seconds: 1 }),
    ]);
    expect(both.map((b) => b.status)).toEqual([200, 200]);
    // A range of its own that leaves the responders out: nothing comes through.
    ranges = "192.168.1.0/24";
    expect(((await call("/network/mdns", { seconds: 1 })).body.services as unknown[]).length).toBe(
      0,
    );
    expect((await call("/network/ssdp", { seconds: 11 })).status).toBe(400);
    expect((await call("/network/ssdp", { target: "x\r\nMAN: y" })).status).toBe(400);
    rights = ["network.dns"];
    expect((await call("/network/mdns", {})).status).toBe(403);
  });
});
