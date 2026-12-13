/**
 * The start of the container (#37). Started as root, it gives the unprivileged user "node" the group that owns the
 * mounted Docker socket, read from the socket itself, so nobody has to look up a group id. Then it drops root for
 * good and only then loads CustosHome; CustosHome itself never runs as root. Outside a container (not root) it only
 * loads CustosHome.
 */
import { groupsFor } from "./socket-group.ts";

if (process.getuid?.() === 0) {
  // The user "node" of the official Node image.
  const uid = 1000;
  const gid = 1000;
  const env = process.env;
  const socket =
    env.CUSTOSHOME_DOCKER_SOCKET?.trim() || env.DOCKER_SOCKET?.trim() || "/var/run/docker.sock";
  process.setgroups!(groupsFor(gid, socket));
  process.setgid!(gid);
  process.setuid!(uid);
  if (process.getuid() === 0 || process.geteuid!() === 0) throw new Error("Could not drop root.");
}
await import("./main.ts");
