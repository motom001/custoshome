/**
 * The start of the container (#37, #42). Started as root, it
 * - finds the user that may write the data folder: the folder's owner when it belongs to a normal user, else the
 *   image's user "node" (1000:1000), to whom a folder of root is handed over;
 * - hands a folder mounted for the backups to that user when it belongs to root (only the folder, #142);
 * - gives that user the group of the mounted Docker socket, read from the socket itself;
 * - drops root for good, checks that the data folder can be written, and only then loads CustosHome.
 * No PUID, PGID or DOCKER_GID to set. CustosHome itself never runs as root. Outside a container (not root) it only
 * loads CustosHome.
 */
import { chownSync, mkdirSync, statSync } from "node:fs";
import { backupFolder, checkWritable, chooseOwner, handOver } from "./data-owner.ts";
import { groupsFor } from "./socket-group.ts";

// The first process of a container ends on a signal only when it listens for it. Without this, Docker waits ten
// seconds at every stop and then kills CustosHome.
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => process.exit(0));

if (process.getuid?.() === 0) {
  const env = process.env;
  const dir = env.CUSTOSHOME_DATA_DIR?.trim() || env.DATA_DIR?.trim() || "/data";
  const socket =
    env.CUSTOSHOME_DOCKER_SOCKET?.trim() || env.DOCKER_SOCKET?.trim() || "/var/run/docker.sock";
  // The user "node" of the official Node image.
  const imageUser = { uid: 1000, gid: 1000 };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const s = statSync(dir);
  const { user, handOver: give } = chooseOwner({ uid: s.uid, gid: s.gid }, imageUser);
  if (give) {
    try {
      handOver(dir, user);
      console.log(`Data folder ${dir} belonged to root: handed over to ${user.uid}:${user.gid}.`);
    } catch (e) {
      console.warn(
        `Could not hand ${dir} over to ${user.uid}:${user.gid}: ${(e as Error).message}`,
      );
    }
  } else if (user.uid !== imageUser.uid || user.gid !== imageUser.gid) {
    console.log(
      `Data folder ${dir} belongs to ${user.uid}:${user.gid}: CustosHome runs as that user.`,
    );
  }
  const backups = backupFolder(dir, env.CUSTOSHOME_BACKUP_DIR?.trim());
  if (statSync(backups, { throwIfNoEntry: false })?.uid === 0) {
    try {
      chownSync(backups, user.uid, user.gid);
      console.log(`Backup folder ${backups} belonged to root: handed to ${user.uid}:${user.gid}.`);
    } catch (e) {
      console.warn(`Could not hand ${backups} to the user: ${(e as Error).message}`);
    }
  }
  process.setgroups!(groupsFor(user.gid, socket));
  process.setgid!(user.gid);
  process.setuid!(user.uid);
  if (process.getuid() === 0 || process.geteuid!() === 0) throw new Error("Could not drop root.");
  try {
    checkWritable(dir, user);
  } catch (e) {
    console.error((e as Error).message);
    // Stay a while so the message is seen, then let the container restart.
    setTimeout(() => process.exit(1), 30_000);
    await new Promise(() => {});
  }
}
await import("./main.ts");
