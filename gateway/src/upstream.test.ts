import { randomBytes } from "node:crypto";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { writeZip } from "@basis-app/packages";
import { memoryStore } from "@basis-app/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { connectionState } from "@basis-app/workbench";
import { type Gateway, createGateway } from "./app.ts";
import { ConnectionCalls } from "./connection-calls.ts";

/** The tools of CustosHome itself, before any package. */
const GATEWAY_TOOLS = [
  "custoshome.gateway.status",
  "custoshome.plan.propose",
  "custoshome.plan.status",
  "custoshome.plan.done",
  "custoshome.upload.address",
  "custoshome.gateway.suggestions",
];
import { checkUpstream, localName, signInFrom, snake } from "./upstream.ts";

const TOKEN = "demo-token-for-tests";
const enc = (s: string) => new Uint8Array(Buffer.from(s));

/** A made-up MCP server in the shape of Home Assistant's: tools named `<group>__<Tool>`, bearer token. */
function fakeHomeAssistant(calls: string[]) {
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.writeHead(401).end();
      return;
    }
    const mcp = new McpServer({ name: "Demo house", version: "1.0.0" });
    mcp.registerTool(
      "homeassistant__GetLiveContext",
      {
        description: "States of the devices of the demo house.",
        annotations: { readOnlyHint: true },
      },
      async () => ({ content: [{ type: "text", text: "Kitchen light: on" }] }),
    );
    mcp.registerTool(
      "config__get_area_settings",
      { description: "Settings of an area.", inputSchema: { area: z.string() } },
      async ({ area }) => ({ content: [{ type: "text", text: `Area ${area}: floor 1` }] }),
    );
    mcp.registerTool(
      "intent__HassTurnOn",
      { description: "Turns a device on.", inputSchema: { name: z.string() } },
      async ({ name }) => {
        if (name === "Attic light")
          return { content: [{ type: "text", text: "No such light" }], isError: true };
        calls.push(`turn on ${name}`);
        return { content: [{ type: "text", text: `${name} is on` }] };
      },
    );
    const transport = new StreamableHTTPServerTransport({});
    res.on("close", () => void transport.close());
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  });
  return server;
}

const MANIFEST = `schema: 1
id: home_assistant
name: Home Assistant
description: Passes the tools of Home Assistant's MCP server through.
de: { name: Home Assistant, description: Reicht die Werkzeuge des MCP-Servers von Home Assistant durch. }
version: 0.1.0
author: { name: Demo Author, github: demo }
licence: MIT
app: ">=0.0.0"
dependencies: {}
contents:
  mcpUpstream: contents/upstream.yaml
settings:
  - { key: url, name: Address, type: address }
  - { key: token, name: Long-lived access token, type: secret, required: true }
`;
const UPSTREAM = `address: url
path: /api/mcp
signIn: { kind: token, setting: token }
separator: "__"
read: ["^config__get_"]
`;

