import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { groupsFor } from "./socket-group.ts";

describe("group of the Docker socket (#37)", () => {
  it("adds no group without a socket", () => {
    expect(groupsFor(1000, undefined)).toEqual([1000]);
    expect(groupsFor(1000, "off")).toEqual([1000]);
    expect(groupsFor(1000, "/nowhere/docker.sock")).toEqual([1000]);
  });

  it("adds the group that owns a mounted socket", async () => {
    const dir = mkdtempSync(join(tmpdir(), "custoshome-sock-"));
    const path = join(dir, "docker.sock");
    const server = createServer();
    await new Promise<void>((done) => server.listen(path, done));
    try {
      const own = process.getgid!();
      expect(groupsFor(own, path)).toEqual([own]);
      expect(groupsFor(own + 1, path)).toEqual([own + 1, own]);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
