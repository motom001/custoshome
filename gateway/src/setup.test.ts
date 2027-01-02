import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Accounts,
  AuditLog,
  PasswordSignIn,
  Sessions,
  memoryStore,
  setPasswordTestParameters,
} from "@basis-app/server";
import { publicOrigin, setupHandler } from "./setup.ts";
import { siteFiles } from "./site.ts";

const BASE = "http://localhost:3000";
const info = { address: "127.0.0.1", origin: BASE, https: false };
const SAM = {
  name: "Sam",
  email: "sam@example.org",
  password: "a demo password",
  locale: "de",
  publicUrl: "https://custoshome.example.org/",
};

describe("the first start", () => {
  let site: string;
  beforeAll(() => {
    setPasswordTestParameters({ m: 64, t: 1, p: 1 });
    site = mkdtempSync(join(tmpdir(), "custoshome-setup-"));
    mkdirSync(join(site, "assets"));
    writeFileSync(join(site, "index.html"), "<!doctype html><head><title>CustosHome</title>");
    writeFileSync(join(site, "assets", "app.js"), "console.log('made up');");
  });
  afterAll(() => {
    setPasswordTestParameters(null);
    rmSync(site, { recursive: true, force: true });
  });

  function make(publicUrl?: string) {
    const store = memoryStore();
    const log = new AuditLog(store, Date.now);
    const did: string[] = [];
    const handler = setupHandler({
      store,
      accounts: new Accounts(store, log, Date.now),
      passwords: new PasswordSignIn(store, log, Date.now),
      sessions: new Sessions(store, log, Date.now),
      site: siteFiles(site),
      publicUrl,
      save: async (url) => void did.push(`save ${url}`),
      start: async (url) => void did.push(`start ${url}`),
    });
    const get = (path: string) =>
      handler(new Request(BASE + path, { headers: { accept: "text/html" } }), info);
    const plain = (path: string) => handler(new Request(BASE + path), info);
    const post = (body: object, headers: Record<string, string> = { origin: BASE }) =>
      handler(
        new Request(`${BASE}/api/setup`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        }),
        info,
      );
    return { store, did, get, plain, post };
  }

  it("leads every page to the assistant and serves its files", async () => {
    const { get, plain } = make();
    for (const path of ["/", "/workbench", "/signin"]) {
      const answer = (await get(path))!;
      expect(answer.status, path).toBe(303);
      expect(answer.headers.get("location"), path).toBe("/setup");
    }
    // The health check of the container asks for no page by name, and finds a CustosHome that is well.
    const check = (await plain("/signin"))!;
    expect([check.status, check.headers.get("location")]).toEqual([303, "/setup"]);
    expect((await plain("/api/me"))!.status).toBe(503);
    const page = (await get("/setup"))!;
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>CustosHome");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect((await get("/workbench/assets/app.js"))!.headers.get("content-type")).toContain(
      "javascript",
    );
    expect((await get("/workbench/assets/../index.html"))!.status).toBe(303);
    expect((await get("/workbench/assets/none.js"))!.status).toBe(404);
  });

  it("makes the admin, signs them in and starts at the address they confirmed", async () => {
    const { store, did, post } = make();
    const answer = (await post(SAM))!;
    expect(answer.status).toBe(201);
    expect(answer.headers.get("set-cookie")).toBeTruthy();
    expect(did).toEqual([
      "save https://custoshome.example.org",
      "start https://custoshome.example.org",
    ]);
    expect(await store.accounts.list()).toMatchObject([
      { email: "sam@example.org", role: "admin", locale: "de" },
    ]);
  });

  it("lets only the first one in, also when two send at the same time", async () => {
    const { store, did, post } = make();
    const other = { ...SAM, email: "kim@example.org", publicUrl: "https://other.example.org" };
    const answers = await Promise.all([post(SAM), post(other)]);
    expect(answers.map((a) => a!.status)).toEqual([201, 409]);
    expect((await store.accounts.list()).map((a) => a.email)).toEqual(["sam@example.org"]);
    expect(did.join()).not.toContain("other.example.org");
  });

  it("makes nothing when an answer does not fit or comes from another site", async () => {
    const { store, did, post } = make();
    const wrong = async (body: object, headers?: Record<string, string>) => {
      const answer = (await post(body, headers))!;
      return [answer.status, ((await answer.json()) as { error: string }).error];
    };
    expect(await wrong({ ...SAM, publicUrl: `${BASE}/mcp` })).toEqual([422, "address"]);
    expect(await wrong({ ...SAM, publicUrl: undefined })).toEqual([422, "address"]);
    expect(await wrong({ ...SAM, password: "short" })).toEqual([422, "too-short"]);
    expect(await wrong(SAM, { origin: "https://elsewhere.example.org" })).toEqual([403, "foreign"]);
    expect(await store.accounts.list()).toEqual([]);
    expect(did.filter((d) => d.startsWith("start"))).toEqual([]);
  });

  it("does not ask for an address that is set already", async () => {
    const { did, get, post } = make("https://custoshome.example.org");
    expect(await (await get("/api/setup"))!.json()).toMatchObject({
      open: true,
      askAddress: false,
    });
    expect((await post({ ...SAM, publicUrl: "https://other.example.org" }))!.status).toBe(201);
    expect(did).toEqual(["start https://custoshome.example.org"]);
  });

  it("keeps only the origin of an http(s) address", () => {
    expect(publicOrigin("https://custoshome.example.org")).toBe("https://custoshome.example.org");
    expect(publicOrigin("http://192.168.1.10:3000/")).toBe("http://192.168.1.10:3000");
    expect(publicOrigin("javascript:alert(1)")).toBeNull();
    expect(publicOrigin("https://user:pw@custoshome.example.org")).toBeNull();
  });
});
