import {
  AuditLog,
  McpTools,
  type McpTool,
  type McpToolContext,
  Rights,
  memoryStore,
} from "@basis-app/server";
import { describe, expect, it } from "vitest";
import { Services, checkService, readService } from "./service.ts";

// A made-up home: Docker on two hosts and a router with its phones in a tool of their own. Made-up data only.
const actor = {
  account: { id: "a1" },
  via: "api",
  viaId: "k1",
} as unknown as McpToolContext["actor"];
const help = {
  key: "service.help.not_reachable:1",
  name: "Does not answer",
  means: "The router does not answer.",
  steps: ["Check its power"],
  link: "https://example.org/help",
  de: { name: "Antwortet nicht", means: "Der Router antwortet nicht.", steps: ["Strom prüfen"] },
};
const router = [
  { key: "service.items:1", name: "Items", tool: "service.items" },
  { key: "service.sensors:1", name: "Line", tool: "service.sensors" },
  { key: "service.sensors:1", name: "Phones", tool: "service.phones" },
  help,
];

function setUp() {
  const store = memoryStore();
  const tools = new McpTools(new Rights(store, new AuditLog(store, Date.now), Date.now));
  const add = (name: string, data: Record<string, unknown>, instances?: McpTool["instances"]) =>
    tools.add({
      name,
      title: { en: name, de: name },
      description: name,
      kind: "read",
      ...(instances ? { instances } : {}),
      run: async () => ({ text: "…", data }),
    });
  add(
    "docker.service.items",
    { items: [{ id: "docker:garden/db", name: "db", status: "ok", reasons: [], version: "17" }] },
    [
      { id: "nas", name: "NAS" },
      { id: "shed", name: "Shed" },
    ],
  );
  add("router.service.items", {
    items: [
      {
        id: "router:box",
        name: "Router",
        status: "degraded",
        reasons: [{ id: "phone_not_registered", detail: "1 of 2" }],
        version: null,
      },
    ],
  });
  add("router.service.sensors", {
    sensors: [{ id: "router:down", name: "Download", value: 100, unit: "Mbit/s" }],
  });
  add("router.service.phones", {
    sensors: [{ id: "router:phone-1", name: "Number 1", value: true, unit: null }],
  });
  const services = new Services({ tools });
  services.declare({ id: "docker", name: "Docker" }, router.slice(0, 1));
  services.declare({ id: "router", name: "Router" }, router);
  return { tools, services };
}

const context = (denied: string[] = []) => ({
  actor,
  scopes: [],
  may: async (tool: string) => (denied.includes(tool) ? ("deny" as const) : ("allow" as const)),
});
type Answer = { text: string; failed?: boolean; data: Record<string, any> };
const run = async (tools: McpTools, name: string, input = {}, denied: string[] = []) =>
  (await tools.get(name)!.run(input, context(denied))) as Answer;

describe("the content kind service", () => {
  it("takes answering tools and help, and names what does not fit", () => {
    expect(checkService(router)).toEqual([]);
    expect(
      checkService([
        { key: "service.items:2", name: "x", tool: "service.items" },
        { key: "service.version:1", name: "x", tool: "service.version" },
        { key: "service.items:1", name: "x", tool: "Items" },
        { ...help, steps: ["a", "b"], link: "javascript:alert(1)" },
        help,
        { ...help, de: undefined },
      ]),
    ).toEqual([
      "entry 1: this CustosHome speaks service 1, not 2.",
      "entry 2: key must be service.items:1, service.sensors:1 or service.help.<reason>:1.",
      "entry 3: tool must name a tool of the package, such as service.items.",
      "entry 4: steps needs 1 to 10 texts, as many in German (de) as in English.",
      "entry 4: link must be an https address.",
      "entry 5: is named twice.",
      "entry 6: is named twice.",
      "entry 6: name and means are needed in English and in German (de).",
      "entry 6: steps needs 1 to 10 texts, as many in German (de) as in English.",
    ]);
    expect(checkService({})).toEqual(["service must be a list."]);
    expect(readService([null, { key: 1 }, ...router]).tools).toHaveLength(3);
  });

  it("offers the shared tools while a package declares them", () => {
    const { tools, services } = setUp();
    const shared = () =>
      tools
        .list()
        .map((t) => t.name)
        .filter((n) => n.startsWith("service."));
    expect(shared()).toEqual(["service.items.list", "service.help.list", "service.sensors.list"]);
    services.declare({ id: "router", name: "Router" }, null);
    expect(shared()).toEqual(["service.items.list", "service.help.list"]);
    services.declare({ id: "docker", name: "Docker" }, null);
    expect(shared()).toEqual([]);
  });
});

