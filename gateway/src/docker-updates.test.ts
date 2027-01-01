import { mkdtempSync, rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDockerBridge } from "./docker-socket.ts";
import {
  type Container,
  DockerUpdates,
  type Job,
  ownContainer,
  sameWithImage,
  splitImage,
} from "./docker-updates.ts";

/** Made-up containers and images only. */
const hex = (c: string) => c.repeat(64);
const sha = (c: string) => `sha256:${hex(c)}`;

const garden = (more: Partial<Container> = {}): Container => ({
  Id: hex("a"),
  Name: "/garden",
  Image: sha("1"),
  Config: {
    Image: "example/garden:1",
    Hostname: "a".repeat(12),
    Env: ["PATH=/bin", "VERSION=1", "SECRET=made-up"],
    Cmd: ["serve"],
    Entrypoint: ["/entry"],
    WorkingDir: "/app",
    User: "1000",
    Labels: { "org.opencontainers.image.version": "1", mine: "yes" },
    Volumes: { "/data": {} },
    ExposedPorts: { "80/tcp": {}, "8080/tcp": {} },
  },
  HostConfig: {
    NetworkMode: "home",
    RestartPolicy: { Name: "always" },
    Binds: ["photos:/photos"],
    Privileged: false,
    Memory: 64,
    PortBindings: { "8080/tcp": [{ HostPort: "18080" }] },
  },
  Mounts: [
    { Type: "volume", Name: "photos", Destination: "/photos", RW: true },
    { Type: "volume", Name: hex("9"), Destination: "/data", RW: true },
  ],
  State: { Running: true, Status: "running" },
  NetworkSettings: {
    Networks: {
      extra: { MacAddress: "02:42:ac:12:00:02", IPAddress: "172.18.0.2" },
      home: {
        Aliases: ["shop", "a".repeat(12)],
        IPAMConfig: { IPv4Address: "172.30.0.9" },
        MacAddress: "02:11:22:33:44:55",
        IPAddress: "172.30.0.9",
      },
    },
  },
  ...more,
});
const OLD_IMAGE = {
  Env: ["PATH=/bin", "VERSION=1"],
  Cmd: ["serve"],
  Entrypoint: ["/entry"],
  WorkingDir: "/app",
  User: "",
  Labels: { "org.opencontainers.image.version": "1" },
  ExposedPorts: { "80/tcp": {} },
};

describe("the same container with another image", () => {
  const { body, networks } = sameWithImage(garden(), OLD_IMAGE, "example/garden:2");

  it("keeps what somebody set and leaves out what the old image brought", () => {
    expect(body).toMatchObject({
      Image: "example/garden:2",
      Env: ["SECRET=made-up"],
      User: "1000",
      Labels: { mine: "yes", "custoshome.previous": hex("a") },
      ExposedPorts: { "8080/tcp": {} },
      HostConfig: { RestartPolicy: { Name: "always" }, Memory: 64, Privileged: false },
    });
    for (const key of ["Cmd", "Entrypoint", "WorkingDir", "Hostname", "Volumes"])
      expect(body, key).not.toHaveProperty(key);
    expect((body.Labels as object) ?? {}).not.toHaveProperty("org.opencontainers.image.version");
  });

  it("takes volumes without a name along, so no data stays behind", () => {
    expect((body.HostConfig as { Binds: string[] }).Binds).toEqual([
      "photos:/photos",
      `${hex("9")}:/data`,
    ]);
  });

  it("keeps networks with addresses and names, the main one first", () => {
    expect(networks).toEqual([
      [
        "home",
        {
          IPAMConfig: { IPv4Address: "172.30.0.9" },
          Aliases: ["shop"],
          MacAddress: "02:11:22:33:44:55",
        },
      ],
      // An address Docker made from the IP address is not carried over.
      ["extra", {}],
    ]);
  });

  it("keeps a command somebody chose, and names no host where the network is shared", () => {
    const old = garden();
    old.Config.Cmd = ["other"];
    old.Config.Hostname = "chosen";
    old.HostConfig.NetworkMode = `container:${hex("b")}`;
    const made = sameWithImage(old, OLD_IMAGE, "example/garden:2");
    expect(made.body.Cmd).toEqual(["other"]);
    expect(made.body).not.toHaveProperty("Hostname");
    expect(made.body).not.toHaveProperty("ExposedPorts");
    expect(made.networks).toEqual([]);
  });
});

it("reads the name of an image", () => {
  expect(splitImage("example")).toEqual({ repository: "example", tag: "latest" });
  expect(splitImage("reg.example.org:5000/a/b")).toEqual({
    repository: "reg.example.org:5000/a/b",
    tag: "latest",
  });
  expect(splitImage(`example/a:1@${sha("1")}`)).toEqual({ repository: "example/a", tag: "1" });
  expect(splitImage(`example/a@${sha("1")}`)).toEqual({ repository: "example/a", tag: null });
  expect(splitImage(sha("1"))).toBeNull();
});

