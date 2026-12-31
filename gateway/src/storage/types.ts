import { randomBytes } from "node:crypto";
import type { Readable } from "node:stream";

/** What every protocol of the file storage (#179) can do. Paths are absolute on the server and checked before. */
export interface Drive {
  /** null: there is nothing at this path. */
  stat(path: string): Promise<Entry | null>;
  list(path: string): Promise<Entry[]>;
  read(path: string): Promise<Readable>;
  /** Without `replace` an existing file stays as it is and the call fails. */
  write(path: string, source: Readable, bytes: number, replace: boolean): Promise<void>;
  /**
   * New content for a small file that is there. It stays the same file, so its owner and rights do not change; unlike
   * `write` it can break off half way, so the caller checks.
   */
  overwrite(path: string, content: Buffer): Promise<void>;
  makeFolder(path: string): Promise<void>;
  /** Never onto something that is there. */
  move(from: string, to: string): Promise<void>;
  /** A folder only when it is empty. */
  remove(path: string, folder: boolean): Promise<void>;
  close(): void;
}

export interface Entry {
  name: string;
  folder: boolean;
  bytes: number | null;
  /** ISO date, as far as the server says it. */
  modified: string | null;
}

export const PROTOCOLS = ["sftp", "ftps", "ftps_implicit", "ftp", "webdav", "nfs"] as const;
export type Protocol = (typeof PROTOCOLS)[number];

/** Where and how to sign in, read from the settings of one connection. */
export interface Target {
  protocol: Protocol;
  host: string;
  port: number;
  /** WebDAV only: `http` or `https`, and the path of the address. */
  scheme: "http" | "https";
  basePath: string;
  /** The start folder, absolute; nothing outside it is reached. */
  root: string;
  /** NFS only: the shared folder of the server, absolute. */
  share: string;
  /** NFS only: who the server takes CustosHome for, and where it says its ports. */
  uid: number;
  gid: number;
  portmap: number;
  user: string;
  password: string;
  privateKey: string;
  /** The key (SFTP) or certificate (TLS) the admin vouches for; empty: none named. */
  fingerprint: string;
}

/** Why something did not work, in words for the assistant and the person. Never holds a password or an answer. */
export class StorageError extends Error {}

/** The server does not take the user. Some protocols say so only with the first request. */
export class SignInError extends StorageError {}

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "ETIMEDOUT",
]);

/** Whether the connection itself failed, not only what was asked of the server. */
export const notReached = (error: unknown): boolean =>
  error instanceof SignInError ||
  NETWORK_CODES.has(String((error as { code?: unknown } | null)?.code ?? ""));

/** Nobody moves for this long: the server counts as gone. */
export const IDLE_MS = 30_000;
export const CONNECT_MS = 15_000;

/** A path of the server as its folder and the name in it. */
export function split(path: string): { folder: string; name: string } {
  const at = path.lastIndexOf("/");
  return { folder: path.slice(0, at) || "/", name: path.slice(at + 1) };
}

/** A name of its own in the folder of `path`, for a file that is still on its way. */
export const partName = (path: string) =>
  `${split(path).folder.replace(/\/$/u, "")}/.custoshome-${randomBytes(8).toString("hex")}.part`;

/** The reason of a failure by its code; the message of a server is never passed on. */
export function reasonOf(error: unknown): string {
  if (error instanceof StorageError) return error.message;
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  if (code === "ECONNREFUSED") return "Nobody answers at this address and port (ECONNREFUSED).";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return `The name of the server is unknown (${code}).`;
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "ETIMEDOUT")
    return `The server cannot be reached (${code}).`;
  if (code === "ECONNRESET" || code === "EPIPE")
    return `The server ended the connection (${code}).`;
  return `It did not work${/^[A-Z0-9_]{2,40}$/u.test(code) ? ` (${code})` : ""}.`;
}
