/**
 * The start of the container. `startContainer` of @basis-app/server finds the user for the data folder, adds the group
 * of the mounted Docker socket, drops root for good and checks that the folder can be written; while it cannot, a page
 * at the address of CustosHome says what to do. No PUID, PGID or DOCKER_GID to set. Outside a container (not root) it
 * only checks the folder. Two things are our own and need root, so they come before:
 * - a folder mounted for the backups goes to the same user when it belongs to root;
 * - a Docker socket of group root (Docker Desktop, some NAS) gets its group too. The family leaves that group out; here
 *   Docker would be gone without it. CustosHome still runs as a normal user without capabilities.
 */
import { mkdirSync, statSync } from "node:fs";
import {
  NODE_IMAGE_USER,
  chooseDataOwner,
  dropRoot,
  handOverData,
  startContainer,
} from "@basis-app/server";
import { backupFolder, handOverBackups } from "./backup-folder.ts";
import { envSetting } from "./env.ts";

// The first process of a container ends on a signal only when it listens for it. Without this, Docker waits ten
// seconds at every stop and then kills CustosHome.
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => process.exit(0));

const quiet = () => {}; // main.ts reads the same settings and warns about old names
const setting = (name: Parameters<typeof envSetting>[0]) => envSetting(name, process.env, quiet);
const root = process.getuid?.() === 0;
const app = "CustosHome";
const dir = setting("DATA_DIR") ?? (root ? "/data" : ".custoshome-data");
const socket = setting("DOCKER_SOCKET") ?? "/var/run/docker.sock";

if (root) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { user, handOver } = chooseDataOwner(statSync(dir), NODE_IMAGE_USER);
  handOverBackups(backupFolder(dir, setting("BACKUP_DIR")), user);
  const s = socket === "off" ? undefined : statSync(socket, { throwIfNoEntry: false });
  if (s?.isSocket() && s.gid === 0) {
    try {
      if (handOver) handOverData(dir, user);
      dropRoot(app, user, [user.gid, 0]);
    } catch (e) {
      // The page of startContainer explains what is missing.
      console.warn((e as Error).message);
    }
  }
}

const host = setting("HOST");
await startContainer({
  app,
  dir,
  sockets: [socket],
  port: Number(setting("PORT") ?? 3000),
  ...(host ? { host } : {}),
});
await import("./main.ts");
