import { copyFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  DEFAULT_INSTANCE,
  type PackageInstance,
  type PackageManager,
  instancesKey,
  settingsKey,
} from "@basis-app/packages";
import {
  type Actor,
  type AuditLog,
  BackupError,
  type BackupSource,
  Backups,
  EmergencyAccess,
  Encryption,
  type Handler,
  Offsite,
  type PasswordSignIn,
  type ProxyTrust,
  type SecondFactor,
  type SecretKind,
  type Store,
  type StoredSecret,
  emergencyAccounts,
  folderSource,
  isSealed,
  pushKeyKind,
  secondFactorKind,
  settingsFieldKind,
  sqliteSource,
  sqliteStore,
} from "@basis-app/server";
import { DatabaseClosed } from "./reopen.ts";
import { NAME, VERSION } from "./version.ts";

/**
 * Backup, restore and the key of CustosHome (#142), from the parts of `@basis-app/server`.
 *
 * - A backup holds the database (accounts, connections, sign-in data, rights, settings, log) and the folder of the
 *   installed packages, encrypted. The key (`server.key`) is never in it: it stands on the emergency sheet.
 * - The nightly backup switches itself on when the emergency sheet was downloaded for the first time, since a backup
 *   without the key helps nobody.
 * - A restore closes the database, swaps it and opens it again. While it runs, and until CustosHome has started again
 *   with the restored data, `gate` lets nobody change anything: a change would be lost or would hit the wrong data.
 */
export interface DataFolders {
  /** The data folder with `custoshome.db`, `server.key` and `packages/`. */
  dir: string;
  /** Where the backups go (`backupFolder`). */
  backups: string;
  /** Closes and opens the database around the swap (`reopenableStore`). */
  hold(): Promise<void>;
  reopen(): void;
  /** A restore is in place: start CustosHome again, so nothing of the old data stays in memory. */
  onRestored(): void;
  /** Whom the server believes about forwarded addresses: the emergency code works from the home network only. */
  trust?: ProxyTrust;
}

export const DATABASE_FILE = "custoshome.db";
export const KEY_FILE = "server.key";
export const PACKAGES_FOLDER = "packages";
/** What package settings are sealed for; the same as before #142, so stored secrets stay readable. */
export const PACKAGE_SECRETS = "package-setting";
const OFFSITE_SECRET = "backup.offsite";
/** The secret of the sign-in provider (OpenID Connect). */
export const PROVIDER_SECRET = "oidc";

/** For a part that asks for the value again when the key no longer opens it, instead of failing. */
export const openedOrNull = (secrets: ReturnType<Encryption["secrets"]>) => ({
  seal: secrets.seal,
  unseal: (sealed: string) => {
    try {
      return secrets.unseal(sealed);
    } catch {
      return null;
    }
  },
});

/** The log lines of the backup and encryption parts, as lines of the call log. */
export function eventLog(log: AuditLog) {
  return {
    record: async (e: {
      action: string;
      actor?: string | null;
      details?: Record<string, unknown>;
    }) => {
      await log.record({
        actor: e.actor ?? null,
        via: e.actor ? "session" : "system",
        viaId: null,
        action: e.action,
        target: null,
        result: "ok",
        details: e.details ?? {},
      });
    },
  };
}

/** The key of CustosHome and everything sealed with it. Call `loadKey` before anything is sealed or opened. */
export function createEncryption(options: {
  store: Store;
  log: AuditLog;
  clock: () => number;
  dir: string;
  issuer: string;
}): Encryption {
  return new Encryption({
    folder: options.dir,
    file: join(options.dir, KEY_FILE),
    settings: options.store.settings,
    clock: options.clock,
    log: eventLog(options.log),
    app: NAME,
    version: VERSION,
    checkWord: NAME,
    publicUrl: () => options.issuer,
  });
}

/**
 * Reads the key. A lost key file is replaced by a new key, as before #142: CustosHome starts, and the area Encryption
 * lists what has to be entered again. A file that holds no key stops the start, so that nothing overwrites it.
 */
