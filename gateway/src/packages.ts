import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Blobs,
  Catalogues,
  DEFAULT_INSTANCE,
  type Logger,
  PackageManager,
  PackageRunner,
  type PackageToolHandle,
  type Store as PackageStore,
  TEXTS_DE,
  TEXTS_EN,
  toolSync,
} from "@basis-app/packages";
import {
  type Actor,
  type AuditLog,
  type McpTool,
  type McpTools,
  type Rights,
  type ServerKey,
  ServiceAccounts,
  type Store,
  seal,
  unseal,
} from "@basis-app/server";
import { ConnectionCalls } from "./connection-calls.ts";
import { Discovery, finderTools } from "./discovery.ts";
import { FileStorages } from "./file-storage.ts";
import { HOME_KIND, Home } from "./home.ts";
import { SERVICE_KIND, Services } from "./service.ts";
import type { TextEdits } from "./text-edits.ts";
import type { Uploads } from "./uploads.ts";
import { Upstreams } from "./upstream.ts";
import { NETWORK_RIGHT_TEXTS, NETWORK_RIGHTS, networkApi } from "./network/api.ts";
import { listOf, ownRanges } from "./network/fence.ts";
import { NAME, VERSION } from "./version.ts";

/** The signed catalogue of custoshome-registry. Its key comes into the app once the registry signs (ADR 0001). */
export const CATALOGUE_URL = "https://motom001.github.io/custoshome-registry/catalogue.json";

