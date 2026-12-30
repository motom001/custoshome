import type { McpTool } from "@basis-app/server";
import { expect, it } from "vitest";
import { kindOf } from "./same-kind.ts";

const tool = {
  name: "demo.change",
  title: { en: "Change", de: "Ändern" },
  description: "Made up.",
  kind: "write",
  rights: { by: "action", values: { create: ["C"], delete: ["D"] } },
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["create", "delete"] },
      what: { type: "string", enum: ["area", "label"] },
      name: { type: "string" },
      force: { type: "boolean" },
      path: { type: "string" },
    },
  },
  preview: async () => "",
  run: async () => "",
} as unknown as McpTool;
const kind = (args: Record<string, unknown>, path = "demo.change") =>
  kindOf(tool, path, args, args.action === "delete" ? ["D"] : ["C"]);
const base = { action: "delete", what: "area", name: "Hall" };

it("takes another entry as the same kind", () => {
  expect(kind({ ...base, name: "Bath" })?.key).toBe(kind(base)?.key);
  expect(kind(base)?.choices).toEqual(["delete", "area"]);
});

it.each([
  ["another action", { ...base, action: "create" }],
  ["another sort of entry", { ...base, what: "label" }],
  ["a switch that changes what deleting means", { ...base, force: true }],
  ["another endpoint", { ...base, path: "/api/users" }],
])("takes %s as another kind", (_, args) => {
  expect(kind(args)?.key).not.toBe(kind(base)?.key);
});

it("keeps the connections of a package apart", () => {
  expect(kind(base, "demo.@one.change")?.key).not.toBe(kind(base, "demo.@two.change")?.key);
});

it("leaves only ids out of a path", () => {
  const key = (path: string) => kind({ action: "delete", path })?.key;
  expect(key("/api/areas/12")).toBe(key("/api/areas/13"));
  expect(key("/api/areas/12")).not.toBe(key("/api/users/12"));
  expect(key("/api/areas/%2e%2e/users")).not.toBe(key("/api/areas/12/users"));
});

it("has no kind when a choice cannot be read", () => {
  expect(kind({ ...base, what: "area\nlabel" })).toBeNull();
  expect(kind({ ...base, path: "a".repeat(300) })).toBeNull();
});
