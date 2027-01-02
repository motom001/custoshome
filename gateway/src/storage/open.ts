import { openFtp } from "./ftp.ts";
import { openNfs } from "./nfs.ts";
import { openSftp } from "./sftp.ts";
import { type Drive, StorageError, type Target } from "./types.ts";
import { openWebdav } from "./webdav.ts";
import { checkTarget } from "../target-address.ts";

/** Signs in at the server of a connection. */
export async function openDrive(
  target: Target,
  known: Parameters<typeof openSftp>[1],
): Promise<Drive> {
  await checkTarget(target.host).catch(() => {
    throw new StorageError(
      "This address cannot be a server of the home: it is reserved for other uses.",
    );
  });
  if (target.protocol === "sftp") return openSftp(target, known);
  if (target.protocol === "nfs") return openNfs(target);
  return target.protocol === "webdav" ? openWebdav(target) : openFtp(target);
}
