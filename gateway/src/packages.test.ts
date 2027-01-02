import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeZip } from "@basis-app/packages";
import { type Store, memoryStore, sqliteStore } from "@basis-app/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Gateway, createGateway } from "./app.ts";
import { ownRanges } from "./network/fence.ts";
import { mcpTool } from "./packages.ts";

const enc = (s: string) => new Uint8Array(Buffer.from(s));

const MANIFEST = `schema: 1
id: demo_system
name: Demo system
description: A made-up system for tests.
de: { name: Demo-System, description: Ein erfundenes System für Tests. }
version: 0.1.0
author: { name: Demo Author, github: demo }
licence: MIT
app: ">=0.0.0"
dependencies: {}
settings:
  - { key: url, name: Address, type: address }
`;

/** Install and uninstall against the SQLite store, as in the container (#51, basis-app #247). */
describe("installing and removing a package", () => {
  let dir: string;
  let store: Store;
  let gateway: Gateway;
  const admin = { id: "admin", name: "admin@example.org" };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "custoshome-packages-"));
    store = sqliteStore({ path: join(dir, "custoshome.db") });
    gateway = createGateway({ store, key: randomBytes(32), issuer: "http://127.0.0.1:1" });
  });
  afterEach(async () => {
    await gateway.packages.upstreams.stop();
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("removes an installed package with its settings", async () => {
    const zip = writeZip([
      ["manifest.yaml", enc(MANIFEST)],
      ["README.md", enc("# Demo system\n")],
    ]);
    const install = await gateway.packages.manager.planUpload(zip, admin);
    expect(install.problems).toEqual([]);
    const installed = await gateway.packages.manager.run(
      install.id,
      { origin: true, rights: true, publisher: true },
      admin,
    );
    expect(installed.packages.map((p) => [p.id, p.ok, p.message])).toEqual([
      ["demo_system", true, undefined],
    ]);
    await gateway.packages.manager.saveSettings(
      "demo_system",
      { url: "http://127.0.0.1:9" },
      admin,
    );

    const remove = await gateway.packages.manager.planRemove(["demo_system"], admin);
    const removed = await gateway.packages.manager.run(remove.id, {}, admin);
    expect(removed.packages.map((p) => [p.id, p.ok, p.message])).toEqual([
      ["demo_system", true, undefined],
    ]);
    expect((await gateway.packages.manager.installed()).map((p) => p.id)).not.toContain(
      "demo_system",
    );
  });
});

/** A module that does nothing (exports buffer, event and action), enough to install a package with code. */
const QUIET_MODULE = Buffer.from(
  "AGFzbQEAAAABDAJgAX8Bf2ACf38BfwIPAQNlbnYGbWVtb3J5AgACAwQDAAEBBAUBcAEBAQYIAX8BQYCIBAsHGwMGYnVmZmVyAAAFZXZlbnQAAQZhY3Rpb24AAgoRAwUAQYAICwQAQQALBABBAAs=",
  "base64",
);

/** A made-up network package with the setting "Allowed ranges". */
const networkPackage = (id: string, name: string, nameDe: string) =>
  writeZip([
    [
      "manifest.yaml",
      enc(`schema: 1
id: ${id}
name: ${name}
description: A made-up network package for tests.
de: { name: ${nameDe}, description: Ein erfundenes Netzwerkpaket für Tests. }
version: 0.1.0
author: { name: Demo Author, github: demo }
licence: MIT
app: ">=0.0.0"
dependencies: {}
code:
  module: code/package.wasm
  rights: [network.scan]
  actions: true
  settings:
    - { key: ranges, name: Allowed ranges, type: ranges }
`),
    ],
    ["README.md", enc(`# ${name}\n`)],
    ["code/package.wasm", new Uint8Array(QUIET_MODULE)],
  ]);

