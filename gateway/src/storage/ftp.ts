import { randomBytes } from "node:crypto";
import { PassThrough, Writable } from "node:stream";
import type { ConnectionOptions, TLSSocket } from "node:tls";
import { Client, FTPError } from "basic-ftp";
import { isUntrusted, lookAt, pinnedTo, publicOnly, untrusted } from "./certificate.ts";
import { CONNECT_MS, type Drive, type Entry, IDLE_MS, StorageError, type Target } from "./types.ts";

function plain(error: unknown): unknown {
  if (!(error instanceof FTPError)) return error;
  if (error.code === 530)
    return new StorageError("The server did not accept the user or password.");
  if (error.code === 550)
    return new StorageError("There is no such file or folder, or the user may not do this (550).");
  if (error.code === 552 || error.code === 452)
    return new StorageError(`There is no room left on the server (${error.code}).`);
  return new StorageError(`The server refused (FTP ${error.code}).`);
}

/** The certificate an FTPS server shows, before any sign-in. */
async function certificateOf(target: Target) {
  if (target.protocol === "ftps_implicit") return lookAt(target);
  const client = new Client(CONNECT_MS);
  try {
    await client.connect(target.host, target.port);
    await client.useTLS({ ...publicOnly(target), rejectUnauthorized: false });
    return (client.ftp.socket as TLSSocket).getPeerCertificate();
  } finally {
    client.close();
  }
}

/** FTP, and FTPS with TLS for the commands and the files. Links on the server are followed as the server does it. */
export async function openFtp(target: Target): Promise<Drive> {
  const secure = target.protocol !== "ftp";
  let secureOptions: ConnectionOptions = publicOnly(target);
  if (secure && target.fingerprint) secureOptions = pinnedTo(await certificateOf(target), target);
  const client = new Client(IDLE_MS);
  try {
    await client.access({
      host: target.host,
      port: target.port,
      user: target.user || "anonymous",
      password: target.password,
      secure: target.protocol === "ftps_implicit" ? "implicit" : secure,
      ...(secure ? { secureOptions } : {}),
    });
  } catch (error) {
    client.close();
    if (secure && !target.fingerprint && isUntrusted(error))
      throw untrusted(await certificateOf(target));
    if (secure && error instanceof FTPError && [500, 502, 504, 534].includes(error.code))
      throw new StorageError("The server offers no TLS (FTPS) here.");
    throw plain(error);
  }

  const ask = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw plain(error);
    }
  };
  const split = (path: string) => {
    const at = path.lastIndexOf("/");
    return { folder: path.slice(0, at) || "/", name: path.slice(at + 1) };
  };
  // Every command names only a part of the folder it is in: servers read long paths with blanks differently.
  const list = async (path: string): Promise<Entry[]> => {
    await client.cd(path);
    return (await client.list())
      .filter((f) => f.name !== "." && f.name !== "..")
      .map((f) => ({
        name: f.name,
        folder: f.isDirectory,
        bytes: f.isDirectory ? null : f.size,
        modified: f.modifiedAt ? f.modifiedAt.toISOString() : null,
      }));
  };
  const stat = async (path: string): Promise<Entry | null> => {
    const { folder, name } = split(path);
    if (!name) return { name: "", folder: true, bytes: null, modified: null };
    if (path === target.root) {
      await client.cd(path);
      return { name, folder: true, bytes: null, modified: null };
    }
    try {
      return (await list(folder)).find((e) => e.name === name) ?? null;
    } catch (error) {
      if (error instanceof FTPError && error.code === 550) return null;
      throw error;
    }
  };
  /** In the folder of `path`; returns the name in it. */
  const at = async (path: string) => {
    const { folder, name } = split(path);
    await client.cd(folder);
    return name;
  };
  const free = async (path: string) => {
    if (await stat(path)) throw new StorageError("There is something of this name already.");
  };

  return {
    stat: (path) => ask(() => stat(path)),
    list: (path) => ask(() => list(path)),
    read: async (path) => {
      const name = await ask(() => at(path));
      const out = new PassThrough();
      const sink = new Writable({
        write: (part, _encoding, next) => void (out.write(part) ? next() : out.once("drain", next)),
      });
      // It ends only when the server says that all of it was sent, so a broken transfer never looks whole.
      client.downloadTo(sink, name).then(
        () => out.end(),
        (error: unknown) => out.destroy(plain(error) as Error),
      );
      return out;
    },
    write: (path, source, bytes, replace) =>
      ask(async () => {
        const before = await stat(path);
        if (before && !replace) throw new StorageError("There is a file of this name already.");
        const name = await at(path);
        const part = `.custoshome-${randomBytes(8).toString("hex")}.part`;
        try {
          await client.uploadFrom(source, part);
          // Some servers call a broken transfer a success.
          const arrived = await client.size(part).catch(() => bytes);
          if (arrived !== bytes) throw new StorageError("The file did not arrive whole.");
          try {
            await client.rename(part, name);
          } catch (error) {
            // Some servers do not rename onto a file that is there.
            if (!before || !(error instanceof FTPError)) throw error;
            await client.remove(name);
            await client.rename(part, name);
          }
        } catch (error) {
          await client.remove(part).catch(() => {});
          throw error;
        }
      }),
    makeFolder: (path) =>
      ask(async () => {
        await client.send(`MKD ${await at(path)}`);
      }),
    move: (from, to) =>
      ask(async () => {
        await free(to);
        await client.rename(from, to);
      }),
    remove: (path, folder) =>
      ask(async () => {
        if (folder && (await list(path)).length) throw new StorageError("The folder is not empty.");
        const name = await at(path);
        await (folder ? client.removeEmptyDir(name) : client.remove(name));
      }),
    close: () => client.close(),
  };
}
