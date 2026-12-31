import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import ssh2, { type SFTPWrapper, type Stats } from "ssh2";
import {
  CONNECT_MS,
  type Drive,
  type Entry,
  IDLE_MS,
  StorageError,
  type Target,
  partName,
} from "./types.ts";

const { Client } = ssh2;

/** `SHA256:…` as `ssh-keygen -lf` shows it. */
const fingerprintOf = (key: Buffer) =>
  `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/u, "")}`;

const NO_SUCH_FILE = 2;
const DENIED = 3;
/** Links looked into per folder. */
const LINKS_MAX = 50;

function plain(error: unknown): Error {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === NO_SUCH_FILE) return new StorageError("There is no such file or folder.");
  if (code === DENIED) return new StorageError("The user may not do this on the server.");
  // The general failure of SFTP: a full disk, a folder that is not empty …
  if (typeof code === "number")
    return new StorageError(`The server refused (SFTP status ${code}).`);
  return error instanceof Error ? error : new Error("sftp");
}

/** Calls a function of the SFTP client that answers through a callback. */
const ask = <T>(call: (done: (error: Error | null | undefined, value?: T) => void) => void) =>
  new Promise<T>((done, failed) =>
    call((error, value) => (error ? failed(plain(error)) : done(value as T))),
  );

/**
 * SFTP. `knownKey` says which key this server had before; `sawKey` gets the one it shows now when none was known. The
 * password goes out only after the key was checked.
 */
