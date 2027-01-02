import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryStore, nodeListener, setPasswordTestParameters } from "@basis-app/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Gateway, VERSION, createGateway } from "./app.ts";

/** The Workbench: packages and the rights matrix, for signed-in admins only. Made-up data only. */
describe("the Workbench of CustosHome", () => {
  let server: Server;
  let base: string;
  let gateway: Gateway;
  let site: string;
  let zones: string[];

  beforeAll(() => setPasswordTestParameters({ m: 64, t: 1, p: 1 }));
  afterAll(() => setPasswordTestParameters(null));

  beforeEach(async () => {
    site = mkdtempSync(join(tmpdir(), "custoshome-site-"));
    mkdirSync(join(site, "assets"));
    writeFileSync(join(site, "index.html"), "<!doctype html><head><title>Workbench</title>");
    writeFileSync(join(site, "assets", "app.js"), "console.log('made up');");
    server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    zones = [];
    gateway = createGateway({
      store: memoryStore(),
      key: randomBytes(32),
      issuer: base,
      site,
      onTimeZone: (zone) => zones.push(zone),
    });
    server.on("request", nodeListener(gateway.handler));
    const system = { account: null, via: "system", viaId: null } as const;
    for (const [email, role] of [
      ["sam@example.org", "admin"],
      ["kim@example.org", "person"],
    ] as const) {
      const account = await gateway.accounts.create(system, { email, name: "Demo", role });
      await gateway.password.setPassword(system, account.id, `demo-password-${role}`);
    }
  });
  afterEach(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(site, { recursive: true, force: true });
  });

  async function signIn(email: string, password: string): Promise<string> {
    const res = await fetch(`${base}/signin`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: base },
      body: new URLSearchParams({ email, password, next: "/" }).toString(),
    });
    return res.headers.get("set-cookie")!.split(";")[0]!;
  }

  it("sends people without a session to the sign-in, and refuses the JSON routes", async () => {
    const page = await fetch(`${base}/workbench/packages`, { redirect: "manual" });
    expect(page.status).toBe(303);
    expect(page.headers.get("location")).toBe(
      `/signin?next=${encodeURIComponent("/workbench/packages")}`,
    );
    expect((await fetch(`${base}/api/workbench/frame`)).status).toBe(401);
    expect((await fetch(`${base}/api/workbench/packages`)).status).toBe(401);
    expect((await fetch(`${base}/api/rights`)).status).toBe(401);
  });

  it("opens its pages only in a window of their own", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    for (const path of ["/workbench", "/approvals", "/approvals/a", "/account", "/signin"]) {
      const page = await fetch(`${base}${path}`, { headers: { cookie } });
      expect(page.headers.get("content-type"), path).toContain("text/html");
      expect(page.headers.get("content-security-policy"), path).toContain("frame-ancestors 'none'");
      expect(page.headers.get("x-frame-options"), path).toBe("DENY");
    }
  });

  it("brings who manages nothing to their own area, and old links to the approvals along", async () => {
    const [admin, person] = [
      await signIn("sam@example.org", "demo-password-admin"),
      await signIn("kim@example.org", "demo-password-person"),
    ];
    const to = async (path: string, cookie: string) => {
      const page = await fetch(`${base}${path}`, { headers: { cookie }, redirect: "manual" });
      return page.status === 200 ? "stays" : page.headers.get("location");
    };
    for (const path of ["/workbench", "/workbench/packages/demo"]) {
      expect(await to(path, person), path).toBe("/approvals");
      expect(await to(path, admin), path).toBe("stays");
    }
    for (const path of ["/approvals", "/my-calls", "/my-calls/7", "/account"])
      expect(await to(path, person), path).toBe("stays");
    expect(await to("/workbench/approvals", admin)).toBe("/approvals");
    expect(await to("/workbench/approvals/a1", admin)).toBe("/approvals/a1");
    const manages = async (cookie: string) =>
      (
        (await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()) as object as {
          manages: boolean;
        }
      ).manages;
    expect([await manages(admin), await manages(person)]).toEqual([true, false]);
  });

  it("offers passkeys at the sign-in and in My account, and leaves the server its own pages", async () => {
    expect(await (await fetch(`${base}/signin`)).text()).toContain("/signin/passkey");
    expect((await fetch(`${base}/signin/passkey`)).status).toBe(200);
    expect((await fetch(`${base}/api/passkeys`)).status).toBe(401);
    const kim = await signIn("kim@example.org", "demo-password-person");
    const own = await fetch(`${base}/api/passkeys`, { headers: { cookie: kim } });
    expect(await own.json()).toMatchObject({ passkeys: [] });
    // Whom a passkey is required of is not for everyone to see or change.
    const requirement = `${base}/api/passkeys/requirement`;
    expect((await fetch(requirement, { headers: { cookie: kim } })).status).toBe(403);
    const sam = await signIn("sam@example.org", "demo-password-admin");
    expect((await fetch(requirement, { headers: { cookie: sam } })).status).toBe(200);
    const titleOf = async (path: string) =>
      /<title>([^<]*)/u.exec(
        await (await fetch(`${base}${path}`, { headers: { cookie: kim } })).text(),
      )?.[1];
    expect(await titleOf("/account/security/passkeys")).toBe("Workbench");
    expect(await titleOf("/account/second-factor")).not.toBe("Workbench");
  });

  it("tells in the log what happened, to those who look after it", async () => {
    const paths = ["/api/workbench/log", "/api/workbench/log/settings"];
    const kim = { cookie: await signIn("kim@example.org", "demo-password-person") };
    const sam = { cookie: await signIn("sam@example.org", "demo-password-admin") };
    await fetch(`${base}/upload/3kQx9Zr_Lw72mTbVn0aYcD5e?name=plan-of-the-house.pdf`, {
      method: "POST",
      headers: kim,
    });
    for (const path of paths) {
      expect((await fetch(base + path)).status, path).toBe(401);
      // Whoever manages nothing has no Workbench.
      expect((await fetch(base + path, { headers: kim })).status, path).toBe(401);
      expect((await fetch(base + path, { headers: sam })).status, path).toBe(200);
    }
    const { entries } = (await (await fetch(base + paths[0]!, { headers: sam })).json()) as {
      entries: { module: string; text: string; account?: string }[];
    };
    const me = await fetch(`${base}/api/me`, { headers: kim });
    const { id } = (await me.json()) as { id: string };
    expect(entries).toContainEqual(
      expect.objectContaining({ module: "http", text: "POST /upload/…", account: id }),
    );
    expect(entries.some((e) => e.module === "accounts" && e.account === id)).toBe(true);
    // No passwords, no one-time addresses, nothing of what was asked for.
    const all = JSON.stringify(entries);
    for (const secret of ["demo-password", "3kQx9Zr", "plan-of-the-house"])
      expect(all).not.toContain(secret);
  });

  it("takes reports from everyone signed in and shows them to those who look after it", async () => {
    const kim = { cookie: await signIn("kim@example.org", "demo-password-person") };
    const sam = { cookie: await signIn("sam@example.org", "demo-password-admin") };
    const send = (headers: Record<string, string>) =>
      fetch(`${base}/api/reports`, {
        method: "POST",
        headers: { ...headers, origin: base, "content-type": "application/json" },
        body: JSON.stringify({ text: "The list stays empty." }),
      });
    expect((await send({})).status).toBe(401);
    expect((await send(kim)).status).toBeLessThan(300);
    const counts = (await (
      await fetch(`${base}/api/workbench/counts`, { headers: sam })
    ).json()) as object;
    expect(JSON.stringify(counts)).toContain("errors");
    for (const path of ["errors", "reports", "health"]) {
      const at = `${base}/api/workbench/${path}`;
      expect((await fetch(at)).status, path).toBe(401);
      expect((await fetch(at, { headers: kim })).status, path).toBe(401);
      expect((await fetch(at, { headers: sam })).status, path).toBe(200);
    }
    const list = await (await fetch(`${base}/api/workbench/reports`, { headers: sam })).text();
    expect(list).toContain("The list stays empty.");
  });

  it("keeps the sign-in protection with the provider to those who look after it", async () => {
    const paths = ["/api/account/sign-in-protection", "/api/oidc"];
    const kim = { cookie: await signIn("kim@example.org", "demo-password-person") };
    const sam = { cookie: await signIn("sam@example.org", "demo-password-admin") };
    for (const path of paths) {
      expect((await fetch(base + path)).status, path).toBe(401);
      expect((await fetch(base + path, { headers: kim })).status, path).toBe(403);
      expect((await fetch(base + path, { headers: sam })).status, path).toBe(200);
    }
    // Failed tries show there, and the lock can be lifted.
    for (let i = 0; i < 12; i++) await signIn("kim@example.org", "wrong").catch(() => null);
    const read = async () =>
      (
        (await (await fetch(base + paths[0]!, { headers: sam })).json()) as {
          blocks: { kind: string; email: string | null; address: string | null }[];
        }
      ).blocks;
    const [block] = await read();
    expect(block?.email).toBe("kim@example.org");
    const lifted = await fetch(`${base}${paths[0]!}/unlock`, {
      method: "POST",
      headers: { ...sam, origin: base, "content-type": "application/json" },
      body: JSON.stringify(block),
    });
    expect(lifted.status).toBe(200);
    expect(await read()).toEqual([]);
    // Off until it is set up: the sign-in page offers no provider.
    expect(await (await fetch(`${base}/signin`)).text()).not.toContain("/signin/provider");
  });

  it("shows everyone only their own calls, an admin too, in words and without the steps", async () => {
    const accounts = await gateway.accounts.list({ account: null, via: "system", viaId: null });
    const idOf = (email: string) => accounts.find((a) => a.email === email)!.id;
    for (const [email, target] of [
      ["sam@example.org", "custoshome.gateway.status"],
      ["kim@example.org", "shelf.things.get"],
    ] as const)
      await gateway.requests.record({
        kind: "read",
        line: {
          actor: idOf(email),
          via: "connection",
          viaId: "a1",
          action: "tool.call",
          target,
          result: "ok",
          details: { app: "Claude", api: "mcp", room: "Hall" },
        },
        steps: [{ kind: "run", ms: 3, ok: true }],
      });
    const mine = async (cookie: string, query = "") =>
      (
        (await (await fetch(`${base}/api/my/calls${query}`, { headers: { cookie } })).json()) as {
          calls: { tool: string; who: { name: string }; input: object; steps: unknown[] }[];
        }
      ).calls;
    const sam = await signIn("sam@example.org", "demo-password-admin");
    const kim = await signIn("kim@example.org", "demo-password-person");
    expect(await mine(sam)).toMatchObject([
      {
        tool: "custoshome.gateway.status",
        who: { name: "Claude" },
        input: {
          room: "Hall",
          "custoshome:words": { tool: { en: "Gateway status", de: "Zustand des Gateways" } },
        },
        steps: [],
      },
    ]);
    expect((await mine(kim)).map((c) => c.tool)).toEqual(["shelf.things.get"]);
    // The search finds what the list shows.
    expect(await mine(sam, "?search=zustand%20des")).toHaveLength(1);
    expect(await mine(kim, "?search=zustand%20des")).toHaveLength(0);
    expect((await fetch(`${base}/api/my/calls`)).status).toBe(401);
    expect(
      (await fetch(`${base}/api/my/calls/settings`, { headers: { cookie: sam } })).status,
    ).toBe(404);
  });

  it("finds a call by a word of its kept answer, beyond the newest ones, but never a masked value", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const account = (
      await gateway.accounts.list({ account: null, via: "system", viaId: null })
    ).find((a) => a.email === "sam@example.org")!;
    await gateway.requests.save(
      { account, via: "session", viaId: null, fresh: true },
      { answer: true },
    );
    const call = (answer: unknown) =>
      gateway.requests.record({
        kind: "read",
        line: {
          actor: account.id,
          via: "session",
          viaId: null,
          action: "tool.call",
          target: "shelf.things.get",
          result: "ok",
          details: {},
        },
        answer,
      });
    await call({
      fields: [{ key: "title", value: "Blue Teapot" }],
      login: { password: "made-up-word" },
    });
    for (let i = 0; i < 250; i++) await call({ title: "Cup" });
    const search = async (word: string) =>
      (await (
        await fetch(`${base}/api/workbench/calls?limit=200&search=${word}`, { headers: { cookie } })
      ).json()) as { calls: { raw: { answer: unknown } }[]; searched: { count: number } };
    const found = await search("teapot");
    expect(found.calls.map((c) => c.raw.answer)).toEqual([
      { fields: [{ key: "title", value: "Blue Teapot" }], login: { password: "•••" } },
    ]);
    expect(found.searched.count).toBe(251);
    expect((await search("made-up-word")).calls).toEqual([]);
  });

  it("shows the failed calls of the last day on the overview, with the way to them", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const account = (
      await gateway.accounts.list({ account: null, via: "system", viaId: null })
    ).find((a) => a.email === "sam@example.org")!;
    for (const result of ["ok", "failed", "failed"] as const)
      await gateway.requests.record({
        kind: "read",
        line: {
          actor: account.id,
          via: "session",
          viaId: null,
          action: "tool.call",
          target: "shelf.things.get",
          result,
          details: {},
        },
      });
    const overview = (await (
      await fetch(`${base}/api/workbench/overview`, { headers: { cookie } })
    ).json()) as { cards: { id: string }[]; notices: { key: string }[] };
    expect(overview.cards.find((c) => c.id === "calls.failed")).toMatchObject({
      value: 2,
      sub: { values: { count: 3 } },
      href: "/workbench/calls?result=failed",
    });
    expect(overview.notices.filter((n) => n.key.startsWith("overview.source-failed"))).toEqual([]);
  });

  it("passes on the time zone of the home, at the start and when it changes", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    expect(zones).toEqual(["Europe/Berlin"]);
    const { region } = (await (
      await fetch(`${base}/api/workbench/region`, { headers: { cookie } })
    ).json()) as { region: object };
    const saved = await fetch(`${base}/api/workbench/region`, {
      method: "PUT",
      headers: { cookie, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ ...region, timeZone: "Atlantic/Canary" }),
    });
    expect(saved.status).toBe(200);
    expect(zones.at(-1)).toBe("Atlantic/Canary");
  });

  it("leads the admin from the start to the Workbench and serves the page", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const home = await fetch(`${base}/`, { redirect: "manual", headers: { cookie } });
    expect(home.headers.get("location")).toBe("/workbench");
    const page = await fetch(`${base}/workbench/rights`, { headers: { cookie } });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>Workbench</title>");
    const asset = await fetch(`${base}/workbench/assets/app.js`);
    expect(asset.headers.get("content-type")).toContain("text/javascript");
    expect((await fetch(`${base}/workbench/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${base}/workbench/assets/..%2f..%2fetc%2fpasswd`)).status).toBe(404);
  });

  it("tells an open page which version runs, and an ended session only that it runs", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const page = await (await fetch(`${base}/workbench`, { headers: { cookie } })).text();
    expect(page).toContain(`<meta name="custoshome-version" content="${VERSION}">`);
    const status = await fetch(`${base}/api/status`, { headers: { cookie } });
    expect(status.headers.get("cache-control")).toBe("no-store");
    expect(await status.json()).toMatchObject({
      state: "running",
      version: VERSION,
      maintenance: "off",
    });
    const ended = await fetch(`${base}/api/status`);
    expect(ended.status).toBe(200);
    const said: unknown = await ended.json();
    expect(said).toMatchObject({ state: "running", maintenance: "off" });
    expect(said).not.toHaveProperty("version");
  });

  it("gives the admin packages and the rights matrix with the gateway's tool", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const frame = (await (
      await fetch(`${base}/api/workbench/frame`, { headers: { cookie } })
    ).json()) as {
      managed: unknown;
      counts: Record<string, unknown>;
    };
    expect(frame.managed).toBeNull();
    // Nothing installed, connected or found yet; the rights have no count.
    expect(frame.counts).toEqual({
      packages: 0,
      errors: 0,
      connections: 0,
      users: 2,
      "ai-assistants": 0,
      versions: null,
      overview: null,
    });
    const packages = await fetch(`${base}/api/workbench/packages`, { headers: { cookie } });
    expect(packages.status).toBe(200);
    expect((await packages.json()) as { installed: unknown[] }).toMatchObject({ installed: [] });
    const rights = (await (await fetch(`${base}/api/rights`, { headers: { cookie } })).json()) as {
      connectionDefault: string;
      rows: { name: string }[];
      columns: { kind: string }[];
      keys?: unknown[];
    };
    expect(rights.connectionDefault).toBe("read");
    // No role columns; API keys are apps of the table (basis-app #321).
    expect(rights.columns.map((c) => c.kind)).not.toContain("role");
    expect(rights.keys).toEqual([]);
    expect(rights.rows.map((r) => r.name)).toContain("custoshome.gateway.status");
  });

  it("shows the address for AI assistants and the approved ones (#74)", async () => {
    expect((await fetch(`${base}/api/assistants`)).status).toBe(401);
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const res = await fetch(`${base}/api/assistants`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mcp: string; assistants: unknown[] };
    expect(body.mcp).toMatch(/\/mcp$/u);
    expect(body.assistants).toEqual([]);
  });

  it("refuses the Workbench to people without admin rights", async () => {
    const cookie = await signIn("kim@example.org", "demo-password-person");
    expect((await fetch(`${base}/api/workbench/packages`, { headers: { cookie } })).status).toBe(
      401,
    );
    expect((await fetch(`${base}/api/rights`, { headers: { cookie } })).status).not.toBe(200);
  });

  it("serves my account to everyone signed in, the page and its JSON routes", async () => {
    expect((await fetch(`${base}/api/account`)).status).toBe(401);
    expect((await fetch(`${base}/account`, { redirect: "manual" })).status).toBe(303);
    const cookie = await signIn("kim@example.org", "demo-password-person");
    const page = await fetch(`${base}/account/security/password`, { headers: { cookie } });
    expect(await page.text()).toContain("<title>Workbench</title>");
    const me = await fetch(`${base}/api/account`, { headers: { cookie } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { account: { email: string } }).account.email).toBe(
      "kim@example.org",
    );
    const renamed = await fetch(`${base}/api/account`, {
      method: "PATCH",
      headers: { cookie, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ name: "Kim" }),
    });
    expect(renamed.status).toBe(200);
    // Setting up the second factor stays a page of the server.
    const setup = await fetch(`${base}/account/second-factor`, { headers: { cookie } });
    expect(await setup.text()).not.toContain("<title>Workbench</title>");
  });

  it("lists users and the system accounts of the packages for who manages users (#85)", async () => {
    await gateway.packages.serviceAccounts.createForPackage("de.custoshome.docker", [], {
      name: "Docker",
    });
    const admin = await signIn("sam@example.org", "demo-password-admin");
    const users = await fetch(`${base}/api/accounts`, { headers: { cookie: admin } });
    expect(users.status).toBe(200);
    const list = (
      (await users.json()) as { accounts: { id: string; email: string; absence?: unknown }[] }
    ).accounts;
    expect(list.map((u) => u.email).sort()).toEqual(["kim@example.org", "sam@example.org"]);
    // CustosHome has no tasks to hand on: no absence, so the page leaves the section out.
    expect(list.every((u) => u.absence === undefined)).toBe(true);
    const system = (await (
      await fetch(`${base}/api/service-accounts`, { headers: { cookie: admin } })
    ).json()) as { accounts: { name: string; owner: string }[] };
    expect(system.accounts.map((a) => [a.name, a.owner])).toEqual([["Docker", "package"]]);
    const me = (await (await fetch(`${base}/api/me`, { headers: { cookie: admin } })).json()) as {
      id: string;
    };
    expect(list.find((u) => u.email === "sam@example.org")!.id).toBe(me.id);

    // Kim's own account answers, everyone's does not.
    const kim = await signIn("kim@example.org", "demo-password-person");
    expect((await fetch(`${base}/api/account`, { headers: { cookie: kim } })).status).toBe(200);
    expect((await fetch(`${base}/api/accounts`, { headers: { cookie: kim } })).status).not.toBe(
      200,
    );
    expect(
      (await fetch(`${base}/api/service-accounts`, { headers: { cookie: kim } })).status,
    ).not.toBe(200);
  });

  it("keeps an admin of packages only out of the users area (#85)", async () => {
    const admin = await signIn("sam@example.org", "demo-password-admin");
    const list = (await (
      await fetch(`${base}/api/accounts`, { headers: { cookie: admin } })
    ).json()) as { accounts: { id: string; email: string }[] };
    const kim = list.accounts.find((u) => u.email === "kim@example.org")!;
    const changed = await fetch(`${base}/api/accounts/${kim.id}`, {
      method: "PATCH",
      headers: { cookie: admin, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ role: "admin", adminAreas: ["packages"] }),
    });
    expect(changed.status).toBe(200);
    const cookie = await signIn("kim@example.org", "demo-password-person");
    expect((await fetch(`${base}/api/workbench/packages`, { headers: { cookie } })).status).toBe(
      200,
    );
    expect((await fetch(`${base}/api/accounts`, { headers: { cookie } })).status).toBe(403);
    expect((await fetch(`${base}/api/service-accounts`, { headers: { cookie } })).status).toBe(403);
    expect((await fetch(`${base}/api/account`, { headers: { cookie } })).status).toBe(200);
    const requirement = `${base}/api/account/second-factor/requirement`;
    expect((await fetch(requirement, { headers: { cookie } })).status).toBe(403);
  });

  it("shows who manages users the sign-in protection", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const requirement = await fetch(`${base}/api/account/second-factor/requirement`, {
      headers: { cookie },
    });
    expect(await requirement.json()).toMatchObject({
      requirement: { admin: false, person: false },
    });
    const switched = await fetch(`${base}/api/account/second-factor/requirement`, {
      method: "PUT",
      headers: { cookie, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ admin: true }),
    });
    expect(switched.status).toBe(200);
  });

  it("asks a package for the entries of a setting, with what stands in the form", async () => {
    const entries = [{ value: "demo/house", name: "demo/house" }];
    const lookUp = vi
      .spyOn(gateway.packages.runner, "lookUp")
      .mockResolvedValue({ ok: true, entries });
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const res = await fetch(`${base}/api/workbench/packages/item/demo/settings/lookup/repos`, {
      method: "POST",
      headers: { cookie, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ values: { token: "made-up" } }),
    });
    expect(await res.json()).toMatchObject({ entries });
    expect(lookUp).toHaveBeenCalledWith("demo", "repos", { token: "made-up" }, undefined);
  });

  it("refuses changes sent from another site", async () => {
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const res = await fetch(`${base}/api/rights`, {
      method: "PUT",
      headers: { cookie, origin: "https://other.example.org", "content-type": "application/json" },
      body: JSON.stringify({
        changes: [{ column: "connection-default", row: "custoshome", level: "write" }],
      }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "other-site" });
  });

  it("shows the admin what was found, and keeps others out", async () => {
    expect((await fetch(`${base}/api/discovery`)).status).toBe(401);
    const kim = await signIn("kim@example.org", "demo-password-person");
    expect((await fetch(`${base}/api/discovery`, { headers: { cookie: kim } })).status).not.toBe(
      200,
    );
    const cookie = await signIn("sam@example.org", "demo-password-admin");
    const res = await fetch(`${base}/api/discovery`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const view = (await res.json()) as { finders: unknown[]; suggested: unknown[] };
    // No finder installed and no Docker socket in this test: nothing to suggest yet.
    expect(view.finders).toEqual([]);
    expect(view.suggested).toEqual([]);
    const hide = await fetch(`${base}/api/discovery/hidden`, {
      method: "POST",
      headers: { cookie, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ key: "npm|192.0.2.30:81", hidden: true }),
    });
    expect(hide.status).toBe(200);
    const wrong = await fetch(`${base}/api/discovery/hidden`, {
      method: "POST",
      headers: { cookie, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ key: 1 }),
    });
    expect(wrong.status).toBe(400);
  });
});

