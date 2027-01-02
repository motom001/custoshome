import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  type Handler,
  SetupCode,
  Startup,
  chain,
  listenEarly,
  nodeListener,
  parseTrust,
  sqliteStore,
} from "@basis-app/server";
import { startLog } from "@basis-app/workbench/server";
import { NAME, VERSION, createGateway } from "./app.ts";
import { DATABASE_FILE, PACKAGES_FOLDER } from "./backup.ts";
import { backupFolder, checkWritable } from "./data-owner.ts";
import { startDockerBridge } from "./docker-socket.ts";
import { envSetting } from "./env.ts";
import { createGatewayLog } from "./log.ts";
import { type LocalServices, folderBlobs } from "./packages.ts";
import { reopenableStore } from "./reopen.ts";
import { setupHandler } from "./setup.ts";

/**
 * Starts CustosHome. No environment variable is required (#37); each one only overrides:
 *   CUSTOSHOME_PUBLIC_URL   the https address of your reverse proxy, for example https://custoshome.example.org.
 *                           Without it, the setup page of the first start asks for it and keeps it.
 *   CUSTOSHOME_ADMIN_EMAIL  the admin's address for the first start; without it, the setup page asks for it
 *   CUSTOSHOME_PORT         default 3000
 *   CUSTOSHOME_HOST         the address to listen on; default all. 127.0.0.1 with `network_mode: host`, so that only
 *                           the reverse proxy on the same host reaches it.
 *   CUSTOSHOME_DATA_DIR     default ./.custoshome-data
 *   CUSTOSHOME_TRUST_PROXY  default auto (see @basis-app/server)
 *   CUSTOSHOME_SITE_DIR     the built Workbench page; default ../web/dist
 *   CUSTOSHOME_DOCKER_SOCKET  default /var/run/docker.sock when it is mounted; "off" for no Docker. CustosHome passes
 *                           only a fixed list of requests on, at http://127.0.0.1:2375 inside the container
 *                           (CUSTOSHOME_DOCKER_BRIDGE_PORT); the docker package uses it when its address is empty.
 *   CUSTOSHOME_LOG_LEVEL    how much the log tells until an admin chooses it in the Workbench: error, warn, info
 *                           (default), debug or trace
 *   CUSTOSHOME_BACKUP_DIR   where the backups go (#142); default the folder mounted at /backups, else DATA_DIR/backups
 * The old names without the prefix still work for a while, with a warning.
 * Emergency access: write EMERGENCY_ACCESS into DATA_DIR/RESCUE, and the one-time link appears in that file.
 */
const PUBLIC_URL_KEY = "custoshome.publicUrl";
const DEFAULT_SOCKET = "/var/run/docker.sock";

const port = Number(envSetting("PORT") ?? 3000);
const host = envSetting("HOST");
const dir = envSetting("DATA_DIR") ?? ".custoshome-data";
const { trust, error } = parseTrust(envSetting("TRUST_PROXY"));
if (error) console.warn(error);

// The very first thing: the port is open and shows that CustosHome is starting.
const startup = new Startup({
  appName: NAME,
  steps: [{ key: "prepare" }, { key: "database" }, { key: "services" }],
  onError: (e, step) => console.error(`Start stopped in step ${step}:`, e),
});
const early = await listenEarly(startup, { port, trust, ...(host ? { host } : {}) });
console.log(`Start page on http://localhost:${early.port}`);

