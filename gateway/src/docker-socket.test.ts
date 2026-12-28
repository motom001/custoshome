import { mkdtempSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

describe("Docker bridge to the mounted socket", () => {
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

describe("Removing images over the bridge (#146)", () => {
  const UNUSED = `sha256:${"a".repeat(64)}`;
  const RUNNING = `sha256:${"b".repeat(64)}`;
  const STOPPED = `sha256:${"c".repeat(64)}`;
  let containers: unknown;
  let listStatus = 200;
  let docker: Server;
  let on: Server;
  let onUrl: string;
  let plainUrl: string;
  let folder: string;
  const removed: string[] = [];

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "custoshome-docker-"));
    const socket = join(folder, "docker.sock");
    docker = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.method === "DELETE") {
        removed.push(req.url ?? "");
        return void res.end(JSON.stringify([{ Deleted: UNUSED }]));
      }
      res.statusCode = listStatus;
      res.end(JSON.stringify(containers));
    });
    await new Promise<void>((done) => docker.listen(socket, done));
    ({
      server: on,
      url: plainUrl,
      packageUrl: onUrl,
    } = await startDockerBridge({ socket, port: 0 }));
  });
  beforeEach(() => {
    removed.length = 0;
    listStatus = 200;
    containers = [
      { Names: ["/garden-db"], State: "running", ImageID: RUNNING },
      { Names: ["/weather"], State: "exited", ImageID: STOPPED },
    ];
  });
  afterAll(async () => {
    await new Promise<void>((done) => on.close(() => done()));
    await new Promise<void>((done) => docker.close(() => done()));
    rmSync(folder, { recursive: true, force: true });
  });
  const remove = (path: string) => fetch(`${onUrl}${path}`, { method: "DELETE" });

  it("removes nothing at the address without the secret of the package", async () => {
    for (const base of [plainUrl, `${plainUrl}/${"0".repeat(48)}`]) {
      const r = await fetch(`${base}/images/${UNUSED}`, { method: "DELETE" });
      expect(r.status).toBe(403);
    }
    expect(removed).toEqual([]);
  });

  it("reads at both addresses and names the secret in no answer", async () => {
    expect(onUrl).toMatch(/\/[0-9a-f]{48}$/u);
    for (const base of [plainUrl, onUrl])
      expect((await fetch(`${base}/containers/json?all=1`)).status).toBe(200);
    const secret = onUrl.slice(plainUrl.length + 1);
    expect(await (await remove("/images/prune")).text()).not.toContain(secret);
  });

  it("removes an image no container uses, for the docker package", async () => {
    const r = await remove(`/images/${UNUSED}`);
    expect(r.status).toBe(200);
    expect(removed).toEqual([`/images/${UNUSED}`]);
  });

  it("refuses an image of a running or stopped container", async () => {
    for (const [id, name] of [
      [RUNNING, "garden-db"],
      [STOPPED, "weather"],
    ]) {
      const r = await remove(`/images/${id}`);
      expect(r.status).toBe(409);
      expect(((await r.json()) as { message: string }).message).toContain(name);
    }
    expect(removed).toEqual([]);
  });

  it("removes nothing when Docker does not say what is in use", async () => {
    listStatus = 500;
    expect((await remove(`/images/${UNUSED}`)).status).toBe(502);
    listStatus = 200;
    containers = [{ Names: ["/garden-db"] }];
    expect((await remove(`/images/${UNUSED}`)).status).toBe(502);
    containers = { message: "not a list" };
    expect((await remove(`/images/${UNUSED}`)).status).toBe(502);
    expect(removed).toEqual([]);
  });

  it("lets no other change pass, not even for the docker package", async () => {
    for (const [method, path] of [
      ["DELETE", `/images/${UNUSED}?force=true`],
      ["DELETE", `/images/${UNUSED}?`],
      ["DELETE", "/images/postgres:17"],
      ["DELETE", `/images/${"a".repeat(64)}`],
      ["DELETE", `/images/../containers/${"a".repeat(64)}`],
      ["DELETE", "/containers/garden-db"],
      ["DELETE", "/volumes/garden-data"],
      ["DELETE", "/networks/garden"],
      ["POST", `/images/${UNUSED}`],
      ["POST", "/images/prune"],
      ["POST", "/containers/create"],
    ])
      expect(dockerRefusal(method, path, true), `${method} ${path}`).not.toBeNull();
  });
});
