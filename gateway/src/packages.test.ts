import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeZip } from "@basis-app/packages";
import { type Store, sqliteStore } from "@basis-app/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Gateway, createGateway } from "./app.ts";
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
