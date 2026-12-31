import { PROTOCOLS, type Protocol, StorageError, type Target } from "./types.ts";

const PORTS: Record<Protocol, number> = {
  sftp: 22,
  ftps: 21,
  ftps_implicit: 990,
  ftp: 21,
  webdav: 443,
  smb: 445,
  nfs: 2049,
};

/**
 * A path below the start folder as its parts: `Invoices/2026/a.pdf`. A leading `/` means the start folder too. Refuses
 * whatever could lead out of it (`..`, a backslash for Windows servers) or into a command (line breaks).
 */
export function partsOf(path: unknown): string[] {
  if (typeof path !== "string" || path.length > 1000)
    throw new StorageError("The path is missing or too long.");
  if (/[\p{Cc}\\\u2028\u2029]/u.test(path))
    throw new StorageError("The path has a character that is not allowed.");
  const parts = path.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.includes(".."))
    throw new StorageError('The path must not contain "..": only the start folder is reached.');
  return parts;
}

const text = (x: unknown) => (typeof x === "string" ? x.trim() : "");

/**
 * A private key as it was pasted: a field of one line takes the line breaks away, so they are put back.
 */
export function plainKey(pasted: string): string {
  const m =
    /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/u.exec(pasted) ?? undefined;
  if (!m) return pasted.trim();
  // Headers such as `Proc-Type: 4,ENCRYPTED` need their own lines; without breaks they cannot be told apart.
  if (m[2]!.includes(":")) return `${m[0]}\n`;
  const body = m[2]!.replace(/\s+/gu, "").match(/.{1,70}/gu) ?? [];
  return [`-----BEGIN ${m[1]}-----`, ...body, `-----END ${m[1]}-----`, ""].join("\n");
}

const MISSING = {
  smb: "The name of the share is missing.",
  nfs: "The shared folder is missing.",
};

/** The share of SMB (a name) or NFS (a folder of the server). */
function shareOf(protocol: Protocol, value: string): string {
  if (protocol !== "smb" && protocol !== "nfs") return "";
  if (!value) throw new StorageError(MISSING[protocol]);
  if (protocol === "nfs") return `/${partsOf(value).join("/")}`;
  // As Windows writes it, or only the name.
  const name = value.replace(/^\\\\[^\\]+\\/u, "");
  if (!/^[^\p{Cc}\\/:*?"<>|]{1,80}$/u.test(name))
    throw new StorageError("The share is only its name; write the folder into its own field.");
  return name;
}

/** A number of a user or a group (NFS); 1000 is the first person on most servers. */
function idOf(value: unknown): number {
  if (value === undefined || value === null || value === "") return 1000;
  const id = Number(value);
  if (!Number.isInteger(id) || id < 0 || id > 0xfffffffe)
    throw new StorageError("The numbers of user and group are whole numbers, such as 1000.");
  return id;
}

/**
 * The settings of a connection; null while it is not set up. Throws a `StorageError` when something is wrong.
 * `allowed`: the protocols of the package; the first one counts when the settings name none.
 */
export function targetOf(
  values: Readonly<Record<string, unknown>>,
  allowed: readonly Protocol[] = PROTOCOLS,
): Target | null {
  const server = text(values.server);
  if (!server) return null;
  const protocol = (text(values.protocol) || allowed[0]) as Protocol;
  if (!allowed.includes(protocol)) throw new StorageError("The protocol is unknown.");
  const root = `/${partsOf(text(values.folder)).join("/")}`;
  const more = {
    protocol,
    root,
    share: shareOf(protocol, text(values.share)),
    uid: protocol === "nfs" ? idOf(values.uid) : 0,
    gid: protocol === "nfs" ? idOf(values.gid) : 0,
    portmap: 111,
    user: text(values.user),
    password: typeof values.password === "string" ? values.password : "",
    privateKey: plainKey(text(values.private_key)),
    fingerprint: text(values.fingerprint),
  };
  if (/[\r\n]/u.test(more.user + more.password))
    throw new StorageError("The user or the password has a line break.");
  const wrong = new StorageError(
    protocol === "webdav"
      ? "The server is no web address: write it like https://nas.home.example:5006/dav."
      : `The server is no address: write it like 192.168.1.20 or nas.home.example:${PORTS[protocol]}.`,
  );
  const given = /^[a-z][a-z0-9+.-]*:\/\//iu.test(server)
    ? server
    : `${protocol === "webdav" ? "https" : protocol}://${server}`;
  // `new URL` reads host and port of an unknown scheme only loosely, so every one is read as http.
  const scheme = given.slice(0, given.indexOf(":")).toLowerCase();
  const rest = given.slice(given.indexOf("://"));
  if (!URL.canParse(`http${rest}`)) throw wrong;
  const url = new URL(protocol === "webdav" ? given : `http${rest}`);
  const known = protocol === "webdav" ? ["http", "https"] : ["sftp", "ssh", "ftp", "ftps"];
  known.push(protocol);
  if (!known.includes(scheme) || !url.hostname || url.username || url.password) throw wrong;
  if (url.search || url.hash) throw wrong;
  if (protocol !== "webdav" && url.pathname !== "/")
    throw new StorageError("Write the folder into its own field, not behind the server.");
  // `http:` drops its own port 80 from the address.
  const typed = /:(\d{1,5})(?:\/|$)/u.exec(rest.slice(3).replace(/^\[[^\]]*\]/u, ""))?.[1];
  const port = typed
    ? Number(typed)
    : scheme === "http" && protocol === "webdav"
      ? 80
      : PORTS[protocol];
  let basePath = "";
  try {
    basePath = protocol === "webdav" ? partsOf(decodeURIComponent(url.pathname)).join("/") : "";
  } catch {
    throw wrong;
  }
  if (
    more.fingerprint &&
    (["ftp", "smb", "nfs"].includes(protocol) || (protocol === "webdav" && scheme === "http"))
  )
    throw new StorageError(
      "A fingerprint needs an encrypted connection: SFTP, FTPS or an address with https.",
    );
  return {
    ...more,
    host: url.hostname.replace(/^\[|\]$/gu, ""),
    port,
    scheme: scheme === "http" ? "http" : "https",
    basePath: basePath && `/${basePath}`,
  };
}
