import { type IncomingMessage, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import type { ConnectionOptions } from "node:tls";
import { XMLParser } from "fast-xml-parser";
import { isUntrusted, lookAt, pinnedTo, publicOnly, untrusted } from "./certificate.ts";
import {
  type Drive,
  type Entry,
  IDLE_MS,
  SignInError,
  StorageError,
  type Target,
} from "./types.ts";

/** Largest list of a folder CustosHome reads. */
const LIST_MAX = 20 * 1024 * 1024;
const WANTED =
  '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/>' +
  "<getlastmodified/></prop></propfind>";

const LISTS = new Set(["response", "propstat"]);
const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) => LISTS.has(name),
});

interface Found extends Entry {
  /** Decoded, without the slash at the end. */
  path: string;
}

/** The answer to PROPFIND. */
export function readMultistatus(xml: string): Found[] {
  let tree: { multistatus?: { response?: Record<string, unknown>[] } | "" };
  try {
    tree = parser.parse(xml) as typeof tree;
  } catch {
    tree = {};
  }
  if (tree.multistatus === undefined)
    throw new StorageError("This is no WebDAV address: the server answers something else.");
  const out: Found[] = [];
  for (const r of (tree.multistatus || {}).response ?? []) {
    if (typeof r.href !== "string") continue;
    let path: string;
    try {
      path = decodeURIComponent(new URL(r.href.trim(), "http://x/").pathname).replace(/\/+$/u, "");
    } catch {
      continue;
    }
    const stats = (r.propstat ?? []) as { status?: string; prop?: Record<string, unknown> }[];
    const prop = (stats.find((p) => !p.status || / 200\b/u.test(p.status)) ?? {}).prop ?? {};
    const type = prop.resourcetype;
    const folder = !!type && typeof type === "object" && Object.hasOwn(type, "collection");
    const at = Date.parse(String(prop.getlastmodified ?? ""));
    const bytes = /^\d+$/u.test(String(prop.getcontentlength ?? ""))
      ? Number(prop.getcontentlength)
      : null;
    out.push({
      path,
      name: path.split("/").at(-1) ?? "",
      folder,
      bytes: folder ? null : bytes,
      modified: Number.isNaN(at) ? null : new Date(at).toISOString(),
    });
  }
  return out;
}

/** Servers encode the same path in different ways. */
const same = (a: string, b: string) => {
  try {
    return decodeURIComponent(a) === decodeURIComponent(b);
  } catch {
    return false;
  }
};