export async function loadKey(
  encryption: Encryption,
  warn: (message: string) => void = console.warn,
): Promise<void> {
  const state = await encryption.load();
  if (state === "ready") return;
  if (state === "wrong" && encryption.fingerprint === null)
    throw new Error(
      `The key file ${encryption.file} holds no valid key. Put the right file there, or remove it to start with a new key.`,
    );
  if (state === "wrong") {
    warn(
      `The key in ${encryption.file} is not the one the stored secrets are sealed with. Put the right file there, or remove it to start with a new key.`,
    );
    return;
  }
  await encryption.create(null);
  if (state === "lost")
    warn(
      `The key file ${encryption.file} was missing: CustosHome made a new key. Sealed values (tokens and passwords of packages, second factors) must be entered again; Workbench → Encryption lists them.`,
    );
}

/** Tokens and passwords in the settings of packages, of every connection. */
export function packageSecretsKind(
  store: Store,
  manager: Pick<PackageManager, "installed">,
): SecretKind {
  type Stored = { values: Record<string, unknown> };
  const places = async (): Promise<{ key: string; title: string }[]> => {
    const out: { key: string; title: string }[] = [];
    for (const p of await manager.installed()) {
      const instances = (await store.settings.get<PackageInstance[]>(instancesKey(p.id))) ?? [];
      out.push({ key: settingsKey(p.id), title: p.name });
      for (const i of instances)
        if (i.id !== DEFAULT_INSTANCE)
          out.push({ key: settingsKey(p.id, i.id), title: `${p.name} · ${i.name}` });
    }
    return out;
  };
  return {
    id: "package.settings",
    label: { en: "Secrets of packages", de: "Geheimnisse der Pakete" },
    where: { en: "Workbench → Connections", de: "Werkbank → Verbindungen" },
    purpose: PACKAGE_SECRETS,
    async list() {
      const out: StoredSecret[] = [];
      for (const { key, title } of await places()) {
        const stored = await store.settings.get<Stored>(key);
        for (const [field, value] of Object.entries(stored?.values ?? {}))
          if (isSealed(value)) out.push({ ref: `${key}#${field}`, value, title });
      }
      return out;
    },
    async replace(values) {
      for (const v of values) {
        const at = v.ref.lastIndexOf("#");
        const key = v.ref.slice(0, at);
        const field = v.ref.slice(at + 1);
        const stored = await store.settings.get<Stored>(key);
        if (!stored || stored.values[field] !== v.before) continue;
        await store.settings.set(key, {
          ...stored,
          values: { ...stored.values, [field]: v.value },
        });
      }
    },
  };
}

/**
 * The database as a source. Besides the checks of `sqliteSource`, a restored copy must open with this version of
 * CustosHome before it replaces anything: a backup of a newer version is refused, one of an older version is migrated.
 */
function databaseSource(data: DataFolders): BackupSource {
  const base = sqliteSource({
    path: join(data.dir, DATABASE_FILE),
    countTables: ["accounts", "oauth_grants", "api_keys"],
    close: () => data.hold(),
    reopen: async () => data.reopen(),
  });
  return {
    ...base,
    async verify(staged) {
      const note = await base.verify?.(staged);
      const [file] = await readdir(staged.dir);
      const copy = join(staged.dir, "opens.sqlite");
      try {
        await copyFile(join(staged.dir, file!), copy);
        await sqliteStore({ path: copy }).close();
      } catch (e) {
        throw new BackupError(422, "restore.databaseDamaged", {
          source: base.name,
          result: (e as Error).message,
        });
      } finally {
        for (const end of ["", "-wal", "-shm"]) await rm(`${copy}${end}`, { force: true });
      }
      return note;
    },
  };
}

export interface Safekeeping {
  encryption: Encryption;
  backups: Backups;
  offsite: Offsite;
  emergency: EmergencyAccess;
  /** Reads the key; then the schedule may start. */
  load(): Promise<void>;
  start(): void;
  stop(): void;
  /** First in the gateway's chain: 503 for what must wait while a restore runs. */
  gate: Handler;
  /** Around the whole chain: a request that hits the moment of the swap gets the same 503, not an error. */
  whileSwapping(handler: Handler): Handler;
  /** After the emergency sheet was downloaded: switches the nightly backup on, the first time. */
  sheetDownloaded(actor: Actor): Promise<void>;
}

