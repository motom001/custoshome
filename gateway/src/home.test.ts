import {
  AuditLog,
  McpTools,
  type McpTool,
  type McpToolContext,
  Rights,
  memoryStore,
} from "@basis-app/server";
import { describe, expect, it } from "vitest";
import { type Source, checkHome, Home, readHome } from "./home.ts";

// A made-up home: Hue with two connections, Homey with one, Zigbee2MQTT whose tool is not running. Made-up data only.
const actor = {
  account: { id: "a1" },
  via: "connection",
  viaId: "g1",
} as unknown as McpToolContext["actor"];
const declaration = [
  { key: "home.rooms.list:1", name: "Rooms", tool: "rooms.list" },
  { key: "home.devices.list:1", name: "Devices", tool: "devices.list" },
  { key: "home.scenes.list:1", name: "Scenes", tool: "scenes.list" },
];

function setUp(o: { sourceMs?: number } = {}) {
  const store = memoryStore();
  const rights = new Rights(store, new AuditLog(store, Date.now), Date.now);
  const tools = new McpTools(rights);
  const calls: Array<[string, Record<string, unknown>]> = [];
  const pkgTool = (
    name: string,
    answer: (input: Record<string, unknown>) => Promise<unknown>,
    instances?: Array<{ id: string; name: string }>,
  ): McpTool => ({
    name,
    title: { en: name, de: name },
    description: name,
    kind: "read",
    ...(instances ? { instances } : {}),
    run: async (input) => {
      calls.push([name, input]);
      return (await answer(input)) as never;
    },
  });
  const hue = [
    { id: "living_room", name: "Hue living room" },
    { id: "attic", name: "Hue attic" },
  ];
  tools.add(
    pkgTool(
      "hue.rooms.list",
      async (i) => ({
        text: "…",
        data: {
          rooms:
            i.instance === "attic"
              ? [{ id: "hue:r9", name: "Attic", in: null, devices: 1 }]
              : [{ id: "hue:r1", name: "Kitchen", in: null, devices: 3 }],
        },
      }),
      hue,
    ),
  );
  tools.add(
    pkgTool(
      "hue.devices.list",
      async () => ({
        text: "…",
        data: {
          devices: [
            {
              id: "hue:d1",
              name: "Kitchen spot",
              room: "Kitchen",
              kind: "dimmable_light",
              values: {},
              reachable: false,
            },
          ],
        },
      }),
      hue,
    ),
  );
  tools.add(
    pkgTool("hue.scenes.list", async () => ({ text: "…", data: { scenes: "not a list" } }), hue),
  );
  tools.add(
    pkgTool("homey.rooms.list", async () => ({
      text: "…",
      data: {
        rooms: [
          { id: "homey:z2", name: "Kitchen", in: "Ground floor", devices: 2 },
          { id: "homey:z3", name: "Bath", in: "Ground floor", devices: 1 },
        ],
      },
    })),
  );
  tools.add(
    pkgTool("homey.devices.list", async () => {
      throw new Error("made-up failure");
    }),
  );
  tools.add(
    pkgTool("homey.scenes.list", async () => ({
      text: "…",
      data: { scenes: [{ id: "homey:m1", name: "Evening", room: null, active: true }] },
    })),
  );
  const home = new Home({ tools, ...o });
  return { tools, home, calls };
}

const context = (denied: string[] = []) => ({
  actor,
  scopes: ["mcp:read"],
  may: async (tool: string) => (denied.includes(tool) ? ("deny" as const) : ("allow" as const)),
});

describe("the content kind home", () => {
  it("takes one entry per shared tool of home 1 and names what does not fit", () => {
    expect(checkHome(declaration)).toEqual([]);
    expect(
      checkHome([
        { key: "home.rooms.list:2", name: "Rooms", tool: "rooms.list" },
        { key: "home.automations.list:1", name: "Flows", tool: "flows.list" },
        { key: "home.devices.list:1", name: "", tool: "Devices" },
        { key: "home.scenes.list:1", name: "Scenes", tool: "scenes.list" },
        { key: "home.scenes.list:1", name: "Moods", tool: "moods.list" },
      ]),
    ).toEqual([
      "entry 1: this CustosHome speaks home 1, not 2.",
      "entry 2: key must be home.<tool>:<version>, tool one of rooms.list, devices.list, scenes.list.",
      "entry 3: name is missing.",
      "entry 3: tool must name a tool of the package, such as rooms.list.",
      "entry 5: home.scenes.list is named twice.",
    ]);
    expect(checkHome({})).toEqual(["home must be a list."]);
    expect(
      readHome([...declaration, { key: "home.rooms.list:2", name: "x", tool: "x.y" }]),
    ).toEqual([
      { shared: "rooms.list", tool: "rooms.list", name: "Rooms" },
      { shared: "devices.list", tool: "devices.list", name: "Devices" },
      { shared: "scenes.list", tool: "scenes.list", name: "Scenes" },
    ]);
  });

  it("offers the shared tools while a package declares them", () => {
    const { tools, home } = setUp();
    const shared = () =>
      tools
        .list()
        .filter((t) => t.name.startsWith("home."))
        .map((t) => t.name);
    expect(shared()).toEqual([]);
    home.declare({ id: "hue", name: "Philips Hue" }, declaration.slice(0, 1));
    expect(shared()).toEqual(["home.rooms.list"]);
    home.declare({ id: "homey", name: "Homey" }, declaration);
    expect(shared()).toEqual(["home.rooms.list", "home.devices.list", "home.scenes.list"]);
    home.declare({ id: "homey", name: "Homey" }, null);
    expect(shared()).toEqual(["home.rooms.list"]);
    const kind = home.kind();
    expect(
      kind.preview!(declaration, declaration.slice(0, 1), { id: "x", name: "x", version: "1" }),
    ).toEqual({
      added: ["home.devices.list", "home.scenes.list"],
      changed: [],
      removed: [],
    });
  });
});