describe("passing an MCP server through (Home Assistant)", () => {
  let upstream: Server;
  let address: string;
  let gateway: Gateway;
  const calls: string[] = [];
  const system = { account: null, via: "system", viaId: null } as const;
  const admin = { id: "admin", name: "admin@example.org" };

  beforeEach(async () => {
    calls.length = 0;
    upstream = fakeHomeAssistant(calls);
    await new Promise<void>((done) => upstream.listen(0, "127.0.0.1", done));
    address = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    gateway = createGateway({
      store: memoryStore(),
      key: randomBytes(32),
      issuer: "http://127.0.0.1:1",
    });
  });
  afterEach(async () => {
    await gateway.packages.upstreams.stop();
    await new Promise<void>((done) => upstream.close(() => done()));
  });

  async function install() {
    const zip = writeZip([
      ["manifest.yaml", enc(MANIFEST)],
      ["README.md", enc("# Home Assistant\n")],
      ["contents/upstream.yaml", enc(UPSTREAM)],
    ]);
    const plan = await gateway.packages.manager.planUpload(zip, admin);
    expect(plan.problems).toEqual([]);
    await gateway.packages.manager.run(
      plan.id,
      { origin: true, rights: true, publisher: true },
      admin,
    );
  }

  it("offers nothing until address and token are set, then the upstream tools with their groups", async () => {
    await install();
    await new Promise((r) => setTimeout(r, 20));
    expect(gateway.packages.upstreams.list()).toEqual([
      { id: "home_assistant", name: "Home Assistant", state: { state: "not-set-up" } },
    ]);
    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: address, token: TOKEN },
      admin,
    );
    await expect
      .poll(() => gateway.packages.upstreams.list()[0]?.state)
      .toEqual({
        state: "connected",
        tools: 3,
      });
    const tools = new Map(gateway.tools.list().map((t) => [t.name, t]));
    expect([...tools.keys()].sort()).toEqual([
      "custoshome.gateway.status",
      "custoshome.gateway.suggestions",
      "custoshome.plan.done",
      "custoshome.plan.propose",
      "custoshome.plan.status",
      "custoshome.upload.address",
      "home_assistant.config.get_area_settings",
      "home_assistant.homeassistant.get_live_context",
      "home_assistant.intent.hass_turn_on",
    ]);
    expect(tools.get("home_assistant.homeassistant.get_live_context")?.kind).toBe("read");
    expect(tools.get("home_assistant.config.get_area_settings")?.kind).toBe("read");
    const turnOn = tools.get("home_assistant.intent.hass_turn_on")!;
    expect(turnOn.kind).toBe("write");

    const context = { actor: { account: null, via: "system", viaId: null } as never, scopes: [] };
    expect(
      await tools.get("home_assistant.config.get_area_settings")!.run({ area: "kitchen" }, context),
    ).toBe("Area kitchen: floor 1");
    expect(await turnOn.preview!({ name: "Kitchen light" }, context)).toBe(
      'Would call intent__HassTurnOn of Home Assistant with {"name":"Kitchen light"}.',
    );
    expect(calls).toEqual([]);
    expect(await turnOn.run({ name: "Kitchen light" }, context)).toBe("Kitchen light is on");
    expect(await turnOn.run({ name: "Attic light" }, context)).toEqual({
      text: "The system answered with an error: No such light",
      failed: true,
    });
    // Each request to the upstream is a step of the call in the log of requests (#118).
    const traced: { kind: string; method?: string; host?: string; status?: number | null }[] = [];
    await tools
      .get("home_assistant.config.get_area_settings")!
      .run({ area: "kitchen" }, { ...context, trace: (s) => traced.push(s) });
    expect(traced.length).toBeGreaterThan(0);
    expect(traced[0]).toMatchObject({
      kind: "net",
      method: "POST",
      host: new URL(address).host,
      status: 200,
    });
    expect(calls).toEqual(["turn on Kitchen light"]);

    const status = await tools.get("custoshome.gateway.status")!.run({}, context);
    expect(status).toContain("Home Assistant 0.1.0 (connected, 3 tools)");
    // The token stays sealed in the store and never reaches a tool answer.
    expect(
      JSON.stringify(await gateway.packages.store.get("packages.settings.home_assistant")),
    ).not.toContain(TOKEN);
    void system;
  });

  it("disconnects while the connection is disabled, and comes back with its settings (#197)", async () => {
    await install();
    const { manager, upstreams } = gateway.packages;
    await manager.saveSettings("home_assistant", { url: address, token: TOKEN }, admin);
    const state = () => upstreams.list()[0]?.state.state;
    await expect.poll(state).toBe("connected");
    await manager.enableInstance("home_assistant", "default", false, admin);
    await expect.poll(state).toBe("disabled");
    expect(gateway.tools.list().map((t) => t.name)).toEqual(GATEWAY_TOOLS);
    // Neither a start nor a test connects.
    await upstreams.start();
    expect(await upstreams.check("home_assistant")).toMatchObject({
      ok: false,
      error: "the connection is disabled",
    });
    expect(state()).toBe("disabled");
    await manager.enableInstance("home_assistant", "default", true, admin);
    await expect.poll(state).toBe("connected");
    expect(gateway.tools.list()).toHaveLength(GATEWAY_TOOLS.length + 3);
  });

  it("drops the tools with a wrong token, and when the package is removed", async () => {
    await install();
    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: address, token: "wrong" },
      admin,
    );
    await expect.poll(() => gateway.packages.upstreams.list()[0]?.state.state).toBe("failed");
    expect(gateway.tools.list().map((t) => t.name)).toEqual(GATEWAY_TOOLS);

    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: address, token: TOKEN },
      admin,
    );
    await expect.poll(() => gateway.tools.list().length).toBe(GATEWAY_TOOLS.length);
    const plan = await gateway.packages.manager.planRemove(["home_assistant"], admin);
    await gateway.packages.manager.run(plan.id, {}, admin);
    expect(gateway.tools.list().map((t) => t.name)).toEqual(GATEWAY_TOOLS);
    expect(gateway.packages.upstreams.list()).toEqual([]);
  });

  it("tests the connection at the MCP server, and names why it does not stand", async () => {
    await install();
    expect(await gateway.packages.upstreams.check("docker")).toBeNull();
    expect(await gateway.packages.upstreams.check("home_assistant")).toMatchObject({
      ok: false,
      tool: "tools/list",
      error: "the address or the key is missing",
    });
    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: address, token: "wrong" },
      admin,
    );
    expect(await gateway.packages.upstreams.check("home_assistant")).toMatchObject({
      ok: false,
      error: "the key was not accepted (401)",
    });
    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: "http://169.254.169.254", token: TOKEN },
      admin,
    );
    expect(await gateway.packages.upstreams.check("home_assistant")).toMatchObject({
      ok: false,
      error: "this address cannot be a server of the home: it is reserved for other uses",
    });
    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: "http://127.0.0.1:1", token: TOKEN },
      admin,
    );
    expect((await gateway.packages.upstreams.check("home_assistant"))?.error).toMatch(
      /^nobody answers at this address|^not reachable/u,
    );
    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: address, token: TOKEN },
      admin,
    );
    expect(await gateway.packages.upstreams.check("home_assistant")).toMatchObject({
      ok: true,
      tool: "tools/list",
    });
  });

  it("marks the connection by its tests and calls, also after a restart (#195)", async () => {
    const { calls: kept, manager, store } = gateway.packages;
    const lines = () => kept.states()[0]?.history ?? [];
    const mark = async () =>
      connectionState(await manager.settings("home_assistant"), lines(), undefined);
    await install();
    expect(await gateway.packages.upstreams.check("home_assistant")).toMatchObject({ ok: false });
    expect(await mark()).toMatchObject({ kind: "todo", reason: "missing" });

    await manager.saveSettings("home_assistant", { url: address, token: "wrong" }, admin);
    await gateway.packages.upstreams.check("home_assistant");
    expect(await mark()).toMatchObject({
      kind: "failed",
      error: "the key was not accepted (401)",
    });

    await manager.saveSettings("home_assistant", { url: address, token: TOKEN }, admin);
    await gateway.packages.upstreams.check("home_assistant");
    expect(await mark()).toMatchObject({ kind: "ok" });

    // The system answers with an error of its own: the connection stands.
    const context = { actor: { account: null, via: "system", viaId: null } as never, scopes: [] };
    const turnOn = gateway.tools
      .list()
      .find((t) => t.name === "home_assistant.intent.hass_turn_on")!;
    await turnOn.run({ name: "Attic light" }, context);
    expect(lines().at(-1)).toMatchObject({ name: "intent__HassTurnOn", ok: true });
    expect(JSON.stringify(lines())).not.toContain("Attic");
    expect(await mark()).toMatchObject({ kind: "ok" });

    // It goes away: the next call says so.
    await new Promise<void>((done) => {
      upstream.close(() => done());
      upstream.closeAllConnections();
    });
    await expect(turnOn.run({ name: "Kitchen light" }, context)).rejects.toThrow();
    expect(await mark()).toMatchObject({ kind: "failed" });

    const quiet = { info() {}, warn() {}, error() {}, debug() {} } as never;
    const again = new ConnectionCalls({ store, logger: quiet });
    await again.add({ id: "home_assistant", name: "Home Assistant", version: "0.1.0" });
    await expect.poll(async () => store.get("connections.calls.home_assistant")).toEqual(lines());
    expect(again.states()[0]!.history.length).toBeGreaterThan(0);

    const plan = await manager.planRemove(["home_assistant"], admin);
    await manager.run(plan.id, {}, admin);
    expect(kept.states()).toEqual([]);
    await expect.poll(async () => store.get("connections.calls.home_assistant")).toBeUndefined();
  });

  it("takes key and address from the pasted configuration block of the upstream app", async () => {
    await install();
    const block = JSON.stringify(
      {
        mcpServers: {
          home: {
            type: "http",
            url: `${address}/api/mcp`,
            headers: { Authorization: `Bearer ${TOKEN}` },
          },
        },
      },
      null,
      2,
    );
    // No address of its own: the one in the block is used.
    await gateway.packages.manager.saveSettings("home_assistant", { token: block }, admin);
    expect(await gateway.packages.upstreams.check("home_assistant")).toMatchObject({ ok: true });
    expect(gateway.tools.list().filter((t) => t.name.startsWith("home_assistant."))).toHaveLength(
      3,
    );
    // With an address of its own, that one wins over the block's.
    await gateway.packages.manager.saveSettings(
      "home_assistant",
      { url: "http://127.0.0.1:1", token: block },
      admin,
    );
    expect(await gateway.packages.upstreams.check("home_assistant")).toMatchObject({ ok: false });
  });
});

