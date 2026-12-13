import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Starts CustosHome the way the image does, with plain `node` and type stripping (#40). A syntax Node cannot strip
 * (parameter properties, enums …) stops the start here instead of in the container.
 */
describe("start", () => {
  it("starts with plain node", async () => {
    const dir = mkdtempSync(join(tmpdir(), "custoshome-start-"));
    const child = spawn(process.execPath, ["src/main.ts"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: {
        PATH: process.env.PATH,
        PORT: "0",
        DATA_DIR: dir,
        ADMIN_EMAIL: "admin@example.org",
        PUBLIC_URL: "https://custoshome.example.org",
        SITE_DIR: join(dir, "no-site"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    try {
      await new Promise<void>((done, fail) => {
        const timer = setTimeout(
          () => fail(new Error(`CustosHome did not start:\n${out}`)),
          30_000,
        );
        child.stdout.on("data", () => {
          if (out.includes("is ready.")) {
            clearTimeout(timer);
            done();
          }
        });
        child.on("exit", (code) => {
          clearTimeout(timer);
          fail(new Error(`CustosHome stopped (${code}):\n${out}`));
        });
      });
      expect(out).toContain("is ready.");
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 40_000);
});