describe("asking every system at once", () => {
  it("asks every connection the caller may read and names the source of every entry", async () => {
    const { tools, home, calls } = setUp();
    home.declare({ id: "hue", name: "Philips Hue" }, declaration);
    home.declare({ id: "homey", name: "Homey" }, declaration);
    const answer = await tools.get("home.rooms.list")!.run({}, context(["hue.@attic.rooms.list"]));
    const { text, data } = answer as {
      text: string;
      data: { rooms: { name: string; source: Source }[] };
    };
    expect(text).toBe(
      "3 rooms from Homey, Hue living room:\n" +
        "- Bath, in Ground floor: 1 device (Homey)\n" +
        "- Kitchen, in Ground floor: 2 devices (Homey)\n" +
        "- Kitchen: 3 devices (Hue living room)\n",
    );
    expect(data.rooms.map((r) => [r.name, r.source])).toEqual([
      ["Bath", { package: "homey", connection: null, name: "Homey" }],
      ["Kitchen", { package: "homey", connection: null, name: "Homey" }],
      ["Kitchen", { package: "hue", connection: "living_room", name: "Hue living room" }],
    ]);
    // The attic was not asked at all.
    expect(calls.map(([n, i]) => `${n} ${String(i.instance ?? "")}`).sort()).toEqual([
      "homey.rooms.list ",
      "hue.rooms.list living_room",
    ]);
  });

  it("passes the filters on and names a source that fails, is too slow or does not speak home 1", async () => {
    const { tools, home, calls } = setUp({ sourceMs: 50 });
    home.declare({ id: "hue", name: "Philips Hue" }, declaration);
    home.declare({ id: "homey", name: "Homey" }, declaration);
    home.declare({ id: "zigbee2mqtt", name: "Zigbee2MQTT" }, declaration);
    const devices = (await tools
      .get("home.devices.list")!
      .run({ room: "kitchen" }, context(["hue.@attic.devices.list"]))) as {
      text: string;
      data: Record<string, unknown>;
    };
    expect(devices.text).toBe(
      "1 device from Hue living room:\n" +
        "- Kitchen spot (Kitchen, dimmable_light, not reachable) (Hue living room, id hue:d1)\n" +
        "Not answered: Homey, its call failed.\n" +
        "Not answered: Zigbee2MQTT, its tool is not running.\n",
    );
    expect(calls.find(([n]) => n === "hue.devices.list")![1]).toEqual({
      room: "kitchen",
      instance: "living_room",
    });
    const scenes = (await tools.get("home.scenes.list")!.run({}, context())) as { text: string };
    expect(scenes.text).toBe(
      "1 scene from Homey:\n" +
        "- Evening, active (Homey)\n" +
        "Not answered: Hue living room, its answer is not in home 1.\n" +
        "Not answered: Hue attic, its answer is not in home 1.\n" +
        "Not answered: Zigbee2MQTT, its tool is not running.\n",
    );

    tools.add({ ...tools.get("homey.rooms.list")!, run: () => new Promise(() => {}) });
    const slow = (await tools.get("home.rooms.list")!.run({}, context())) as { text: string };
    expect(slow.text).toContain("Not answered: Homey, no answer in time.\n");
  });

  it("names the reason a package gives, and is failed itself only when no source answers", async () => {
    const { tools, home } = setUp({});
    home.declare({ id: "homey", name: "Homey" }, declaration);
    home.declare({ id: "hue", name: "Philips Hue" }, declaration);
    const refused = async () => ({
      text: "Homey does not accept the API key (401).\nCheck it.",
      failed: true as const,
    });
    tools.add({ ...tools.get("homey.rooms.list")!, run: refused });
    tools.add({ ...tools.get("homey.scenes.list")!, run: refused });
    const rooms = (await tools.get("home.rooms.list")!.run({}, context())) as {
      text: string;
      failed?: boolean;
    };
    expect(rooms.text).toContain("Not answered: Homey, Homey does not accept the API key (401).\n");
    expect(rooms.failed).toBeUndefined();
    const scenes = (await tools.get("home.scenes.list")!.run({}, context())) as {
      failed?: boolean;
    };
    expect(scenes.failed).toBe(true);
  });

  it("leaves out a source whose reading is asked, and names its own tool (#168)", async () => {
    const { home } = setUp();
    home.declare({ id: "homey", name: "Homey" }, declaration);
    const answer = await home.ask(
      "rooms.list",
      {},
      {
        ...context(),
        may: async (tool) => (tool.startsWith("homey.") ? "confirm" : "deny"),
      },
    );
    expect(answer).toMatchObject({ failed: true, data: { sources: [] } });
    expect(JSON.stringify(answer)).toContain("call homey_rooms_list for it");
  });

  it("asks nothing for a caller whose rights it cannot ask", async () => {
    const { tools, home, calls } = setUp();
    home.declare({ id: "homey", name: "Homey" }, declaration);
    const answer = (await tools.get("home.rooms.list")!.run({}, { actor, scopes: [] })) as {
      text: string;
    };
    expect(answer.text).toBe("No smart home system you may read answers rooms.list.\n");
    expect(calls).toEqual([]);
  });
});