describe("found networks under Allowed ranges (#126)", () => {
  let dir: string;
  let store: Store;
  let gateway: Gateway;
  const admin = { id: "admin", name: "admin@example.org" };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "custoshome-networks-"));
    store = sqliteStore({ path: join(dir, "custoshome.db") });
    gateway = createGateway({ store, key: randomBytes(32), issuer: "http://127.0.0.1:1" });
  });
  afterEach(async () => {
    await gateway.packages.upstreams.stop();
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("offers the networks of CustosHome and the ranges other network packages name", async () => {
    const m = gateway.packages.manager;
    for (const [id, name, de] of [
      ["scan_a", "Scan A", "Scan A"],
      ["omada_demo", "Omada demo", "Omada-Demo"],
    ] as const) {
      const plan = await m.planUpload(networkPackage(id, name, de), admin);
      expect(plan.problems).toEqual([]);
      await m.run(plan.id, { origin: true, rights: true, publisher: true }, admin);
    }
    await m.saveSettings("omada_demo", { ranges: "192.168.20.0/24, 192.168.30.0/24" }, admin);

    const own = ownRanges()
      .filter((r) => r.includes("."))
      .map((range) => ({ range, label: "Network of CustosHome", labelDe: "Netz von CustosHome" }));
    const networks = (await m.settings("scan_a")).networks ?? [];
    expect(networks).toEqual(
      expect.arrayContaining([
        ...own,
        { range: "192.168.20.0/24", label: "Omada demo", labelDe: "Omada-Demo" },
        { range: "192.168.30.0/24", label: "Omada demo", labelDe: "Omada-Demo" },
      ]),
    );
    // A package does not offer its own ranges back to itself.
    expect((await m.settings("omada_demo")).networks ?? []).not.toContainEqual(
      expect.objectContaining({ label: "Omada demo" }),
    );
  });
});

describe("tool titles for AI assistants (#78)", () => {
  it("start with the package's name", () => {
    const tool = mcpTool(
      {
        name: "omada.logs.list",
        package: "omada",
        title: { en: "Read alerts and events", de: "Warnungen und Ereignisse lesen" },
        description: "Alerts of the last hours.",
        kind: "read",
        run: async () => ({ text: "" }),
      } as Parameters<typeof mcpTool>[0],
      "Omada",
    );
    expect(tool.title).toEqual({
      en: "Omada: Read alerts and events",
      de: "Omada: Warnungen und Ereignisse lesen",
    });
  });
});

describe("the lock of a package's tool for AI assistants (#134)", () => {
  it("holds while no row allows the tool, and opens with its package", async () => {
    const gateway = createGateway({
      store: memoryStore(),
      key: randomBytes(32),
      issuer: "http://127.0.0.1:1",
    });
    const tool = (name: string, more: object) =>
      mcpTool({
        name,
        package: "demo",
        title: { en: name, de: name },
        description: "Made up.",
        kind: "write",
        run: async () => ({ text: "" }),
        preview: async () => "",
        ...more,
      } as Parameters<typeof mcpTool>[0]);
    gateway.tools.add(tool("demo.notes.add", {}));
    gateway.tools.add(tool("demo.alerts.change", { assistant: "none" }));
    const system = { account: null, via: "system", viaId: null } as const;
    const account = await gateway.accounts.create(system, {
      email: "sam@example.org",
      name: "Sam",
      role: "admin",
    });
    const actor = { account, via: "session", viaId: "s", fresh: true } as const;
    const column = { kind: "connection", id: "claude" } as const;
    const decide = (name: string) =>
      gateway.rights.authorize({
        account,
        tool: name,
        through: { scopes: ["mcp:read", "mcp:write"], connection: "claude" },
      });
    const set = (row: string) => gateway.rights.setMany(actor, [{ column, row, level: "confirm" }]);

    expect(await decide("demo.alerts.change")).toBe("deny");
    await set("demo");
    expect(await decide("demo.notes.add")).toBe("confirm");
    expect(await decide("demo.alerts.change")).toBe("confirm");
  });

  it("follows the package for a tool that comes with an update, until its own row closes it", async () => {
    const gateway = createGateway({
      store: memoryStore(),
      key: randomBytes(32),
      issuer: "http://127.0.0.1:1",
    });
    const tool = (name: string, more: object) =>
      mcpTool({
        name,
        package: "docker",
        title: { en: name, de: name },
        description: "Made up.",
        kind: "write",
        rights: ["D"],
        run: async () => ({ text: "" }),
        preview: async () => "",
        ...more,
      } as Parameters<typeof mcpTool>[0]);
    gateway.tools.add(tool("docker.images.old", {}));
    const system = { account: null, via: "system", viaId: null } as const;
    const account = await gateway.accounts.create(system, {
      email: "sam@example.org",
      name: "Sam",
      role: "admin",
    });
    const actor = { account, via: "session", viaId: "s", fresh: true } as const;
    await gateway.moveRights();
    const columns = [{ kind: "connection", id: "claude" }] as const;
    const all = ["C", "R", "U", "D", "X"] as const;
    const allow = (row: string, rights: readonly (typeof all)[number][]) =>
      Promise.all(
        columns.map((column) =>
          gateway.rights.setGrant(actor, { column, row, rights: [...rights], grant: "yes" }),
        ),
      );
    const decide = (name: string, connection: string) =>
      gateway.rights.authorize({
        account,
        tool: name,
        through: { scopes: ["mcp:read", "mcp:write"], connection },
      });
    await allow("docker", all);
    expect(await decide("docker.images.old", "claude")).not.toBe("deny");

    // The update brings the locked tool: what the package allows holds for it too. A new app may do nothing yet.
    gateway.tools.add(tool("docker.images.remove", { assistant: "none" }));
    expect(await decide("docker.images.remove", "claude")).not.toBe("deny");
    expect(await decide("docker.images.old", "new-app")).toBe("deny");
    expect(await decide("docker.images.remove", "new-app")).toBe("deny");
    // Closed in its own row, it stays closed until the package is allowed again.
    await gateway.rights.setGrant(actor, {
      column: { kind: "connection", id: "claude" },
      row: "docker.images.remove",
      rights: ["D"],
      grant: "no",
    });
    expect(await decide("docker.images.remove", "claude")).toBe("deny");
    await allow("docker", all);
    expect(await decide("docker.images.remove", "claude")).not.toBe("deny");
  });
});