export async function openSftp(
  target: Target,
  known: { key: string | null; saw(key: string): Promise<void> },
): Promise<Drive> {
  const client = new Client();
  let refused: StorageError | undefined;
  let shown = "";
  const sftp = await new Promise<SFTPWrapper>((done, failed) => {
    const end = (error: Error & { level?: string }) => {
      client.end();
      failed(
        refused ??
          (error.level === "client-authentication"
            ? new StorageError("The server did not accept the user with this password or key.")
            : error.level === "client-timeout"
              ? new StorageError("The server did not answer in time.")
              : error),
      );
    };
    client.on("error", end);
    client.on("close", () => end(new StorageError("The server ended the connection.")));
    client.on("keyboard-interactive", (_name, _text, _lang, prompts, answer) =>
      answer(prompts.map(() => target.password)),
    );
    client.on("ready", () =>
      client.sftp((error, wrapper) =>
        error
          ? end(new StorageError("The server lets the user in but offers no SFTP."))
          : done(wrapper),
      ),
    );
    try {
      client.connect({
        host: target.host,
        port: target.port,
        username: target.user,
        ...(target.privateKey
          ? {
              privateKey: target.privateKey,
              ...(target.password ? { passphrase: target.password } : {}),
            }
          : { password: target.password, tryKeyboard: true }),
        readyTimeout: CONNECT_MS,
        keepaliveInterval: IDLE_MS / 3,
        keepaliveCountMax: 3,
        hostVerifier: (key: Buffer) => {
          shown = fingerprintOf(key);
          const wanted = target.fingerprint || known.key;
          if (!wanted || wanted.replace(/=+$/u, "").replace(/^SHA256:/iu, "") === shown.slice(7))
            return true;
          refused = new StorageError(
            `The server shows another key than ${target.fingerprint ? "the one in the settings" : "before"}: ${shown}. ` +
              "Was it set up anew? Then an admin compares this fingerprint with the server and enters it in the settings.",
          );
          return false;
        },
      });
    } catch {
      // Only the private key is read before anything is sent.
      end(new StorageError("The private key cannot be read, or its passphrase is wrong."));
    }
  });
  // From here on a broken connection fails the calls that wait for it.
  client.on("error", () => client.end());
  if (known.key !== shown) await known.saw(shown);

  const real = (path: string) => ask<string>((done) => sftp.realpath(path, done));
  let root: string;
  try {
    root = await real(target.root);
  } catch (error) {
    client.end();
    throw error instanceof StorageError
      ? new StorageError("The start folder of the settings is not there on the server.")
      : error;
  }
  const inside = (path: string) => root === "/" || path === root || path.startsWith(`${root}/`);
  /** A link on the server must not lead out of the start folder. */
  const fence = async (path: string) => {
    if (!inside(await real(path)))
      throw new StorageError("This is a link that leads out of the start folder.");
  };
  const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
  const entry = (name: string, s: Stats): Entry => ({
    name,
    folder: s.isDirectory(),
    bytes: s.isDirectory() ? null : s.size,
    modified: s.mtime ? new Date(s.mtime * 1000).toISOString() : null,
  });
  const stat = async (path: string): Promise<Stats | null> => {
    try {
      await ask<Stats>((done) => sftp.lstat(path, done));
    } catch (error) {
      if (error instanceof StorageError && /no such/u.test(error.message)) return null;
      throw error;
    }
    await fence(path);
    return ask<Stats>((done) => sftp.stat(path, done));
  };

  return {
    stat: async (path) => {
      const s = await stat(path);
      return s && entry(path.split("/").at(-1) ?? "", s);
    },
    list: async (path) => {
      await fence(path);
      const found = await ask<{ filename: string; attrs: Stats }[]>((done) =>
        sftp.readdir(path, done as never),
      );
      const out: Entry[] = [];
      let links = 0;
      for (const { filename, attrs } of found) {
        if (filename === "." || filename === "..") continue;
        // A link shows what it leads to; one that leads nowhere or out of the start folder shows itself.
        const to =
          attrs.isSymbolicLink() && ++links <= LINKS_MAX
            ? await stat(`${path === "/" ? "" : path}/${filename}`).catch(() => null)
            : null;
        out.push(entry(filename, to ?? attrs));
      }
      return out;
    },
    read: async (path) => {
      await fence(path);
      const out = new PassThrough();
      const file = sftp.createReadStream(path);
      file.on("error", (error: unknown) => out.destroy(plain(error)));
      return file.pipe(out);
    },
    write: async (path, source, _bytes, replace) => {
      await fence(parentOf(path));
      const before = await stat(path);
      if (before && !replace) throw new StorageError("There is a file of this name already.");
      // Whole or not at all: under a name of its own first.
      const part = partName(path);
      try {
        await pipeline(source, sftp.createWriteStream(part, { flags: "wx" })).catch(
          (error: unknown) => {
            throw plain(error);
          },
        );
        if (!before) return await ask<void>((done) => sftp.rename(part, path, done));
        // Who may read the old one may read the new one.
        await ask<void>((done) => sftp.chmod(part, before.mode & 0o777, done)).catch(() => {});
        try {
          await ask<void>((done) => sftp.ext_openssh_rename(part, path, done));
        } catch {
          // Not OpenSSH: a plain rename never replaces, so the old one makes room first.
          await ask<void>((done) => sftp.unlink(path, done));
          await ask<void>((done) => sftp.rename(part, path, done));
        }
      } catch (error) {
        await ask<void>((done) => sftp.unlink(part, done)).catch(() => {});
        throw error;
      }
    },
    overwrite: async (path, content) => {
      await fence(path);
      const file = await ask<Buffer>((done) => sftp.open(path, "r+", done));
      try {
        if (content.length)
          await ask<void>((done) => sftp.write(file, content, 0, content.length, 0, done));
        await ask<void>((done) => sftp.fsetstat(file, { size: content.length } as never, done));
      } finally {
        await ask<void>((done) => sftp.close(file, done));
      }
    },
    makeFolder: async (path) => {
      await fence(parentOf(path));
      await ask<void>((done) => sftp.mkdir(path, done));
    },
    move: async (from, to) => {
      await fence(parentOf(from));
      await fence(parentOf(to));
      await ask<void>((done) => sftp.rename(from, to, done));
    },
    remove: async (path, folder) => {
      await fence(parentOf(path));
      if (folder && (await ask<unknown[]>((done) => sftp.readdir(path, done as never))).length)
        throw new StorageError("The folder is not empty.");
      await ask<void>((done) => (folder ? sftp.rmdir(path, done) : sftp.unlink(path, done)));
    },
    close: () => void client.end(),
  };
}
