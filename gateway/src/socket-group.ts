import { statSync } from "node:fs";

/** The groups for "node": its own, and the group of the socket when one is mounted. */
export function groupsFor(nodeGid: number, socket: string | undefined): number[] {
  if (!socket || socket === "off") return [nodeGid];
  try {
    const s = statSync(socket);
    if (s.isSocket() && s.gid !== nodeGid) return [nodeGid, s.gid];
  } catch {
    /* not mounted */
  }
  return [nodeGid];
}
