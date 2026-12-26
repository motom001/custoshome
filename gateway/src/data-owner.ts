/**
 * Who may write the data folder (#42). Started as root, the container looks at the mounted folder instead of asking
 * for PUID/PGID: a folder that already belongs to a normal user is used as that user, unchanged; a folder of root
 * (or a missing one) is created and handed to the image's own user. After dropping root a write test shows whether
 * it worked, and if not, the error names the path, the ids and the command that fixes it.
 *
 * Written to move into basis-app as a shared building block for every app of the family.
 */
import {
  chownSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export interface User {
  uid: number;
  gid: number;
}

/** The decision for a data folder: run as `user`; `handOver` means the folder belongs to root and goes to `user`. */
export interface DataOwner {
  user: User;
  handOver: boolean;
}

/**
 * Owner of the folder when it is a normal user; the image's user when the folder belongs to root, by user or by group
 * (never root, not even through the group, as in Ablago's start).
 */
export function chooseOwner(owner: User, imageUser: User): DataOwner {
  if (owner.uid !== 0 && owner.gid !== 0)
    return { user: { uid: owner.uid, gid: owner.gid }, handOver: false };
  return { user: imageUser, handOver: true };
}

/** Hands everything of root inside the folder to the user; files of other users stay as they are. */
export function handOver(dir: string, user: User): void {
  const walk = (path: string) => {
    const s = lstatSync(path);
    if (s.uid === 0) chownSync(path, user.uid, user.gid);
    if (s.isDirectory()) for (const name of readdirSync(path)) walk(join(path, name));
  };
  walk(dir);
}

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

/** The text when a folder cannot be written, with what fixes it. */
export function notWritable(dir: string, user: User, cause: unknown, what = "data"): Error {
  let owner = "missing";
  try {
    const s = statSync(dir);
    owner = `${s.uid}:${s.gid}, mode ${(s.mode & 0o777).toString(8)}`;
  } catch {
    /* missing */
  }
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new Error(
    [
      `CustosHome cannot write its ${what} folder ${dir} (${reason}).`,
      `CustosHome runs as ${user.uid}:${user.gid}; the folder is ${owner}.`,
      `Fix it on the host: sudo chown -R ${user.uid}:${user.gid} <the folder you mounted at ${dir}>`,
      "or use a named Docker volume instead of a folder. No chmod 777 needed.",
    ].join("\n"),
  );
}

/** Writes and removes a small file; throws the explaining error when that does not work. */
export function checkWritable(dir: string, user: User, what = "data"): void {
  const probe = join(dir, `.write-test-${process.pid}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(probe, "");
    rmSync(probe, { force: true });
  } catch (e) {
    throw notWritable(dir, user, e, what);
  }
}