const encoded = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** WebDAV over https, or http where the address says so. Signs in with Basic; follows no redirect to another host. */
export async function openWebdav(target: Target): Promise<Drive> {
  const tls: ConnectionOptions =
    target.scheme === "https" && target.fingerprint
      ? pinnedTo(await lookAt(target), target)
      : publicOnly(target);
  const authorization = `Basic ${Buffer.from(`${target.user}:${target.password}`).toString("base64")}`;
  const host = target.host.includes(":") ? `[${target.host}]` : target.host;
  // Without the usual port, as in the header Host: some servers compare the two as text.
  const { origin } = new URL(`${target.scheme}://${host}:${target.port}`);
  const open = new Set<IncomingMessage>();
  /** The path on the server as it is sent. */
  const onServer = (path: string) =>
    encoded(`${target.basePath}${path === "/" ? "" : path}`) || "/";

  const send = (
    method: string,
    path: string,
    headers: Record<string, string> = {},
    body?: string | Readable,
  ) =>
    new Promise<IncomingMessage>((done, failed) => {
      const go = target.scheme === "https" ? httpsRequest : httpRequest;
      const req = go(
        {
          host: target.host,
          port: target.port,
          method,
          path,
          headers: { ...(target.user ? { authorization } : {}), ...headers },
          agent: false,
          ...(target.scheme === "https" ? tls : {}),
        },
        (res) => {
          open.add(res);
          res.on("close", () => open.delete(res));
          done(res);
        },
      );
      req.setTimeout(IDLE_MS, () =>
        req.destroy(new StorageError("The server did not answer in time.")),
      );
      req.on("error", failed);
      if (body instanceof Readable) {
        body.on("error", (error) => req.destroy(error));
        body.pipe(req);
      } else req.end(body);
    }).catch(async (error: unknown) => {
      if (target.scheme === "https" && !target.fingerprint && isUntrusted(error))
        throw untrusted(await lookAt(target));
      throw error;
    });

  const textOf = async (res: IncomingMessage) => {
    const parts: Buffer[] = [];
    let bytes = 0;
    for await (const part of res) {
      bytes += (part as Buffer).length;
      if (bytes > LIST_MAX) {
        res.destroy();
        throw new StorageError("The folder has too many entries.");
      }
      parts.push(part as Buffer);
    }
    return Buffer.concat(parts).toString("utf8");
  };
  const refused = (res: IncomingMessage): StorageError => {
    res.resume();
    const status = res.statusCode ?? 0;
    if (status === 401)
      return new SignInError(
        /basic/iu.test(res.headers["www-authenticate"] ?? "basic")
          ? "The server did not accept the user or password (401)."
          : "The server wants another way to sign in than Basic (401).",
      );
    if (status === 403) return new StorageError("The user may not do this on the server (403).");
    if (status === 404) return new StorageError("There is no such file or folder (404).");
    if (status === 409) return new StorageError("The folder above it is not there (409).");
    if (status === 412) return new StorageError("There is something of this name already (412).");
    if (status === 423) return new StorageError("The file is locked on the server (423).");
    if (status === 413) return new StorageError("The file is too large for the server (413).");
    if (status === 507) return new StorageError("There is no room left on the server (507).");
    if (status >= 300 && status < 400)
      return new StorageError(`The server points to another address (${status}); enter that one.`);
    if (status === 405 || status === 501)
      return new StorageError(`The server does not allow this here (${status}). Is it WebDAV?`);
    return new StorageError(`The server answered ${status}.`);
  };
  /** For requests whose answer says nothing but whether it worked. */
  const change = async (...given: Parameters<typeof send>) => {
    const res = await send(...given);
    // 207: some part of it failed.
    if ((res.statusCode ?? 0) >= 300 || res.statusCode === 207) throw refused(res);
    res.resume();
  };

  const look = async (path: string, depth: "0" | "1"): Promise<Found[] | null> => {
    const ask = (at: string) =>
      send(
        "PROPFIND",
        at,
        {
          depth,
          "content-type": "application/xml; charset=utf-8",
          "content-length": String(Buffer.byteLength(WANTED)),
        },
        WANTED,
      );
    const at = onServer(path);
    let res = await ask(depth === "1" ? `${at.replace(/\/$/u, "")}/` : at);
    const to = res.headers.location;
    if (
      [301, 302, 307, 308].includes(res.statusCode ?? 0) &&
      to &&
      URL.canParse(to, origin) &&
      same(new URL(to, origin).pathname, `${at}/`)
    ) {
      // Only the slash at the end was missing.
      res.resume();
      res = await ask(`${at}/`);
    }
    if (res.statusCode === 404) {
      res.resume();
      return null;
    }
    if (res.statusCode !== 207) throw refused(res);
    return readMultistatus(await textOf(res));
  };
  const stat = async (path: string) => (await look(path, "0"))?.[0] ?? null;
  const list = async (path: string): Promise<Found[]> => {
    const found = await look(path, "1");
    if (!found) throw new StorageError("There is no such folder (404).");
    // The folder itself is the one highest up; a proxy may have changed the part before it.
    const depth = (f: Found) => f.path.split("/").length;
    const top = Math.min(...found.map(depth));
    return found.filter((f) => depth(f) === top + 1);
  };

  return {
    stat,
    list,
    read: async (path) => {
      const res = await send("GET", onServer(path));
      if (res.statusCode !== 200) throw refused(res);
      return res;
    },
    write: async (path, source, bytes, replace) => {
      // Not every server knows If-None-Match.
      if (!replace && (await stat(path)))
        throw new StorageError("There is a file of this name already.");
      await change(
        "PUT",
        onServer(path),
        {
          "content-type": "application/octet-stream",
          "content-length": String(bytes),
          ...(replace ? {} : { "if-none-match": "*" }),
        },
        source,
      );
    },
    // The server decides whether it stays the same file.
    overwrite: (path, content) =>
      change(
        "PUT",
        onServer(path),
        {
          "content-type": "application/octet-stream",
          "content-length": String(content.length),
        },
        Readable.from([content]),
      ),
    makeFolder: (path) => change("MKCOL", `${onServer(path)}/`),
    move: async (from, to) => {
      const folder = (await stat(from))?.folder ? "/" : "";
      await change("MOVE", `${onServer(from)}${folder}`, {
        destination: `${origin}${onServer(to)}${folder}`,
        overwrite: "F",
      });
    },
    remove: async (path, folder) => {
      // DELETE takes a folder with everything in it.
      if (folder && (await list(path)).length) throw new StorageError("The folder is not empty.");
      await change("DELETE", `${onServer(path)}${folder ? "/" : ""}`);
    },
    close: () => {
      for (const res of open) res.destroy();
    },
  };
}