export function createSafekeeping(options: {
  store: Store;
  log: AuditLog;
  clock: () => number;
  data: DataFolders;
  encryption: Encryption;
  passwords: PasswordSignIn;
  secondFactor: SecondFactor;
  manager: Pick<PackageManager, "installed">;
  /** For tests: the fetch towards the WebDAV target. */
  fetch?: typeof fetch;
}): Safekeeping {
  const { store, clock, data, encryption } = options;
  const { settings } = store;
  const log = eventLog(options.log);
  encryption.register(secondFactorKind(store));
  encryption.register(packageSecretsKind(store, options.manager));
  encryption.register(pushKeyKind(settings));
  encryption.register(
    settingsFieldKind({
      id: "backup.offsite",
      label: { en: "Password of the off-site backup", de: "Passwort der Sicherung außer Haus" },
      where: { en: "Workbench → Backup", de: "Werkbank → Sicherung" },
      purpose: OFFSITE_SECRET,
      settings,
      key: "backup.offsite.target",
      field: "password",
    }),
  );

  encryption.register(
    settingsFieldKind({
      id: "oidc",
      label: { en: "Secret of the sign-in provider", de: "Geheimnis des Anmeldeanbieters" },
      where: { en: "Workbench → Sign-in protection", de: "Werkbank → Anmeldeschutz" },
      purpose: PROVIDER_SECRET,
      settings,
      key: "oidc",
      field: "clientSecret",
    }),
  );

  /** open: everything answers; restoring: only the backup page; restarting: only reading, until the new start. */
  let state: "open" | "restoring" | "restarting" = "open";

  const offsite = new Offsite({
    folder: data.backups,
    settings,
    secrets: encryption.secrets(OFFSITE_SECRET),
    log,
    clock,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  const backups = new Backups({
    folder: data.backups,
    sources: [
      databaseSource(data),
      folderSource({ name: "packages", path: join(data.dir, PACKAGES_FOLDER) }),
    ],
    settings,
    backupKey: () => encryption.backupKey(),
    emergencySheetDownloaded: () => encryption.emergencySheetDownloaded(),
    keys: encryption,
    versions: async () => ({ [NAME]: VERSION }),
    log,
    clock,
    offsite,
    maintenanceActive: () => state !== "open",
    async setMaintenance(on) {
      state = on ? "restoring" : "open";
    },
    afterRestore() {
      state = "restarting";
      data.onRestored();
    },
  });
  const emergency = new EmergencyAccess({
    encryption,
    settings,
    accounts: emergencyAccounts({
      store,
      passwords: options.passwords,
      secondFactor: options.secondFactor,
    }),
    short: store.short,
    clock,
    log,
    ...(data.trust === undefined ? {} : { trust: data.trust }),
  });

  const restoring = () =>
    Response.json(
      {
        error: "restoring",
        message: `${NAME} is restoring a backup. Please try again in a moment.`,
      },
      { status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } },
    );

  return {
    encryption,
    backups,
    offsite,
    emergency,
    load: () => loadKey(encryption),
    start() {
      backups.start();
      offsite.start();
    },
    stop() {
      backups.stop();
      offsite.stop();
    },
    async gate(request) {
      if (state === "open") return null;
      const path = new URL(request.url).pathname;
      const inside = (base: string) => path === base || path.startsWith(`${base}/`);
      if (state === "restoring" && inside("/api/backup")) return null;
      if (["GET", "HEAD"].includes(request.method) && !inside("/mcp") && !inside("/rest"))
        return null;
      return restoring();
    },
    whileSwapping: (handler) => async (request, info) => {
      try {
        return await handler(request, info);
      } catch (e) {
        if (e instanceof DatabaseClosed) return restoring();
        throw e;
      }
    },
    async sheetDownloaded(actor) {
      const { account } = actor;
      if (account)
        await backups.enableForNewInstallation({
          id: account.id,
          email: account.email,
          role: account.role,
        });
    },
  };
}
