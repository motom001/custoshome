import type { Readable } from "node:stream";

/** What every protocol of the file storage (#179) can do. Paths are absolute on the server and checked before. */
export interface Drive {
  /** null: there is nothing at this path. */
  stat(path: string): Promise<Entry | null>;
  list(path: string): Promise<Entry[]>;
  read(path: string): Promise<Readable>;
  /** Without `replace` an existing file stays as it is and the call fails. */
  write(path: string, source: Readable, bytes: number, replace: boolean): Promise<void>;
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

export const PROTOCOLS = ["sftp", "ftps", "ftps_implicit", "ftp", "webdav"] as const;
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
  user: string;
  password: string;
  privateKey: string;
  /** The key (SFTP) or certificate (TLS) the admin vouches for; empty: none named. */
  fingerprint: string;
}

/** Why something did not work, in words for the assistant and the person. Never holds a password or an answer. */
export class StorageError extends Error {}

/** Nobody moves for this long: the server counts as gone. */
export const IDLE_MS = 30_000;
export const CONNECT_MS = 15_000;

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