/** The version overview (#65): the running version, a newer one on its channel, libraries and packages. */
describe("versions in the Workbench", () => {
  let server: Server;
  let base: string;
  let folder: string;

  beforeAll(() => setPasswordTestParameters({ m: 64, t: 1, p: 1 }));
  afterAll(() => setPasswordTestParameters(null));

  beforeEach(async () => {
    // The list the image build leaves in /app/components.csv (made-up rows).
    folder = mkdtempSync(join(tmpdir(), "custoshome-components-"));
    writeFileSync(
      join(folder, "components.csv"),
      [
        "kind,name,version,licence,level,source",
        "app,CustosHome,1.0.0,Apache-2.0,0,https://github.com/motom001/custoshome",
        "npm,demo-router,2.0.1,MIT,1,",
        "apk,musl,1.2.5-r9,MIT,2,",
      ].join("\n"),
    );
    server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const gateway = createGateway({
      store: memoryStore(),
      key: randomBytes(32),
      issuer: base,
      latestVersion: async () => "9.9.9",
      componentsFile: join(folder, "components.csv"),
    });
    server.on("request", nodeListener(gateway.handler));
    const system = { account: null, via: "system", viaId: null } as const;
    const account = await gateway.accounts.create(system, {
      email: "sam@example.org",
      name: "Demo",
      role: "admin",
    });
    await gateway.password.setPassword(system, account.id, "demo-password-admin");
  });
  afterEach(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(folder, { recursive: true, force: true });
  });

  it("says that a newer version is out and lists what this one is made of", async () => {
    const signIn = await fetch(`${base}/signin`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: base },
      body: new URLSearchParams({
        email: "sam@example.org",
        password: "demo-password-admin",
        next: "/",
      }).toString(),
    });
    const cookie = signIn.headers.get("set-cookie")!.split(";")[0]!;
    const overview = await fetch(`${base}/api/workbench/overview`, { headers: { cookie } });
    expect(overview.status).toBe(200);
    expect(JSON.stringify(await overview.json())).toContain(
      "workbench.overview.card.version.newer",
    );
    const frame = await fetch(`${base}/api/workbench/frame`, { headers: { cookie } });
    expect(((await frame.json()) as { counts: unknown }).counts).toMatchObject({
      versions: { hint: true },
    });

    const versions = await fetch(`${base}/api/workbench/versions`, { headers: { cookie } });
    expect(versions.status).toBe(200);
    const answer = (await versions.json()) as {
      build: { name: string };
      libraries: Record<string, string | null>;
      packages: unknown[];
      components: { count: number; licences: { licence: string; count: number }[] } | null;
    };
    expect(answer.build.name).toBe("CustosHome");
    expect(Object.keys(answer.libraries)).toContain("@basis-app/workbench");
    expect(answer.libraries["@basis-app/workbench"]).toMatch(/^\d+\.\d+\.\d+/u);
    expect(answer.packages).toEqual([]);
    expect(answer.components?.count).toBe(3);
    expect(answer.components?.licences[0]).toEqual({ licence: "MIT", count: 2 });

    const csv = await fetch(`${base}/api/workbench/versions/components.csv`, {
      headers: { cookie },
    });
    expect(csv.status).toBe(200);
    expect(await csv.text()).toContain("npm,demo-router,2.0.1,MIT,1,");
  });
});
