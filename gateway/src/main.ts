import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  type Handler,
  MATRIX_RULE_NAMES,
  SetupCode,
  Startup,
  chain,
  listenEarly,
  loadServerKey,
  nodeListener,
  parseTrust,
  sqliteStore,
} from "@basis-app/server";
import { NAME, createGateway } from "./app.ts";
import { checkWritable } from "./data-owner.ts";
import { startDockerBridge } from "./docker-socket.ts";
import { envSetting } from "./env.ts";
import { type LocalServices, folderBlobs } from "./packages.ts";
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
 *                           only a fixed list of reading requests on, at http://127.0.0.1:2375 inside the container
 *                           (CUSTOSHOME_DOCKER_BRIDGE_PORT); the docker package uses it when its address is empty.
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
const site = envSetting("SITE_DIR") ?? new URL("../web/dist", import.meta.url).pathname;
if (!existsSync(site)) console.warn(`No Workbench page in ${site}: run npm run build first.`);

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
  if (named) console.warn(`No Docker socket at ${named}: Docker stays off.`);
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
  local.docker = { setting: "proxy", url: bridge.url };
  console.log(`Docker, reading only, for the docker package at ${bridge.url}`);
}

startup.step("database");
const store = sqliteStore({ path: join(dir, "custoshome.db") });
const envUrl = envSetting("PUBLIC_URL");
const savedUrl = (await store.settings.get<string>(PUBLIC_URL_KEY)) ?? undefined;
const adminEmail = envSetting("ADMIN_EMAIL");
const firstStart = (await store.accounts.list()).length === 0;

/** Starts the gateway at this public address: packages in the sandbox, pass-through connections. */
async function start(publicUrl: string | undefined) {
  const issuer = (publicUrl || `http://localhost:${port}`).replace(/\/+$/u, "");
  const gateway = createGateway({
    store,
    key: loadServerKey(join(dir, "server.key")),
    issuer,
    rescueFile: join(dir, "RESCUE"),
    blobs: folderBlobs(join(dir, "packages")),
    local,
    ...(existsSync(site) ? { site } : {}),
  });
  gateway.rescue?.start();
  // Trims the details of the call log and ends a debug mode that ran out (basis-app #338).
  gateway.requests.start();
  // "None" of AI assistants in the rights matrix becomes read rules, once (basis-app ADR 0003, section 6). Rule
  // names in the language of the admins.
  const admins = (await store.accounts.list()).filter((a) => a.role === "admin");
  await gateway.rights.moveNoneToReadRules(
    (await store.oauth.listGrants()).map((g) => g.id),
    MATRIX_RULE_NAMES[admins.some((a) => a.locale === "de") ? "de" : "en"],
  );
  // Installed packages start in the sandbox; their tools join the MCP endpoint.
  await gateway.packages.manager.loadRunner();
  // Pass-through packages connect to their upstream MCP servers (Home Assistant …).
  await gateway.packages.upstreams.start();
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
  onError: (e) => console.error(e),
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