startup.step("prepare");
// A data folder CustosHome cannot write stops the start with a message that says how to fix it (#42).
try {
  checkWritable(dir, { uid: process.getuid?.() ?? -1, gid: process.getgid?.() ?? -1 });
} catch (e) {
  console.error((e as Error).message);
  startup.fail(e);
  setTimeout(() => process.exit(1), 30_000);
  await new Promise(() => {});
}
// From here on everything stands in the log, in the output of the container and in the area "Log". Only what holds a
// one-time link or code goes to the output alone.
const logLevel = envSetting("LOG_LEVEL");
const log = createGatewayLog({ folder: join(dir, "log"), level: logLevel });
const system = log.module("system");
const say = (e: unknown) => ({ error: e instanceof Error ? (e.stack ?? e.message) : String(e) });
// Backups that cannot be written do not stop CustosHome: the log says how to fix it, and the overview that they fail.
const backups = backupFolder(dir, envSetting("BACKUP_DIR"));
try {
  checkWritable(
    backups,
    { uid: process.getuid?.() ?? -1, gid: process.getgid?.() ?? -1 },
    "backup",
  );
} catch (e) {
  log.module("backup").error((e as Error).message);
}
const site = envSetting("SITE_DIR") ?? new URL("../web/dist", import.meta.url).pathname;
if (!existsSync(site)) system.warn(`No Workbench page in ${site}: run npm run build first.`);

/** The Docker socket: the one named, else the usual path when it is mounted (#37). */
function dockerSocket(): string | undefined {
  const named = envSetting("DOCKER_SOCKET");
  if (named === "off") return undefined;
  const path = named ?? DEFAULT_SOCKET;
  try {
    if (statSync(path).isSocket()) return path;
  } catch {
    /* not mounted */
  }
  if (named) system.warn(`No Docker socket at ${named}: Docker stays off.`);
  return undefined;
}

// The mounted Docker socket, behind the reading list of CustosHome (#32). The docker package finds it without an
// address in its settings.
const local: LocalServices = {};
const socket = dockerSocket();
if (socket) {
  const bridge = await startDockerBridge({
    socket,
    port: Number(envSetting("DOCKER_BRIDGE_PORT") ?? 2375),
  });
  local.docker = { setting: "proxy", url: bridge.packageUrl };
  // An update that a restart of CustosHome cut off: the old container runs again.
  bridge.updates.recover().then(
    (names) => names.length && system.warn(`Went back to the old container of ${names.join(", ")}`),
    () => system.warn("Docker did not say whether an update was cut off."),
  );
  system.info(`Docker for the docker package; reading only for everybody else at ${bridge.url}`);
}

startup.step("database");
// A restore closes the database, swaps the file and opens it again (#142).
const database = reopenableStore(() => sqliteStore({ path: join(dir, DATABASE_FILE) }));
const { store } = database;
// Keeps the log as an admin chose it, and writes start and stop.
await startLog({ log, store: store.settings, logLevel, version: VERSION });
const envUrl = envSetting("PUBLIC_URL");
const savedUrl = (await store.settings.get<string>(PUBLIC_URL_KEY)) ?? undefined;
const adminEmail = envSetting("ADMIN_EMAIL");
const firstStart = (await store.accounts.list()).length === 0;

/** Exit code after a restore: not 0, so that service managers which restart only after a failure start it again too. */
const RESTART = 75;

/** Everything in memory still knows the old data: end, and let Docker (`restart: unless-stopped`) start again. */
function restartAfterRestore() {
  log
    .module("backup")
    .info("The backup is restored. CustosHome ends now and starts again with the restored data.");
  // The page in the browser asks every second how the restore went; give it the time to hear it.
  setTimeout(() => {
    void database.hold().finally(() => process.exit(RESTART));
  }, 5_000);
}