describe("asking every service at once", () => {
  it("passes the answers on with their source, only from connections the caller may read", async () => {
    const { tools } = setUp();
    const { text, data } = await run(tools, "service.items.list", {}, [
      "docker.@shed.service.items",
    ]);
    expect(text).toBe(
      "- db: ok, version 17 (NAS, id docker:garden/db)\n" +
        "- Router: degraded, phone_not_registered (1 of 2) (Router, id router:box)\n",
    );
    expect(data.items.map((x: { source: unknown }) => x.source)).toEqual([
      { package: "docker", connection: "nas", name: "NAS" },
      { package: "router", connection: null, name: "Router" },
    ]);
    expect(Date.parse(data.at)).toBeGreaterThan(0);
  });

  it("names where a person opens the system, in both lists, and only a plain address", async () => {
    const { tools } = setUp();
    const sources = async (address: unknown) => {
      for (const [question, tool] of [
        ["items", "items"],
        ["sensors", "sensors"],
        ["sensors", "phones"],
      ] as const)
        tools.get(`router.service.${tool}`)!.run = async () => ({
          text: "…",
          data: { address, [question]: [{ id: `router:${tool}`, name: tool }] },
        });
      const items = await run(tools, "service.items.list", {}, ["docker.service.items"]);
      const sensors = await run(tools, "service.sensors.list");
      expect(items.data.sources.at(-1)).toEqual(items.data.items.at(-1).source);
      expect(sensors.data.sources).toEqual([sensors.data.sensors[0].source]);
      expect(sensors.data.sensors[0].source).toEqual(items.data.items.at(-1).source);
      return items.data.items.at(-1).source;
    };
    const router = { package: "router", connection: null, name: "Router" };
    expect(await sources("https://router.example.org/")).toEqual({
      ...router,
      address: "https://router.example.org",
    });
    for (const wrong of [
      "javascript:alert(1)",
      "https://me:secret@router.example.org",
      "https://router.example.org/?token=1",
      "router.example.org",
      7,
      undefined,
    ])
      expect(await sources(wrong)).toEqual(router);
  });

  it("joins the tools a package splits its sensors over, each with its own right", async () => {
    const { tools } = setUp();
    const all = await run(tools, "service.sensors.list");
    expect(all.data.sensors).toHaveLength(2);
    expect(all.data.sources).toHaveLength(1);
    const some = await run(tools, "service.sensors.list", {}, ["router.service.phones"]);
    expect(some.text).toBe("- Download: 100 Mbit/s (Router)\n");
    expect(some.data.failed).toEqual([]);
  });

  it("passes on the entries a sensor is about and names the first of them in the text", async () => {
    const { tools } = setUp();
    const about = async (affected: unknown) => {
      const sensor = { id: "router:off", name: "Offline", value: 25, unit: null, affected };
      tools.get("router.service.sensors")!.run = async () => ({
        text: "…",
        data: { sensors: [sensor] },
      });
      const { text, data } = await run(tools, "service.sensors.list", {}, [
        "router.service.phones",
      ]);
      expect(data.sensors[0]).toMatchObject(sensor);
      return text;
    };
    expect(
      await about([
        { id: "1", name: "Lamp", detail: "Kitchen", path: "/devices/1" },
        { id: "2", name: "Plug" },
      ]),
    ).toBe("- Offline: 25 (Router): Lamp (Kitchen), Plug\n");
    expect(await about([])).toBe("- Offline: 25 (Router)\n");
    const many = Array.from({ length: 25 }, (_, i) => ({ id: `${i}`, name: `L${i}` }));
    expect(await about(many)).toMatch(/: L0, .*, L19 and 5 more\n$/u);
  });

  it("gives the help only of packages the caller may read", async () => {
    const { tools } = setUp();
    const found = await run(tools, "service.help.list", { reason: "not_reachable" });
    expect(found.data.help).toMatchObject([
      { package: "router", reason: "not_reachable", de: { steps: ["Strom prüfen"] } },
    ]);
    const denied = ["items", "sensors", "phones"].map((t) => `router.service.${t}`);
    expect((await run(tools, "service.help.list", {}, denied)).data.help).toEqual([]);
    expect((await run(tools, "service.help.list", { package: "docker" })).data.help).toEqual([]);
  });
});
