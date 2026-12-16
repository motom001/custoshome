import { randomBytes } from "node:crypto";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { writeZip } from "@basis-app/packages";
import { memoryStore } from "@basis-app/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { type Gateway, createGateway } from "./app.ts";

/** The tools of CustosHome itself, before any package. */
const GATEWAY_TOOLS = ["custoshome.gateway.status", "custoshome.gateway.suggestions"];
import { checkUpstream, localName, snake } from "./upstream.ts";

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
  - { key: url, name: Address, type: address, required: true }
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
    await expect.poll(() => gateway.tools.list().length).toBe(5);
    const plan = await gateway.packages.manager.planRemove(["home_assistant"], admin);
    await gateway.packages.manager.run(plan.id, {}, admin);
    expect(gateway.tools.list().map((t) => t.name)).toEqual(GATEWAY_TOOLS);
    expect(gateway.packages.upstreams.list()).toEqual([]);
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
  });
});
