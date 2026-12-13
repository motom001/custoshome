import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkWritable, chooseOwner, notWritable } from "./data-owner.ts";

const image = { uid: 1000, gid: 1000 };

describe("data folder owner (#42)", () => {
  it("runs as the owner of a folder of a normal user, unchanged", () => {
    expect(chooseOwner({ uid: 1026, gid: 100 }, image)).toEqual({
      user: { uid: 1026, gid: 100 },
      handOver: false,
    });
  });

  it("hands a folder of root to the image's user, and never takes group root", () => {
    expect(chooseOwner({ uid: 0, gid: 0 }, image)).toEqual({ user: image, handOver: true });
    expect(chooseOwner({ uid: 1026, gid: 0 }, image)).toEqual({ user: image, handOver: true });
  });

  it("explains a folder it cannot write, with the fix", () => {
    const e = notWritable("/data", image, new Error("EACCES"));
    expect(e.message).toContain("/data");
    expect(e.message).toContain("1000:1000");
    expect(e.message).toContain("sudo chown -R 1000:1000");
  });

  it.skipIf(process.getuid?.() === 0)("refuses a folder without write rights", () => {
    const dir = mkdtempSync(join(tmpdir(), "custoshome-ro-"));
    chmodSync(dir, 0o500);
    try {
      expect(() => checkWritable(dir, image)).toThrow(/sudo chown/u);
    } finally {
      chmodSync(dir, 0o700);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes a folder it may write, and creates a missing one", () => {
    const dir = mkdtempSync(join(tmpdir(), "custoshome-rw-"));
    try {
      expect(() => checkWritable(join(dir, "data"), image)).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