/** Public key of the official catalogue (key id aea643bd7552f00b); the private key lives only in the registry's CI secret. */
export const CATALOGUE_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAp37y5vCw8W/SbBlYAbyucQYBdYQFD1kr2vdRc4BDtTQ=
-----END PUBLIC KEY-----
`;

/**
 * The package manager's small settings in the server's store (`null` there is "not set" here). The manager
 * removes a setting with `undefined`, which the SQLite store cannot save (#51, basis-app #247): it becomes `null`.
 */
export function packageStore(store: Store): PackageStore {
  return {
    get: async <T>(key: string) => (await store.settings.get<T>(key)) ?? undefined,
    set: async (key, value) => store.settings.set(key, value ?? null),
  };
}

/** Archives and modules as files in a folder of DATA_DIR; keys become file names. */
export function folderBlobs(dir: string): Blobs {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (key: string) => join(dir, encodeURIComponent(key));
  return {
    async get(key) {
      try {
        return new Uint8Array(readFileSync(file(key)));
      } catch {
        return undefined;
      }
    },
    async set(key, value) {
      writeFileSync(file(key), value, { mode: 0o600 });
    },
    async delete(key) {
      rmSync(file(key), { force: true });
    },
  };
}

/** A package's tool as an MCP tool; optional parts that are not set stay away. */
export function mcpTool(tool: PackageToolHandle, packageName?: string): McpTool {
  // The title starts with the package, so Claude's question to allow a tool says which system it is (#78).
  const named = (title: string) => (packageName ? `${packageName}: ${title}` : title);
  return {
    name: tool.name,
    title: { en: named(tool.title.en), de: named(tool.title.de) },
    description: tool.description,
    // For people who try a tool out in the Workbench; assistants read the English one.
    ...(tool.descriptionDe ? { descriptionDe: tool.descriptionDe } : {}),
    kind: tool.kind,
    // The steps of the call (requests to the device, the run) go into the log of calls (basis-app #322).
    run: (input, context) => tool.run(input, { trace: context.trace }),
    ...(tool.level ? { level: tool.level } : {}),
    // What a call needs of create, read, update, delete and execute, as the package says it (basis-app ADR 0006).
    ...(tool.rights ? { rights: tool.rights } : {}),
    // Locked until the admin allows it in the tool's own row or in one above it (basis-app #344, #717).
    ...(tool.assistant ? { assistant: tool.assistant } : {}),
    ...(tool.inputSchema ? { inputSchema: tool.inputSchema } : {}),
    ...(tool.preview ? { preview: (input: Record<string, unknown>) => tool.preview!(input) } : {}),
    // Several instances of one package (basis-app ADR 0004): rights per instance, `<package>.@<instance>.<tool>`.
    ...(tool.instances ? { instances: tool.instances } : {}),
  };
}

/**
 * Services inside the CustosHome container, by package id: the setting that holds the address, and the address used
 * when that setting is empty. The docker package reaches the mounted socket this way without anything to enter (#32).
 */
export type LocalServices = Record<string, { setting: string; url: string }>;

/**
 * Fills in local services (#32): an empty address setting of such a package becomes the local address, and that
 * address counts as confirmed. An address the admin entered always wins. With several instances (basis-app ADR 0004)
 * only the first one, `default`, gets the local service; every further one is a host of its own.
 */
export function connectLocalServices(runner: PackageRunner, local: LocalServices): void {
  const filled = (id: string, instance: string | undefined, values: Record<string, unknown>) => {
    const l =
      Object.hasOwn(local, id) && (instance ?? DEFAULT_INSTANCE) === DEFAULT_INSTANCE
        ? local[id]
        : undefined;
    const v = l ? values[l.setting] : undefined;
    return l && (typeof v !== "string" || v.trim() === "")
      ? { ...values, [l.setting]: l.url }
      : values;
  };
  const useSettings = runner.useSettings.bind(runner);
  runner.useSettings = (read) =>
    useSettings(async (id, instance) => filled(id, instance, await read(id, instance)));
  const load = runner.load.bind(runner);
  runner.load = (list) =>
    load(
      list.map((p) => {
        const l = Object.hasOwn(local, p.id) ? local[p.id] : undefined;
        if (!l || !p.code?.addresses.includes(l.setting)) return p;
        if (p.instances) {
          const instances = p.instances.map((i) =>
            i.id === DEFAULT_INSTANCE && !i.confirmed?.length ? { ...i, confirmed: [l.url] } : i,
          );
          return { ...p, instances };
        }
        if (p.confirmed?.length) return p;
        return { ...p, confirmed: [l.url] };
      }),
    );
}

/** A logger on the console, for what the package manager and the runner report. */
export const consoleLogger: Logger = {
  debug: () => {},
  info: (message, fields) => console.log(message, fields ?? ""),
  warn: (message, fields) => console.warn(message, fields ?? ""),
  error: (message, fields) => console.error(message, fields ?? ""),
};

/**
 * Packages (ADR 0001, section 2): the package manager installs them, the runner runs their code in the sandbox, and
 * their tools join the MCP tools under `<package>.<group>.<tool>`. Settings secrets are sealed with the server key.
 */
export function createPackages(options: {
  store: Store;
  log: AuditLog;
  key: ServerKey;
  /** Seals the secrets of package settings; by default with `key`. */
  secrets?: { seal(plain: string): string; unseal(sealed: string): string };
  tools: McpTools;
  rights: Rights;
  blobs: Blobs;
  /** Services inside this container that packages reach without an address in their settings (#32). */
  local?: LocalServices;
  /** Files AI assistants hand over to pass-through packages (#162). */
  uploads?: Uploads;
  /** Changes of text files over the file packages (#192). */
  edits?: TextEdits;
  /** Address of CustosHome, for files to download (#179). */
  issuer?: string;
  /** Whether the connection of an AI assistant still stands. */
  connected?: (actor: Actor) => Promise<boolean>;
  logger?: Logger;
  /** For tests: the fetch of the MCP client towards upstream servers. */
  fetch?: typeof fetch;
}) {
  const logger = options.logger ?? consoleLogger;
  const store = packageStore(options.store);
  const app = {
    name: NAME,
    version: VERSION,
    repository: "https://github.com/motom001/custoshome",
    catalogueUrl: CATALOGUE_URL,
    catalogueKeys: [{ role: "signing" as const, pem: CATALOGUE_KEY }],
    publisher: "de.custoshome",
  };
  // CustosHome offers package code no events; its rights are the network tools' (ADR 0002): checking
  // certificates and asking DNS servers, through CustosHome's own API behind a fence.
  const runnerApp = { events: {}, rights: { ...NETWORK_RIGHTS } };
  Object.assign(TEXTS_EN, NETWORK_RIGHT_TEXTS.en);
  Object.assign(TEXTS_DE, NETWORK_RIGHT_TEXTS.de);
  const accounts = new ServiceAccounts({ store: options.store, log: options.log });
  // The manager comes below; the API asks it for the settings of the package that calls.
  let settingsOf: (id: string) => Promise<Readonly<Record<string, unknown>>> = async () => ({});
  let sharedRanges: () => Promise<readonly string[]> = async () => [];
  const network = networkApi({
    log: options.log,
    rightsOf: async (actor) =>
      actor.account
        ? ((await options.store.serviceAccounts?.get(actor.account.id))?.rights ?? [])
        : [],
    settingsOf: (id) => settingsOf(id),
    sharedRanges: () => sharedRanges(),
  });
  const runner = new PackageRunner({
    app: runnerApp,
    // Package code reaches only the network API of CustosHome (ADR 0002); everything else is 404.
    accounts: accounts.forRunner(
      async (actor, request) =>
        (await network(actor, request)) ?? { status: 404, body: new Uint8Array() },
    ),
    store,
    logger,
  });
  if (options.local) connectLocalServices(runner, options.local);
  // Finders (`<package>.discovery.findings`) are kept for the page "Found" too (ADR 0002).
  const finders = finderTools();
  runner.onTools(
    toolSync<PackageToolHandle>({
      add: (tool) => {
        const name = runner.states().find((p) => p.id === tool.package)?.name;
        options.tools.add(mcpTool(tool, name));
        finders.add(tool);
      },
      remove: (name) => {
        options.tools.remove(name);
        finders.remove(name);
      },
    }),
  );
  // The rights name a package as the Workbench does, "Omada" and not "omada". Its tools come and go with it.
  let named: string[] = [];
  options.tools.onChange(() => {
    void (async () => {
      const groups = (await manager.installed()).map((p) => ({
        name: p.id,
        title: { en: p.name, de: p.de?.name ?? p.name },
      }));
      // The tools that ask every smart home system at once (ADR 0003), while a package answers them.
      if (options.tools.list().some((t) => t.name.startsWith("home.")))
        groups.push({ name: "home", title: { en: "Whole smart home", de: "Ganzes Smart Home" } });
      // The tools that ask every service for its state (ADR 0004).
      if (options.tools.list().some((t) => t.name.startsWith("service.")))
        groups.push({ name: "service", title: { en: "All services", de: "Alle Dienste" } });
      for (const name of named) options.rights.unregisterGroup(name);
      for (const group of groups) options.rights.registerGroup(group);
      named = groups.map((g) => g.name);
    })().catch((error: unknown) => logger.warn(`names of packages: ${String(error)}`));
  });
  const catalogues = new Catalogues({ store, logger, app });
  // Pass-through packages (Home Assistant …) bring the content kind `mcpUpstream`; CustosHome connects to them.
  // oxlint-disable-next-line prefer-const -- set below, after the manager that may already ask for its kinds
  let upstreams: Upstreams | undefined;
  // Packages for servers with files (SFTP, FTPS, FTP, WebDAV) bring the content kind `fileStorage` (#179).
  // oxlint-disable-next-line prefer-const -- set below, after the manager that may already ask for its kinds
  let fileStorages: FileStorages | undefined;
  // Packages name their tools that speak the shared language `home` (ADR 0003); CustosHome asks them all at once.
  const home = new Home({ tools: options.tools });
  // Packages say how their service is doing (ADR 0004); CustosHome asks them all at once, too.
  const services = new Services({ tools: options.tools });
  // Packages name the signs they are recognised by (content kind `discovery`, ADR 0002).
  // oxlint-disable-next-line prefer-const -- set below, after the manager it reads
  let discovery: Discovery | undefined;
  const manager = new PackageManager({
    contents: {
      kinds: () => [
        ...(upstreams ? [upstreams.kind()] : []),
        ...(fileStorages ? [fileStorages.kind()] : []),
        ...(discovery ? [discovery.kind()] : []),
        home.kind(),
        services.kind(),
      ],
    },
    store,
    blobs: options.blobs,
    logger,
    app,
    catalogues,
    runnerApp,
    runner,
    secrets: options.secrets ?? {
      seal: (plain) => seal(options.key, "package-setting", Buffer.from(plain, "utf8")),
      unseal: (sealed) => unseal(options.key, "package-setting", sealed).toString("utf8"),
    },
    // "Found networks" under every "Allowed ranges" (#126): the networks CustosHome is in, and the ranges the
    // other network packages name, each with where it comes from.
    networks: async (id) => {
      const out = ownRanges().map((range) => ({
        range,
        label: "Network of CustosHome",
        labelDe: "Netz von CustosHome",
      }));
      for (const p of await manager.installed()) {
        if (p.id === id || !p.code?.rights?.some((r) => r.startsWith("network."))) continue;
        for (const range of listOf((await manager.settingValues(p.id)).ranges))
          out.push({ range, label: p.name, labelDe: p.de?.name ?? p.name });
      }
      return out;
    },
  });
  settingsOf = async (id) => (await manager.settings(id)).values;
  // The home networks set once (#113): an empty "Allowed ranges" of a network package uses those another one names.
  sharedRanges = async () => {
    const out: string[] = [];
    for (const p of await manager.installed()) {
      if (!p.code?.rights?.some((r) => r.startsWith("network."))) continue;
      // The stored values only: `settings` asks `networks` below, which asks here again.
      out.push(...listOf((await manager.settingValues(p.id)).ranges));
    }
    return out;
  };
  const calls = new ConnectionCalls({ store, logger });
  upstreams = new Upstreams({
    manager,
    tools: options.tools,
    logger,
    calls,
    ...(options.uploads ? { uploads: options.uploads } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  fileStorages = new FileStorages({
    manager,
    tools: options.tools,
    settings: options.store.settings,
    logger,
    calls,
    ...(options.uploads ? { uploads: options.uploads } : {}),
    ...(options.edits ? { edits: options.edits } : {}),
    issuer: options.issuer ?? "",
    connected: options.connected ?? (async () => true),
  });
  discovery = new Discovery({
    manager,
    catalogue: async () => (await catalogues.recentCatalogue()).catalogue,
    tools: () => finders.list(),
    settings: options.store.settings,
    dockerSocket: !!options.local?.docker,
    logger,
  });
  // The `home` and `service` tools of packages installed before this start.
  void (async () => {
    for (const p of await manager.installed()) {
      const contents = await manager.contents(p.id);
      home.declare(p, contents[HOME_KIND] ?? null);
      services.declare(p, contents[SERVICE_KIND] ?? null);
    }
  })().catch((error: unknown) => logger.warn(`home and service: ${String(error)}`));
  const connected = upstreams;
  const storages = fileStorages;
  manager.onSettings((id) => void connected.refresh(id));
  manager.onSettings((id) => void storages.refresh(id));
  // The system accounts the packages run under, for the users area of the Workbench (#85).
  return {
    manager,
    catalogues,
    runner,
    store,
    upstreams: connected,
    fileStorages: storages,
    calls,
    discovery,
    home,
    serviceAccounts: accounts,
  };
}
