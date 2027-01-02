import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { readFileSync, writeFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AuditLog,
  type Encryption,
  keyToText,
  loadServerKey,
  memoryStore,
  nodeListener,
  seal,
  setPasswordTestParameters,
  sqliteStore,
} from "@basis-app/server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Gateway, createGateway } from "./app.ts";
import {
  DATABASE_FILE,
  PACKAGE_SECRETS,
  createEncryption,
  loadKey,
  packageSecretsKind,
} from "./backup.ts";
import { backupFolder } from "./backup-folder.ts";
import { folderBlobs } from "./packages.ts";
import { type ReopenableStore, reopenableStore } from "./reopen.ts";

const EMAIL = "sam@example.org";
const PASSWORD = "demo-password-admin";
const system = { account: null, via: "system", viaId: null } as const;

/** One made-up CustosHome with a data folder of its own, reached over HTTP. */
async function installation() {
  const root = mkdtempSync(join(tmpdir(), "custoshome-backup-"));
  const dir = join(root, "data");
  const backups = join(root, "backups");
  mkdirSync(dir);
  const database: ReopenableStore = reopenableStore(() =>
    sqliteStore({ path: join(dir, DATABASE_FILE) }),
  );
  const server: Server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let restarts = 0;
  const gateway: Gateway = createGateway({
    store: database.store,
    data: {
      dir,
      backups,
      hold: database.hold,
      reopen: database.reopen,
      onRestored: () => void restarts++,
    },
    issuer: base,
    blobs: folderBlobs(join(dir, "packages")),
  });
  const keep = gateway.safekeeping!;
  await keep.load();
  server.on("request", nodeListener(gateway.handler));
  for (const [email, role] of [
    [EMAIL, "admin"],
    ["kim@example.org", "person"],
  ] as const) {
    const account = await gateway.accounts.create(system, { email, name: "Demo", role });
    await gateway.password.setPassword(system, account.id, `demo-password-${role}`);
  }
  const signIn = async (email = EMAIL, password = PASSWORD) => {
    const res = await fetch(`${base}/signin`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: base },
      body: new URLSearchParams({ email, password, next: "/" }).toString(),
    });
    return res.headers.get("set-cookie")!.split(";")[0]!;
  };
  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { cookie, origin: base, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  /** Waits for the running backup or restore, as the page does. */
  const settled = async (cookie: string, what: "run" | "restore") => {
    for (let i = 0; i < 200; i++) {
      const res = await call(cookie, "GET", `/api/backup/${what}`);
      // 503 for the moment in which the database is swapped; any other answer counts.
      const run =
        res.status === 503
          ? null
          : ((await res.json()) as { status: string; error?: unknown } | null);
      if (run && run.status !== "running") return run;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`${what} did not end`);
  };
  return {
    dir,
    database,
    backups,
    base,
    gateway,
    keep,
    store: database.store,
    signIn,
    call,
    settled,
    restarts: () => restarts,
    async close() {
      keep.stop();
      await new Promise<void>((done) => server.close(() => done()));
      await database.hold();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
type Installation = Awaited<ReturnType<typeof installation>>;

/** Puts a package setting with a sealed token into the store, as the package manager does. */
async function storeToken(i: Installation, encryption: Encryption, token: string) {
  await i.store.settings.set("packages.settings.demo", {
    values: { url: "http://192.0.2.1", token: encryption.seal(PACKAGE_SECRETS, token) },
    saved: "2026-01-01T00:00:00.000Z",
    by: "demo",
  });
}

describe("backup and restore (#142)", () => {
  const open: Installation[] = [];
  const start = async () => {
    const i = await installation();
    open.push(i);
    return i;
  };
  beforeAll(() => setPasswordTestParameters({ m: 64, t: 1, p: 1 }));
  afterAll(() => setPasswordTestParameters(null));
  afterEach(async () => {
    for (const i of open.splice(0)) await i.close();
  });

  it("is for admins only", async () => {
    const i = await start();
    expect((await fetch(`${i.base}/api/backup`)).status).toBe(401);
    expect((await fetch(`${i.base}/api/encryption/sheet`)).status).toBe(401);
    const kim = await i.signIn("kim@example.org", "demo-password-person");
    // The guard of the Workbench: who manages no area gets the same answer as someone signed out.
    expect((await i.call(kim, "GET", "/api/backup")).status).toBe(401);
    expect((await i.call(kim, "GET", "/api/encryption/sheet")).status).toBe(401);
    expect((await i.call(kim, "POST", "/api/backup/now", {})).status).toBe(401);
  });

  it("switches the nightly backup on with the first emergency sheet, and makes a backup at once", async () => {
    const i = await start();
    const sam = await i.signIn();
    const before = (await (await i.call(sam, "GET", "/api/backup")).json()) as {
      plan: { active: boolean };
    };
    expect(before.plan.active).toBe(false);

    const sheet = await i.call(sam, "GET", "/api/encryption/sheet");
    expect(sheet.headers.get("content-type")).toBe("application/pdf");
    await i.settled(sam, "run");
    const after = (await (await i.call(sam, "GET", "/api/backup")).json()) as {
      plan: { active: boolean };
      list: { name: string }[];
    };
    expect(after.plan.active).toBe(true);
    expect(after.list).toHaveLength(1);
    // The archive is sealed, and the key is not beside it.
    const files = readdirSync(i.backups).filter((f) => f.endsWith(".backup"));
    const archive = readFileSync(join(i.backups, files[0]!));
    expect(archive.includes(EMAIL)).toBe(false);
    expect(existsSync(join(i.backups, "server.key"))).toBe(false);
  });

  it("brings accounts, settings and packages back, and lets nobody change anything until the new start", async () => {
    const i = await start();
    const sam = await i.signIn();
    writeFileSync(join(i.dir, "packages", "demo"), "module of then");
    await storeToken(i, i.keep.encryption, "made-up-token");
    expect((await i.call(sam, "POST", "/api/backup/now", { reason: "before" })).status).toBe(202);
    expect(await i.settled(sam, "run")).toMatchObject({ status: "done" });
    const { name } = (await i.keep.backups.list())[0]!;

    // What goes wrong afterwards: a package breaks, an account is removed, the token is gone.
    writeFileSync(join(i.dir, "packages", "demo"), "broken");
    writeFileSync(join(i.dir, "packages", "later"), "came later");
    await i.store.settings.set("packages.settings.demo", null);
    const kim = (await i.store.accounts.findByEmail("kim@example.org"))!;
    await i.gateway.accounts.update(system, kim.id, { name: "Renamed" });

    const unconfirmed = await i.call(sam, "POST", `/api/backup/${name}/restore`, {});
    expect(unconfirmed.status).toBeGreaterThanOrEqual(400);
    const res = await i.call(sam, "POST", `/api/backup/${name}/restore`, { confirmed: true });
    expect(res.status).toBe(202);
    expect(await i.settled(sam, "restore")).toMatchObject({ status: "done" });

    expect((await i.store.accounts.findByEmail("kim@example.org"))!.name).toBe("Demo");
    expect(readFileSync(join(i.dir, "packages", "demo"), "utf8")).toBe("module of then");
    expect(existsSync(join(i.dir, "packages", "later"))).toBe(false);
    const stored = await i.store.settings.get<{ values: { token: string } }>(
      "packages.settings.demo",
    );
    expect(i.keep.encryption.openText(PACKAGE_SECRETS, stored!.values.token)).toBe("made-up-token");
    // The state before the restore is a backup of its own.
    expect(await i.keep.backups.list()).toHaveLength(2);

    expect(i.restarts()).toBe(1);
    for (const path of ["/mcp", "/rest/v1/tools", "/api/discovery/hidden", "/api/backup/now"])
      expect((await i.call(sam, "POST", path, {})).status, path).toBe(503);
    expect((await i.call(sam, "GET", "/rest/v1/tools")).status).toBe(503);
    expect((await i.call(sam, "GET", "/api/backup")).status).toBe(200);
  });

  it("answers 503, not an error, while the database is swapped", async () => {
    const i = await start();
    const sam = await i.signIn();
    await i.database.hold();
    const during = await i.call(sam, "GET", "/api/backup/restore");
    expect(during.status).toBe(503);
    expect(during.headers.get("retry-after")).toBeTruthy();
    i.database.reopen();
    expect((await i.call(sam, "GET", "/api/backup/restore")).status).toBe(200);
  });

  it("restores on a new machine with the key of the emergency sheet", async () => {
    const old = await start();
    await storeToken(old, old.keep.encryption, "made-up-token");
    const m = await (await old.keep.backups.create("manual", null)).finished;
    const name = m!.file.replace(/\.backup$/u, "");
    const key = keyToText(Buffer.from(old.keep.encryption.key));

    const fresh = await start();
    mkdirSync(fresh.backups, { recursive: true });
    copyFileSync(join(old.backups, m!.file), join(fresh.backups, m!.file));
    const sam = await fresh.signIn();
    const without = await fresh.call(sam, "POST", `/api/backup/${name}/restore`, {
      confirmed: true,
    });
    expect(without.status).toBeGreaterThanOrEqual(400);
    const res = await fresh.call(sam, "POST", `/api/backup/${name}/restore`, {
      confirmed: true,
      key,
    });
    expect(res.status).toBe(202);
    await new Promise((r) => setTimeout(r, 50));
    for (let n = 0; n < 200 && fresh.keep.backups.restorer.busy(); n++)
      await new Promise((r) => setTimeout(r, 25));
    expect(fresh.keep.backups.restorer.currentRun()).toMatchObject({ status: "done" });
    // No sheet was downloaded there yet: the key of the sheet becomes the key of the new machine.
    expect(fresh.keep.encryption.fingerprint).toBe(old.keep.encryption.fingerprint);
    const stored = await fresh.store.settings.get<{ values: { token: string } }>(
      "packages.settings.demo",
    );
    expect(fresh.keep.encryption.openText(PACKAGE_SECRETS, stored!.values.token)).toBe(
      "made-up-token",
    );
  });

  it("sets a new password with the emergency code from the home network only", async () => {
    const i = await start();
    expect((await fetch(`${i.base}/emergency`)).status).toBe(200);
    const behind = await fetch(`${i.base}/emergency`, {
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(behind.status).toBe(403);
  });

  it("finds the secrets of every connection and seals them anew", async () => {
    const i = await start();
    const { encryption } = i.keep;
    const before = encryption.fingerprint;
    await i.store.settings.set("packages.instances.demo", [
      { id: "default", name: "First", created: "", by: "" },
      { id: "cellar", name: "Cellar", created: "", by: "" },
    ]);
    await storeToken(i, encryption, "first");
    await i.store.settings.set("packages.settings.demo/cellar", {
      values: { url: "http://192.0.2.2", token: encryption.seal(PACKAGE_SECRETS, "second") },
    });
    const kind = packageSecretsKind(i.store, {
      installed: async () => [{ id: "demo", name: "Demo" }] as never,
    });
    const found = await kind.list();
    expect(found.map((s) => s.title)).toEqual(["Demo", "Demo · Cellar"]);
    await kind.replace(
      found.map((s) => ({
        ...s,
        before: s.value!,
        value: encryption.seal(PACKAGE_SECRETS, "new"),
      })),
    );
    const cellar = await i.store.settings.get<{ values: Record<string, string> }>(
      "packages.settings.demo/cellar",
    );
    expect(encryption.openText(PACKAGE_SECRETS, cellar!.values.token!)).toBe("new");
    expect(cellar!.values.url).toBe("http://192.0.2.2");
    expect(encryption.fingerprint).toBe(before);
  });

  it("keeps the key and secrets of an installation from before, and makes a new key for a lost one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "custoshome-key-"));
    try {
      const file = join(dir, "server.key");
      const sealed = seal(loadServerKey(file), PACKAGE_SECRETS, Buffer.from("made-up-token"));
      const store = memoryStore();
      const encryption = () =>
        createEncryption({
          store,
          log: new AuditLog(store, Date.now),
          clock: Date.now,
          dir,
          issuer: "https://custoshome.example.org",
        });
      const warned: string[] = [];
      const first = encryption();
      await loadKey(first, (m) => warned.push(m));
      expect(first.openText(PACKAGE_SECRETS, sealed)).toBe("made-up-token");
      expect(warned).toEqual([]);

      rmSync(file);
      const lost = encryption();
      await loadKey(lost, (m) => warned.push(m));
      expect(lost.ready).toBe(true);
      expect(lost.readable(PACKAGE_SECRETS, sealed)).toBe(false);
      expect(warned[0]).toContain("must be entered again");

      writeFileSync(file, "no key");
      await expect(loadKey(encryption())).rejects.toThrow(/holds no valid key/u);
      expect(readFileSync(file, "utf8")).toBe("no key");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses the folder mounted for backups only in the container", () => {
    const mount = mkdtempSync(join(tmpdir(), "custoshome-mount-"));
    try {
      expect(backupFolder("/data", undefined, mount)).toBe(mount);
      expect(backupFolder("/data", undefined, join(mount, "missing"))).toBe("/data/backups");
      expect(backupFolder("/home/dev/data", undefined, mount)).toBe("/home/dev/data/backups");
      expect(backupFolder("/data", "/mnt/nas", mount)).toBe("/mnt/nas");
    } finally {
      rmSync(mount, { recursive: true, force: true });
    }
  });
});
