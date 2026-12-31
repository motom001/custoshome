import { openFtp } from "./ftp.ts";
import { openNfs } from "./nfs.ts";
import { openSftp } from "./sftp.ts";
import { openSmb } from "./smb.ts";
import type { Drive, Target } from "./types.ts";
import { openWebdav } from "./webdav.ts";

/** Signs in at the server of a connection. */
export function openDrive(target: Target, known: Parameters<typeof openSftp>[1]): Promise<Drive> {
  if (target.protocol === "sftp") return openSftp(target, known);
  if (target.protocol === "smb") return openSmb(target);
  if (target.protocol === "nfs") return openNfs(target);
  return target.protocol === "webdav" ? openWebdav(target) : openFtp(target);
}