/** Starts the gateway at this public address: packages in the sandbox, pass-through connections. */
async function start(publicUrl: string | undefined) {
  const issuer = (publicUrl || `http://localhost:${port}`).replace(/\/+$/u, "");
  const gateway = createGateway({
    store,
    data: {
      dir,
      backups,
      hold: database.hold,
      reopen: database.reopen,
      onRestored: restartAfterRestore,
      trust,
    },
    issuer,
    technicalLog: log,
    ...(logLevel ? { logLevel } : {}),
    rescueFile: join(dir, "RESCUE"),
    blobs: folderBlobs(join(dir, PACKAGES_FOLDER)),
    local,
    ...(existsSync(site) ? { site } : {}),
  });
  // The key first: packages and second factors open their secrets with it.
  await gateway.safekeeping?.load();
  gateway.rescue?.start();
  // Trims the details of the call log and ends a debug mode that ran out (basis-app #338).
  gateway.requests.start();
  // Installed packages start in the sandbox; their tools join the MCP endpoint.
  await gateway.packages.manager.loadRunner();
  // Pass-through packages connect to their upstream MCP servers (Home Assistant …).
  await gateway.packages.upstreams.start();
  await gateway.packages.fileStorages.start();
  // The one table of rights (basis-app ADR 0006). When it cannot move, what was set before keeps holding.
  await gateway.moveRights().catch((e: unknown) => {
    system.error("The rights could not move into the one table", say(e));
  });
  gateway.safekeeping?.start();
  return { gateway, issuer };
}

/** Creates the first admin and returns the one-time link that sets the password (7 days); null when it was mailed. */
async function firstAdmin(
  gateway: Awaited<ReturnType<typeof start>>["gateway"],
  email: string,
  locale?: "en" | "de",
) {
  const system = { account: null, via: "system", viaId: null } as const;
  // The language of the setup page, so tool titles for AI assistants come in it too (#78).
  const admin = await gateway.accounts.create(system, {
    email,
    name: "Admin",
    role: "admin",
    ...(locale ? { locale } : {}),
  });
  const issued = await gateway.links.issue(system, admin.id, { show: true });
  return issued.sent ? null : issued.link;
}

function ready(issuer: string, publicUrl: string | undefined, invitation?: string | null) {
  console.log(
    [
      `${NAME} is ready.`,
      `Public address:          ${issuer}`,
      `Connector for claude.ai: ${issuer}/mcp`,
      `Sign in:                 ${issuer}/signin`,
      `Workbench:               ${issuer}/workbench`,
      ...(invitation ? [`Set the admin password (once, 7 days): ${invitation}`] : []),
      ...(publicUrl
        ? []
        : ["claude.ai cannot reach localhost: set CUSTOSHOME_PUBLIC_URL to your https address."]),
    ].join("\n"),
  );
}

startup.step("services");
let current: Handler;
const listener = nodeListener((req, info) => current(req, info), {
  trust,
  onError: (e) => {
    log.module("http").error("A request failed", say(e));
  },
});

if (firstStart && !(adminEmail && (envUrl || savedUrl))) {
  // First start without the values: the setup page asks for them, protected by the setup code (#37, #50).
  const code = new SetupCode({ folder: dir });
  await code.provide();
  current = setupHandler({
    code,
    dataDir: dir,
    ...(adminEmail ? { email: adminEmail } : {}),
    ...((envUrl ?? savedUrl) ? { publicUrl: (envUrl ?? savedUrl)! } : {}),
    async finish({ email, publicUrl, locale }) {
      const chosen = envUrl ?? publicUrl;
      if (!envUrl) await store.settings.set(PUBLIC_URL_KEY, chosen);
      const { gateway, issuer } = await start(chosen);
      const link = await firstAdmin(gateway, email, locale);
      current = chain(gateway.handler);
      ready(issuer, chosen);
      // Mailed instead (a mail module is set up): the sign-in page tells the rest.
      return link ?? `${issuer}/signin`;
    },
  });
  early.serve(listener);
  console.log(
    [
      `${NAME} starts for the first time. Open it in the browser, through your reverse proxy`,
      `or at http://localhost:${early.port}, and set it up once with this code:`,
      ...code.logLines(NAME),
    ].join("\n"),
  );
} else {
  const publicUrl = envUrl ?? savedUrl;
  const { gateway, issuer } = await start(publicUrl);
  const invitation = firstStart && adminEmail ? await firstAdmin(gateway, adminEmail) : null;
  current = chain(gateway.handler);
  early.serve(listener);
  ready(issuer, publicUrl, invitation);
}
