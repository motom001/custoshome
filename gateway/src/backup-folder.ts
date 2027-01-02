import { chownSync, statSync } from "node:fs";
import { join } from "node:path";
import { type ProcessUser, checkDataWritable } from "@basis-app/server";

/** Where a folder for the backups is mounted, best from another disk (#142). */
export const BACKUP_MOUNT = "/backups";

/**
 * The folder of the backups: the one named, else the one mounted at `/backups` in the container, else `backups` in the
 * data folder. Outside the container (another data folder) a `/backups` of the host is never touched.
 */
export function backupFolder(dir: string, named?: string, mount = BACKUP_MOUNT): string {
  if (named) return named;
  if (dir === "/data" && statSync(mount, { throwIfNoEntry: false })?.isDirectory()) return mount;
  return join(dir, "backups");
}

/** As root: gives a mounted backup folder of root to the user of CustosHome. Only the folder, nothing in it. */
export function handOverBackups(folder: string, user: ProcessUser): void {
  if (statSync(folder, { throwIfNoEntry: false })?.uid !== 0) return;
  try {
    chownSync(folder, user.uid, user.gid);
    console.log(`Backup folder ${folder} belonged to root: handed to ${user.uid}:${user.gid}.`);
  } catch (e) {
    console.warn(`Could not hand ${folder} to the user: ${(e as Error).message}`);
  }
}

/** What is wrong with the backup folder and what fixes it; undefined when it can be written. */
export function backupProblem(app: string, folder: string): string | undefined {
  try {
    checkDataWritable(app, folder, {
      uid: process.getuid?.() ?? -1,
      gid: process.getgid?.() ?? -1,
    });
    return undefined;
  } catch (e) {
    return (e as Error).message.replace("its data folder", "its backup folder");
  }
}
