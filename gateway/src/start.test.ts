import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Starts CustosHome the way the image does, with plain `node` and type stripping (#40). A syntax Node cannot strip
 * (parameter properties, enums …) stops the start here instead of in the container. It ends on SIGTERM by itself: as
 * the first process of a container nothing else would end it, and Docker would kill it after ten seconds.
 */
describe("start", () => {
  it("starts with plain node and ends on SIGTERM", async () => {
    const dir = mkdtempSync(join(tmpdir(), "custoshome-start-"));
    const child = spawn(process.execPath, ["src/launch.ts"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: {
        PATH: process.env.PATH,
        CUSTOSHOME_PORT: "0",
        CUSTOSHOME_DATA_DIR: dir,
        CUSTOSHOME_PUBLIC_URL: "https://custoshome.example.org",
        CUSTOSHOME_SITE_DIR: join(dir, "no-site"),
        CUSTOSHOME_DOCKER_SOCKET: "off",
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
          if (out.includes("starts for the first time")) {
            clearTimeout(timer);
            done();
          }
        });
        child.on("exit", (code) => {
          clearTimeout(timer);
          fail(new Error(`CustosHome stopped (${code}):\n${out}`));
        });
      });
      expect(out).toContain("set it up");
      const base = /http:\/\/localhost:\d+/u.exec(out)![0];
      const made = await fetch(`${base}/api/setup`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify({
          name: "Sam",
          email: "sam@example.org",
          password: "a demo password",
        }),
      });
      expect(made.status).toBe(201);
      // The same port now answers as CustosHome, and knows who set it up.
      const cookie = made.headers.get("set-cookie")!.split(";")[0]!;
      const me = await fetch(`${base}/api/me`, { headers: { cookie } });
      expect(await me.json()).toMatchObject({ email: "sam@example.org", admin: true });
      expect(await (await fetch(`${base}/api/setup`)).json()).toEqual({ open: false });
      expect(out).toContain("is ready.");
      expect(out).not.toContain("a demo password");
      const ended = once(child, "exit");
      child.kill("SIGTERM");
      // Code 0 and no signal: CustosHome ended itself. Ended by the system it would be [null, "SIGTERM"].
      expect(await ended).toEqual([0, null]);
    } finally {
      child.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 40_000);

  // Root writes everywhere, so there is nothing to see as root.
  it.skipIf(process.getuid?.() === 0)(
    "shows a folder it cannot write, and goes on",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "custoshome-closed-"));
      chmodSync(dir, 0o500);
      const child = spawn(process.execPath, ["src/launch.ts"], {
        cwd: new URL("..", import.meta.url).pathname,
        env: {
          PATH: process.env.PATH,
          CUSTOSHOME_PORT: "0",
          CUSTOSHOME_DATA_DIR: dir,
          CUSTOSHOME_DOCKER_SOCKET: "off",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      const says = (text: string) =>
        vi.waitFor(() => expect(out).toContain(text), { timeout: 20_000, interval: 50 });
      try {
        await says("The page at port");
        const port = /The page at port (\d+)/u.exec(out)![1]!;
        const page = await fetch(`http://localhost:${port}/`, { headers: { accept: "text/html" } });
        expect(await page.text()).toContain("chown");
        chmodSync(dir, 0o700);
        await says("starts for the first time");
      } finally {
        child.kill();
        chmodSync(dir, 0o700);
        rmSync(dir, { recursive: true, force: true });
      }
    },
    40_000,
  );
});
