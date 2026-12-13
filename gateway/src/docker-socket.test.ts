import { mkdtempSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dockerRefusal, startDockerBridge } from "./docker-socket.ts";

/** A made-up Docker engine on a Unix socket; it records what reaches it. */
const reached: string[] = [];
let engine: Server;
let bridge: Server;
let url: string;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "custoshome-docker-"));
  const socket = join(dir, "docker.sock");
  engine = createServer((req, res) => {
    reached.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([{ Names: ["/garden-db"], State: "running" }]));
  });
  await new Promise<void>((done) => engine.listen(socket, done));
  ({ server: bridge, url } = await startDockerBridge({ socket, port: 0 }));
});
afterAll(async () => {
  await new Promise<void>((done) => bridge.close(() => done()));
  await new Promise<void>((done) => engine.close(() => done()));
  rmSync(dir, { recursive: true, force: true });
});

describe("Docker bridge without a socket proxy", () => {
  it("passes the reading requests of the docker package", async () => {
    const r = await fetch(`${url}/containers/json?all=1`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual([{ Names: ["/garden-db"], State: "running" }]);
    expect(
      (await fetch(`${url}/v1.47/containers/garden-db/logs?stdout=1&stderr=1&tail=20`)).status,
    ).toBe(200);
    expect(
      (await fetch(`${url}/containers/garden-db/stats?stream=false&one-shot=true`)).status,
    ).toBe(200);
    expect(reached).toEqual([
      "GET /containers/json?all=1",
      "GET /v1.47/containers/garden-db/logs?stdout=1&stderr=1&tail=20",
      "GET /containers/garden-db/stats?stream=false&one-shot=true",
    ]);
  });

  it("refuses everything else without touching the socket", async () => {
    const before = reached.length;
    for (const [method, path] of [
      ["POST", "/containers/create"],
      ["POST", "/containers/garden-db/start"],
      ["DELETE", "/containers/garden-db"],
      ["GET", "/containers/garden-db/archive?path=/etc"],
      ["GET", "/containers/garden-db/logs?follow=1"],
      ["GET", "/containers/garden-db/stats"],
      ["GET", "/secrets"],
      ["GET", "/containers/garden-db%2F..%2F..%2Fsecrets/json"],
    ] as const) {
      const r = await fetch(`${url}${path}`, { method });
      expect(r.status, `${method} ${path}`).toBe(403);
    }
    expect(reached.length).toBe(before);
  });

  it("checks paths before anything else", () => {
    expect(dockerRefusal("GET", "/info")).toBeNull();
    expect(dockerRefusal("GET", "/containers/../exec/x/json")).toBe("not a plain path");
    expect(dockerRefusal("HEAD", "/_ping")).toBe("only GET passes");
    expect(dockerRefusal("GET", "/containers/json?filters=x")).toBe("query filters not allowed");
    expect(dockerRefusal("GET", "/containers/x/stats?stream=1")).toBe("streaming not allowed");
  });
});