describe("the one table of rights (basis-app ADR 0006)", () => {
  const create = async () => {
    const gateway = createGateway({
      store: memoryStore(),
      key: randomBytes(32),
      issuer: "http://127.0.0.1:1",
    });
    const system = { account: null, via: "system", viaId: null } as const;
    const account = await gateway.accounts.create(system, {
      email: "sam@example.org",
      name: "Sam",
      role: "admin",
    });
    const add = (name: string, more: object) =>
      gateway.tools.add(
        mcpTool({
          name,
          package: "demo",
          title: { en: name, de: name },
          description: "Made up.",
          kind: "write",
          run: async () => ({ text: "" }),
          preview: async () => "",
          ...more,
        } as Parameters<typeof mcpTool>[0]),
      );
    const decide = (tool: string, args?: Record<string, unknown>) =>
      gateway.rights.authorize({
        account,
        tool,
        ...(args ? { args } : {}),
        through: { scopes: ["mcp:read", "mcp:write"], connection: "claude" },
      });
    const actor = { account, via: "session", viaId: "s", fresh: true } as const;
    return { gateway, add, decide, actor };
  };

  it("takes over the levels of before and changes nothing an assistant may do", async () => {
    const { gateway, add, decide, actor } = await create();
    add("demo.notes.list", { kind: "read" });
    add("demo.notes.add", {});
    add("demo.alerts.change", {});
    const column = { kind: "connection", id: "claude" } as const;
    await gateway.rights.setMany(actor, [{ column, row: "demo.notes", level: "confirm" }]);
    const all = async () =>
      Promise.all(
        ["demo.notes.list", "demo.notes.add", "demo.alerts.change"].map((n) => decide(n)),
      );
    const before = await all();
    expect(before).toEqual(["allow", "confirm", "deny"]);
    await gateway.moveRights();
    expect(await all()).toEqual(before);
    // At every start: the second time there is nothing left to move.
    expect(await gateway.moveRights()).toEqual([]);
  });

  it("asks per action for what a package says its tool does", async () => {
    const { gateway, add, decide, actor } = await create();
    add("demo.notes.change", {
      rights: { by: "action", values: { rename: ["U"], remove: ["D"] } },
    });
    await gateway.moveRights();
    const column = { kind: "connection", id: "claude" } as const;
    await gateway.rights.setGrant(actor, { column, row: "demo", rights: ["U"], grant: "ask" });
    expect(await decide("demo.notes.change", { action: "rename" })).toBe("confirm");
    expect(await decide("demo.notes.change", { action: "remove" })).toBe("deny");
  });
});
