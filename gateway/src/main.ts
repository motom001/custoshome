import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  Startup,
  chain,
  listenEarly,
  loadServerKey,
  nodeListener,
  parseTrust,
  sqliteStore,
} from "@basis-app/server";
import { NAME, createGateway } from "./app.ts";
import { startDockerBridge } from "./docker-socket.ts";
import { type LocalServices, folderBlobs } from "./packages.ts";

/**
 * Starts CustosHome. Settings come from the environment:
 *   PUBLIC_URL   the https address of your reverse proxy, for example https://custoshome.example.org (claude.ai
 *                needs https)
 *   ADMIN_EMAIL  the admin's address; on the first start CustosHome creates this account and prints an invitation
 *                link once, valid 7 days
 *   PORT         default 3000
 *   DATA_DIR     default ./.custoshome-data
 *   TRUST_PROXY  default auto (see @basis-app/server)
 *   SITE_DIR     the built Workbench page; default ../web/dist
 *   DOCKER_SOCKET  the mounted Docker socket; CustosHome passes only a fixed list of reading requests on, at
 *                http://127.0.0.1:2375 inside the container (DOCKER_BRIDGE_PORT). The docker package uses it when its
 *                address setting is empty.
 * Emergency access: write EMERGENCY_ACCESS into DATA_DIR/RESCUE, and the one-time link appears in that file.
 */
const port = Number(process.env.PORT ?? 3000);
const dir = process.env.DATA_DIR ?? ".custoshome-data";
const { trust, error } = parseTrust(process.env.TRUST_PROXY);
if (error) console.warn(error);

// The very first thing: the port is open and shows that CustosHome is starting.
const startup = new Startup({
  appName: NAME,
  steps: [{ key: "prepare" }, { key: "database" }, { key: "services" }],
  onError: (e, step) => console.error(`Start stopped in step ${step}:`, e),
});
const early = await listenEarly(startup, { port, trust });
console.log(`Start page on http://localhost:${early.port}`);

startup.step("prepare");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const publicUrl = process.env.PUBLIC_URL?.trim();
const site = process.env.SITE_DIR ?? new URL("../web/dist", import.meta.url).pathname;
if (!existsSync(site)) console.warn(`No Workbench page in ${site}: run npm run build first.`);
const issuer = (publicUrl || `http://localhost:${port}`).replace(/\/+$/u, "");

// The mounted Docker socket, behind the reading list of CustosHome (#32). The docker package finds it without an
// address in its settings.
const dockerSocket = process.env.DOCKER_SOCKET?.trim();
const local: LocalServices = {};
if (dockerSocket) {
  const bridge = await startDockerBridge({
    socket: dockerSocket,
    port: Number(process.env.DOCKER_BRIDGE_PORT ?? 2375),
  });
  local.docker = { setting: "proxy", url: bridge.url };
  console.log(`Docker, reading only, for the docker package at ${bridge.url}`);
}

startup.step("database");
const store = sqliteStore({ path: join(dir, "custoshome.db") });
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
// Installed packages start in the sandbox; their tools join the MCP endpoint.
await gateway.packages.manager.loadRunner();
// Pass-through packages connect to their upstream MCP servers (Home Assistant …).
await gateway.packages.upstreams.start();

startup.step("services");
let invitation: string | null = null;
if ((await store.accounts.list()).length === 0) {
  const email = process.env.ADMIN_EMAIL?.trim();
  if (!email) {
    startup.fail(
      new Error("Set ADMIN_EMAIL for the first start: CustosHome creates that admin account."),
    );
    setTimeout(() => process.exit(1), 30_000);
    await new Promise(() => {});
  } else {
    const system = { account: null, via: "system", viaId: null } as const;
    const admin = await gateway.accounts.create(system, { email, name: "Admin", role: "admin" });
    const issued = await gateway.links.issue(system, admin.id, { show: true });
    invitation = issued.sent ? null : issued.link;
  }
}

early.serve(nodeListener(chain(gateway.handler), { trust, onError: (e) => console.error(e) }));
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
      : ["claude.ai cannot reach localhost: set PUBLIC_URL to your https address."]),
  ].join("\n"),
);