it("finds its own container by its mounts", () => {
  const line = `1 2 0:3 /docker/containers/${hex("c")}/hostname /etc/hostname rw`;
  expect(ownContainer(line)).toBe(hex("c"));
  expect(ownContainer("1 2 0:3 / / rw")).toBeNull();
});

describe("steps of an update", () => {
  let folder: string;
  let socket: string;
  let docker: Server;
  let containers: Container[];
  let images: Record<string, { Id: string; Config?: object }>;
  let drivers: Record<string, string>;
  let asked: string[];
  let created: Record<string, unknown>[];
  let startFails: string | null;
  let pullSays: string;
  let updates: DockerUpdates;

  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), "custoshome-updates-"));
    socket = join(folder, "docker.sock");
    containers = [garden()];
    images = {
      "example/garden:1": { Id: sha("1"), Config: OLD_IMAGE },
      [sha("1")]: { Id: sha("1"), Config: OLD_IMAGE },
      "example/garden:2": { Id: sha("2"), Config: {} },
    };
    drivers = { home: "bridge", extra: "bridge", lan: "macvlan" };
    asked = [];
    created = [];
    startFails = null;
    pullSays = '{"status":"Pulling","id":"2"}\n{"status":"Pull complete","id":"abc"}\n';
    docker = createServer(async (req, res) => {
      const url = new URL(req.url!, "http://docker");
      let text = "";
      for await (const part of req) text += String(part);
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      const say = (status: number, answer?: unknown) => {
        res.statusCode = status;
        res.end(answer === undefined ? "" : JSON.stringify(answer));
      };
      if (req.method !== "GET") asked.push(`${req.method} ${req.url}`);
      const image = /^\/images\/(.+)\/json$/u.exec(url.pathname)?.[1];
      if (image) return images[image] ? say(200, images[image]) : say(404, { message: "no image" });
      if (url.pathname === "/images/create") return void res.end(pullSays);
      const network = /^\/networks\/([^/]+)$/u.exec(url.pathname)?.[1];
      if (network) return drivers[network] ? say(200, { Driver: drivers[network] }) : say(404);
      if (url.pathname.startsWith("/networks/")) return say(200);
      if (url.pathname === "/containers/json")
        return say(
          200,
          containers.map((c) => ({
            Id: c.Id,
            Names: [c.Name],
            Image: c.Config.Image,
            State: c.State?.Running ? "running" : "exited",
            Labels: c.Config.Labels,
            HostConfig: { NetworkMode: c.HostConfig.NetworkMode },
          })),
        );
      if (url.pathname === "/containers/create") {
        created.push(body);
        const { HostConfig, NetworkingConfig: _, ...config } = body;
        containers.push({
          Id: hex("e"),
          Name: `/${url.searchParams.get("name")}`,
          Image: sha("2"),
          Config: config,
          HostConfig: HostConfig as Container["HostConfig"],
          State: { Running: false },
        });
        return say(201, { Id: hex("e") });
      }
      const [, id, action] = /^\/containers\/([^/]+)(?:\/(\w+))?$/u.exec(url.pathname) ?? [];
      const c = containers.find((x) => x.Id === id || x.Name === `/${id}`);
      if (!c) return say(404, { message: "no such container" });
      if (req.method === "DELETE") {
        containers = containers.filter((x) => x !== c);
        return say(204);
      }
      if (action === "json") return say(200, c);
      if (action === "stop") c.State = { Running: false };
      if (action === "rename") c.Name = `/${url.searchParams.get("name")}`;
      if (action === "update") c.HostConfig.RestartPolicy = body.RestartPolicy as object as never;
      if (action === "start") {
        if (startFails && c.Id === hex("e")) return say(500, { message: startFails });
        c.State = { Running: true };
      }
      say(204);
    });
    await new Promise<void>((done) => docker.listen(socket, done));
    updates = new DockerUpdates({ socket, self: null });
  });
  afterEach(async () => {
    await new Promise<void>((done) => docker.close(() => done()));
    rmSync(folder, { recursive: true, force: true });
  });

  const step = async (method: string, path: string) => {
    const r = await updates.answer(method, `/custoshome/containers/${path}`);
    await updates.idle();
    return { status: r.status, body: r.body as { message?: string; to?: string } };
  };
  const status = async () =>
    (await updates.answer("GET", "/custoshome/updates")).body as {
      jobs: Job[];
      kept: Record<string, unknown>[];
    };
  const names = () => containers.map((c) => [c.Name, c.State?.Running === true]);

  it("says what it would do without doing it", async () => {
    const r = await step("GET", "garden/replace?tag=2");
    expect(r).toMatchObject({
      status: 200,
      body: { image: "example/garden:1", to: "example/garden:2", to_id: sha("2") },
    });
    expect(asked).toEqual([]);
  });

  it("moves a container to the new image and keeps the old one, stopped for good", async () => {
    expect((await step("POST", "garden/replace?tag=2")).status).toBe(202);
    expect(names()).toEqual([
      ["/garden-custoshome-old", false],
      ["/garden", true],
    ]);
    expect(containers[0]!.HostConfig.RestartPolicy).toEqual({ Name: "no" });
    // The new one is there before the old one stops.
    expect(asked[0]).toContain("/containers/create");
    expect(asked[1]).toBe("POST /networks/extra/connect");
    const { jobs, kept } = await status();
    expect(jobs[0]).toMatchObject({ step: "replace", container: "garden", state: "done" });
    expect(kept).toMatchObject([{ container: "garden", kept: "garden-custoshome-old" }]);
    // A second update needs a decision about the kept one first.
    images["example/garden:3"] = { Id: sha("3") };
    expect((await step("POST", "garden/replace?tag=3")).body.message).toContain("still kept");
  });

  it("goes back by itself when the new container does not start", async () => {
    startFails = "port is taken";
    await step("POST", "garden/replace?tag=2");
    expect(names()).toEqual([["/garden", true]]);
    expect(containers[0]!.Id).toBe(hex("a"));
    expect(containers[0]!.HostConfig.RestartPolicy).toEqual({ Name: "always" });
    expect((await status()).jobs[0]).toMatchObject({
      state: "failed",
      says: "port is taken. The old container runs again.",
    });
  });

  it("brings the old container back, or removes it", async () => {
    await step("POST", "garden/replace?tag=2");
    await step("POST", "garden/restore");
    expect(names()).toEqual([["/garden", true]]);
    expect(containers[0]).toMatchObject({
      Id: hex("a"),
      HostConfig: { RestartPolicy: { Name: "always" } },
    });
    expect((await step("POST", "garden/restore")).status).toBe(404);

    await step("POST", "garden/replace?tag=2");
    containers[1]!.State = { Running: false };
    expect((await step("POST", "garden/forget")).body.message).toContain("Bring it back");
    containers[1]!.State = { Running: true };
    await step("POST", "garden/forget");
    expect(names()).toEqual([["/garden", true]]);
    expect(containers[0]!.Id).toBe(hex("e"));
    // Never with its volumes, never forced.
    expect(asked.at(-1)).toBe(`DELETE /containers/${hex("a")}`);
  });

  it("puts right what a restart cut off", async () => {
    await step("POST", "garden/replace?tag=2");
    containers[1]!.State = { Running: false };
    containers[1]!.Name = "/garden-custoshome-new";
    expect(await updates.recover()).toEqual(["garden"]);
    expect(names()).toEqual([["/garden", true]]);
    expect(containers[0]!.Id).toBe(hex("a"));
    expect(await updates.recover()).toEqual([]);
  });

  it("pulls only the image of the container, and says when Docker could not", async () => {
    expect((await step("POST", "garden/pull?tag=2")).body.to).toBe("example/garden:2");
    expect(asked).toEqual(["POST /images/create?fromImage=example%2Fgarden&tag=2"]);
    expect((await status()).jobs[0]).toMatchObject({ state: "done" });
    pullSays = '{"status":"Pulling"}\n{"error":"no space left on device"}\n';
    await step("POST", "garden/pull?tag=2");
    expect((await status()).jobs[0]).toMatchObject({
      state: "failed",
      says: "no space left on device.",
    });
  });

  it("takes one step at a time", async () => {
    const both = await Promise.all([
      updates.answer("POST", "/custoshome/containers/garden/pull?tag=2"),
      updates.answer("POST", "/custoshome/containers/garden/replace?tag=2"),
    ]);
    await updates.idle();
    expect(both.map((r) => r.status)).toEqual([202, 409]);
  });

  it("refuses what it cannot do safely", async () => {
    const refused = async (
      change: (c: Container) => void,
      says: string,
      path = "replace?tag=2",
    ) => {
      containers = [garden()];
      change(containers[0]!);
      const r = await step("POST", `garden/${path}`);
      expect(r.status, says).toBeGreaterThanOrEqual(400);
      expect(r.body.message).toContain(says);
      expect(asked, says).toEqual([]);
    };
    await refused(
      (c) => (c.Config.Image = "ghcr.io/motom001/custoshome:next"),
      "CustosHome itself",
    );
    await refused((c) => (c.Config.Image = "jc21/nginx-proxy-manager:2"), "reverse proxy");
    await refused(
      (c) => (c.HostConfig.PortBindings = { "8443/tcp": [{ HostPort: "443" }] }),
      "reverse proxy",
    );
    await refused((c) => (c.Config.Image = sha("1")), "only an id");
    await refused((c) => (c.Config.Image = `example/garden@${sha("1")}`), "digest", "pull");
    await refused((c) => (c.HostConfig.AutoRemove = true), "--rm");
    await refused((c) => (c.State = { Running: false }), "does not run");
    await refused(() => {}, "already runs", "replace?tag=1");
    await refused(() => {}, "Pull it first", "replace?tag=9");
    await refused(() => {
      containers.push(
        garden({
          Id: hex("b"),
          Name: "/beside",
          HostConfig: { NetworkMode: `container:${hex("a")}` },
        }),
      );
    }, "beside uses the network");
  });

  describe("tells the reverse proxy from others", () => {
    /** A container with an address of its own that asks for port 443. */
    const onLan = (image: string, networks = ["lan"]) => {
      const c = garden();
      c.Config.Image = image;
      c.HostConfig.PortBindings = { "443/tcp": [{ HostPort: "443" }] };
      c.NetworkSettings = {
        Networks: Object.fromEntries(networks.map((n) => [n, { IPAddress: "192.0.2.11" }])),
      };
      containers = [c];
    };
    const pull = async () => (await step("GET", "garden/pull?tag=2")).status;

    it("lets port 443 pass where it has no effect on the host", async () => {
      onLan("example/garden:1");
      expect(await pull()).toBe(200);
      onLan("example/garden:1", ["lan", "home"]);
      expect(await pull()).toBe(403);
      // Docker does not say what network it is.
      onLan("example/garden:1", ["unknown"]);
      expect(await pull()).toBe(403);
    });

    it("keeps proxies and web servers out of reach there too", async () => {
      for (const image of ["jc21/nginx-proxy-manager:2", "nginx:1", "traefik:3"]) {
        onLan(image);
        expect(await pull(), image).toBe(403);
      }
    });

    it("keeps whoever answers at the public address out of reach", async () => {
      updates = new DockerUpdates({
        socket,
        self: null,
        resolve: async (host) => (host === "custoshome.example.org" ? ["192.0.2.11"] : []),
      });
      onLan("example/garden:1");
      expect(await pull()).toBe(200);
      updates.publicUrl = "https://custoshome.example.org";
      expect(await pull()).toBe(403);
      containers[0]!.NetworkSettings!.Networks!.lan!.IPAddress = "192.0.2.12";
      expect(await pull()).toBe(200);
    });

    it("lets a DNS server pass and says what to note first", async () => {
      onLan("adguard/adguardhome", ["home"]);
      images["adguard/adguardhome:2"] = { Id: sha("2") };
      const r = await step("GET", "garden/replace?tag=2");
      expect(r.status).toBe(200);
      expect((r.body as { hint?: string }).hint).toContain("DNS server");
      expect(asked).toEqual([]);
    });
  });

  it("never touches its own container, whatever its image is called", async () => {
    updates = new DockerUpdates({ socket, self: hex("a") });
    expect((await step("POST", "garden/replace?tag=2")).status).toBe(403);
    expect(asked).toEqual([]);
  });

  it("never touches the container whose network it uses", async () => {
    containers.push(
      garden({
        Id: hex("c"),
        Name: "/custos",
        HostConfig: { NetworkMode: `container:${hex("a")}` },
      }),
    );
    updates = new DockerUpdates({ socket, self: hex("c") });
    const r = await step("POST", "garden/replace?tag=2");
    expect(r).toMatchObject({ status: 403 });
    expect(r.body.message).toContain("CustosHome uses the network of garden");
    expect(asked).toEqual([]);
  });

  it("takes a container and a tag, nothing else", async () => {
    for (const [method, path] of [
      ["POST", "garden/replace?tag=2&image=evil"],
      ["POST", "garden/replace?tag=2/../3"],
      ["POST", "garden/replace?tag=evil:1"],
      ["POST", "garden/remove"],
      ["POST", "../garden/replace"],
      ["DELETE", "garden/replace?tag=2"],
    ] as const)
      expect((await step(method, path)).status, path).toBeGreaterThanOrEqual(400);
    expect(asked).toEqual([]);
  });

  it("answers only at the address with the secret of the package", async () => {
    const bridge = await startDockerBridge({ socket, port: 0 });
    const path = "/custoshome/containers/garden/replace?tag=2";
    expect((await fetch(bridge.url + path, { method: "POST" })).status).toBe(403);
    expect((await fetch(`${bridge.url}/custoshome/updates`)).status).toBe(403);
    expect(asked).toEqual([]);
    expect((await fetch(bridge.packageUrl + path)).status).toBe(200);
    await new Promise<void>((done) => bridge.server.close(() => done()));
  });
});