describe("upstream names and checks", () => {
  it("turns upstream names into tool names of the package", () => {
    expect(snake("HassTurnOn")).toBe("hass_turn_on");
    expect(snake("GetLiveContext")).toBe("get_live_context");
    expect(snake("get-area settings")).toBe("get_area_settings");
    expect(snake("2fa")).toBe("t_2fa");
    const u = {
      address: "url",
      path: "/api/mcp",
      signIn: { kind: "token" as const, setting: "token" },
    };
    expect(localName("home_assistant", { ...u, separator: "__" }, "intent__HassTurnOn")).toBe(
      "home_assistant.intent.hass_turn_on",
    );
    expect(localName("homey", u, "list_devices")).toBe("homey.other.list_devices");
    expect(localName("homey", u, "!!!")).toBeNull();
  });

  it("finds the key in what was pasted: plain, with Bearer, or as a configuration block", () => {
    expect(signInFrom("  demo-key ")).toEqual({ token: "demo-key", url: null });
    expect(signInFrom("Bearer demo-key")).toEqual({ token: "demo-key", url: null });
    expect(
      signInFrom(
        '{"mcpServers":{"demo":{"type":"http","url":"https://demo.example/mcp","headers":{"Authorization":"Bearer dvxai_demo"}}}}',
      ),
    ).toEqual({ token: "dvxai_demo", url: "https://demo.example/mcp" });
    expect(
      signInFrom('{"url":"ftp://demo.example/mcp","headers":{"authorization":"demo-key"}}'),
    ).toEqual({ token: "demo-key", url: null });
    expect(signInFrom('{"mcpServers":{"demo":{"url":"https://demo.example/mcp"}}}')).toEqual({
      token: null,
      url: null,
    });
    expect(signInFrom("{ not json")).toEqual({ token: null, url: null });
  });

  it("names what is wrong in an mcpUpstream content", () => {
    expect(
      checkUpstream({
        address: "url",
        path: "/api/mcp",
        signIn: { kind: "token", setting: "token" },
      }),
    ).toEqual([]);
    expect(
      checkUpstream({ address: "URL", path: "api", signIn: { kind: "password" }, read: ["("] }),
    ).toHaveLength(4);
    const good = { address: "url", path: "/mcp", signIn: { kind: "token", setting: "token" } };
    const upload = { tool: "upload_link", path: "/upload/[\\w-]+", maxMB: 50, endings: ["zip"] };
    expect(checkUpstream({ ...good, uploads: [upload] })).toEqual([]);
    expect(
      checkUpstream({ ...good, uploads: [{ path: "upload", maxMB: 900, endings: [".zip"] }] }),
    ).toHaveLength(4);
  });
});
