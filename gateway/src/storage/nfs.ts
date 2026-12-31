import { randomInt } from "node:crypto";
import { type Socket, connect } from "node:net";
import { Readable } from "node:stream";
import {
  CONNECT_MS,
  type Drive,
  type Entry,
  IDLE_MS,
  StorageError,
  type Target,
  partName,
  split,
} from "./types.ts";

/**
 * NFS version 3 (RFC 1813) over TCP, with the port mapper and the mount protocol before it. There is no sign-in: the
 * server trusts the address of CustosHome and the numbers of user and group, and nothing is encrypted. Links are not
 * followed, so none leads out of the start folder.
 */

const PORTMAP = 100000;
const NFS = 100003;
const MOUNT = 100005;
const PROC = {
  getattr: 1,
  setattr: 2,
  lookup: 3,
  read: 6,
  write: 7,
  create: 8,
  mkdir: 9,
  remove: 12,
  rmdir: 13,
  rename: 14,
  link: 15,
  list: 17,
  fsinfo: 19,
  commit: 21,
} as const;
const FOLDER = 2;
const LINK = 5;
const CHUNK = 1024 * 1024;
const MESSAGE_MAX = 4 * 1024 * 1024;

const REASONS: Record<number, string> = {
  1: "The server does not allow this for the user.",
  2: "There is no such file or folder.",
  13: "The server does not allow this for the user.",
  17: "There is something of this name already.",
  20: "This is a file, not a folder.",
  21: "This is a folder, not a file.",
  27: "The file is too large for the server.",
  28: "There is no room left on the server.",
  30: "The share is read-only.",
  63: "The name is too long for the server.",
  66: "The folder is not empty.",
  69: "There is no room left on the server.",
};
const MOUNT_REASONS: Record<number, string> = {
  2: "The server does not share this folder over NFS.",
  20: "The server does not share this folder over NFS.",
  13:
    "The server does not let CustosHome mount this folder. Is it shared there? Allow the address of CustosHome for it, " +
    'and ports above 1024 (on Linux "insecure" in /etc/exports).',
};
MOUNT_REASONS[1] = MOUNT_REASONS[13]!;

class NfsError extends StorageError {
  readonly status: number;
  constructor(status: number) {
    super(REASONS[status] ?? `The server refused (NFS ${status}).`);
    this.status = status;
  }
}

const u32 = (...numbers: number[]) => {
  const out = Buffer.alloc(numbers.length * 4);
  numbers.forEach((n, i) => out.writeUInt32BE(n, i * 4));
  return out;
};
const u64 = (n: bigint) => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(n);
  return out;
};
const opaque = (data: Buffer) =>
  Buffer.concat([u32(data.length), data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
const text = (s: string) => opaque(Buffer.from(s, "utf8"));

/** Reads an answer piece by piece; one that ends too early is an error. */
class Reader {
  private readonly data: Buffer;
  private at = 0;
  constructor(data: Buffer) {
    this.data = data;
  }
  bytes(n: number): Buffer {
    if (this.at + n > this.data.length)
      throw new StorageError("The server sent an answer that cannot be read.");
    return this.data.subarray(this.at, (this.at += n));
  }
  u32 = () => this.bytes(4).readUInt32BE(0);
  u64 = () => this.bytes(8).readBigUInt64BE(0);
  opaque(): Buffer {
    const n = this.u32();
    const out = this.bytes(n);
    this.bytes((4 - (n % 4)) % 4);
    return out;
  }
  attributes(): Attributes {
    const type = this.u32();
    const mode = this.u32();
    this.bytes(12);
    const bytes = Number(this.u64());
    this.bytes(8 + 8 + 8 + 8 + 8);
    const modified = this.u32() * 1000;
    this.bytes(4 + 8);
    return { type, mode, bytes, modified: modified ? new Date(modified).toISOString() : null };
  }
  maybeAttributes = () => (this.u32() ? this.attributes() : null);
  /** What a folder was before and after a change; not needed. */
  change() {
    if (this.u32()) this.bytes(24);
    this.maybeAttributes();
  }
}

interface Attributes {
  type: number;
  mode: number;
  bytes: number;
  modified: string | null;
}
interface Node {
  handle: Buffer;
  is: Attributes;
}

/** From a port below 1024 if the system allows it: many servers accept nothing else. */
async function dial(host: string, port: number): Promise<Socket> {
  const attempt = (localPort?: number) =>
    new Promise<Socket>((done, failed) => {
      const socket = connect({ host, port, ...(localPort ? { localPort } : {}) });
      socket.setTimeout(CONNECT_MS, () =>
        socket.destroy(new StorageError("The server did not answer in time.")),
      );
      socket.once("error", failed);
      socket.once("connect", () => {
        socket.off("error", failed);
        socket.setNoDelay(true);
        done(socket);
      });
    });
  for (let tries = 0; tries < 5; tries++)
    try {
      return await attempt(randomInt(600, 1024));
    } catch (error) {
      const code = String((error as { code?: unknown }).code);
      if (code === "EACCES" || code === "EPERM") break;
      if (code !== "EADDRINUSE" && code !== "EADDRNOTAVAIL") throw error;
    }
  return attempt();
}

/** Remote calls (RFC 5531) on one connection, one at a time. */
class Calls {
  private readonly socket: Socket;
  private readonly credentials: Buffer;
  private buffer = Buffer.alloc(0);
  private pending: Buffer[] = [];
  private held = 0;
  /** So many bytes are worth a look. */
  private need = 4;
  private parts: Buffer[] = [];
  private waiting: { id: number; done: (r: Reader) => void; failed: (e: unknown) => void } | null =
    null;
  private id = randomInt(1, 0x7fffffff);
  private turn: Promise<unknown> = Promise.resolve();
  private broken: unknown = null;

  constructor(socket: Socket, uid: number, gid: number) {
    this.socket = socket;
    this.credentials = Buffer.concat([
      u32(1),
      opaque(Buffer.concat([u32(0), text("custoshome"), u32(uid, gid, 0)])),
      u32(0, 0),
    ]);
    socket.setTimeout(IDLE_MS);
    socket.on("data", (part: Buffer) => this.take(part));
    socket.on("error", (e) => this.fail(e));
    socket.on("close", () => this.fail(new StorageError("The server ended the connection.")));
  }

  private fail(error: unknown) {
    this.broken ??= error;
    this.waiting?.failed(this.broken);
    this.waiting = null;
    this.socket.destroy();
  }

  private take(part: Buffer) {
    this.pending.push(part);
    this.held += part.length;
    // Put together only when a whole piece is there, so that a large answer is not copied again and again.
    const known = this.buffer.length + this.held;
    if (this.need > known) return;
    this.buffer = Buffer.concat([this.buffer, ...this.pending]);
    this.pending = [];
    this.held = 0;
    try {
      while (this.buffer.length >= 4) {
        const mark = this.buffer.readUInt32BE(0);
        const length = mark & 0x7fffffff;
        if (length > MESSAGE_MAX) throw new StorageError("The server answers no NFS here.");
        this.need = length + 4;
        if (this.buffer.length < this.need) return;
        this.parts.push(this.buffer.subarray(4, length + 4));
        this.buffer = this.buffer.subarray(length + 4);
        this.need = 4;
        if (mark >>> 31) {
          const whole = this.parts.length === 1 ? this.parts[0]! : Buffer.concat(this.parts);
          this.parts = [];
          this.answer(new Reader(whole));
        }
      }
    } catch (error) {
      this.fail(error);
    }
  }
  private answer(r: Reader) {
    const id = r.u32();
    if (!this.waiting || id !== this.waiting.id) return;
    const { done, failed } = this.waiting;
    this.waiting = null;
    if (r.u32() !== 1) throw new StorageError("The server answers no NFS here.");
    if (r.u32())
      return failed(
        new StorageError("The server wants another sign-in (Kerberos), which is not supported."),
      );
    r.u32();
    r.opaque();
    const status = r.u32();
    if (status === 1 || status === 2)
      return failed(new StorageError("The server does not offer NFS version 3."));
    if (status) return failed(new StorageError(`The server did not understand (RPC ${status}).`));
    done(r);
  }

  ask(program: number, version: number, proc: number, ...body: Buffer[]): Promise<Reader> {
    const work = this.turn.then(
      () =>
        new Promise<Reader>((done, failed) => {
          if (this.broken) return failed(this.broken);
          this.id = (this.id + 1) >>> 0;
          this.waiting = { id: this.id, done, failed };
          const call = Buffer.concat([
            u32(this.id, 0, 2, program, version, proc),
            this.credentials,
            ...body,
          ]);
          this.socket.write(u32((0x80000000 | call.length) >>> 0));
          this.socket.write(call);
        }),
    );
    this.turn = work.catch(() => {});
    return work;
  }

  end() {
    this.broken ??= new StorageError("The connection is closed.");
    this.socket.destroy();
  }
}

/** The handle of the shared folder. */
async function mount(target: Target): Promise<{ root: Buffer; port: number }> {
  const on = async <T>(port: number, work: (calls: Calls) => Promise<T>) => {
    const calls = new Calls(await dial(target.host, port), target.uid, target.gid);
    try {
      return await work(calls);
    } finally {
      calls.end();
    }
  };
  const [mountPort, nfsPort] = await on(target.portmap, async (calls) => {
    const find = async (program: number) =>
      (await calls.ask(PORTMAP, 2, 3, u32(program, 3, 6, 0))).u32();
    return [await find(MOUNT), await find(NFS)];
  });
  if (!mountPort) throw new StorageError("The server does not offer NFS version 3.");
  const root = await on(mountPort, async (calls) => {
    const r = await calls.ask(MOUNT, 3, 1, text(target.share));
    const status = r.u32();
    if (status)
      throw new StorageError(MOUNT_REASONS[status] ?? `The server refused (mount ${status}).`);
    const handle = Buffer.from(r.opaque());
    // The server keeps a list of who mounts what; this one is off it again at once.
    await calls.ask(MOUNT, 3, 3, text(target.share)).catch(() => {});
    return handle;
  });
  return { root, port: nfsPort || target.port };
}

export async function openNfs(target: Target): Promise<Drive> {
  const { root, port } = await mount(target);
  const calls = new Calls(await dial(target.host, port), target.uid, target.gid);
  const ask = async (proc: number, ...body: Buffer[]) => {
    const r = await calls.ask(NFS, 3, proc, ...body);
    const status = r.u32();
    if (status) throw new NfsError(status);
    return r;
  };
  const attributes = async (handle: Buffer) =>
    (await ask(PROC.getattr, opaque(handle))).attributes();
  const lookup = async (folder: Buffer, name: string): Promise<Node> => {
    const r = await ask(PROC.lookup, opaque(folder), text(name));
    const handle = Buffer.from(r.opaque());
    return { handle, is: r.maybeAttributes() ?? (await attributes(handle)) };
  };
  /** Step by step from the shared folder, so that no link on the way is followed. */
  const walk = async (path: string): Promise<Node> => {
    let node: Node = { handle: root, is: { type: FOLDER, mode: 0, bytes: 0, modified: null } };
    for (const name of path.split("/").filter(Boolean)) {
      if (node.is.type === LINK) throw new StorageError("Links are not followed over NFS.");
      node = await lookup(node.handle, name);
    }
    return node;
  };
  const folderOf = async (path: string) => {
    const { folder, name } = split(path);
    const node = await walk(folder);
    if (node.is.type === LINK) throw new StorageError("Links are not followed over NFS.");
    return { folder: node.handle, name };
  };
  const find = async (path: string): Promise<Node | null> => {
    try {
      return await walk(path);
    } catch (error) {
      if (error instanceof NfsError && error.status === 2) return null;
      throw error;
    }
  };
  const entry = (name: string, is: Attributes): Entry => ({
    name,
    folder: is.type === FOLDER,
    bytes: is.type === FOLDER ? null : is.bytes,
    modified: is.modified,
  });
  /** Only the rights are set; owner, size and times are for the server. */
  const made = (mode: number) => u32(1, mode, 0, 0, 0, 0, 0);
  const free = async (path: string) => {
    if (await find(path)) throw new StorageError("There is something of this name already.");
  };
  const list = async (path: string) => {
    const { handle, is } = await walk(path);
    if (is.type === LINK) throw new StorageError("Links are not followed over NFS.");
    const out: Entry[] = [];
    const bare: string[] = [];
    let cookie = 0n;
    let verifier: Buffer = Buffer.alloc(8);
    for (;;) {
      const r = await ask(
        PROC.list,
        opaque(handle),
        u64(cookie),
        verifier,
        u32(16 * 1024, 64 * 1024),
      );
      r.maybeAttributes();
      verifier = Buffer.from(r.bytes(8));
      const before = cookie;
      while (r.u32()) {
        r.u64();
        const name = r.opaque().toString("utf8");
        cookie = r.u64();
        const known = r.maybeAttributes();
        if (r.u32()) r.opaque();
        if (name === "." || name === "..") continue;
        // Some servers leave the details out for what is mounted elsewhere.
        if (!known) bare.push(name);
        else out.push(entry(name, known));
      }
      if (r.u32() || cookie === before) break;
    }
    for (const name of bare) out.push(entry(name, (await lookup(handle, name)).is));
    return out;
  };

  let readMax = CHUNK;
  let writeMax = CHUNK;
  try {
    const r = await ask(PROC.fsinfo, opaque(root));
    r.maybeAttributes();
    const [mostRead, , , mostWrite] = [r.u32(), r.u32(), r.u32(), r.u32()];
    readMax = Math.min(CHUNK, mostRead || 32768);
    writeMax = Math.min(CHUNK, mostWrite || 32768);
  } catch (error) {
    calls.end();
    throw error;
  }

  return {
    stat: async (path) => {
      const node = await find(path);
      return node && entry(split(path).name, node.is);
    },
    list,
    read: async (path) => {
      const { handle, is } = await walk(path);
      if (is.type === LINK) throw new StorageError("Links are not followed over NFS.");
      if (is.type === FOLDER) throw new NfsError(21);
      const parts = async function* () {
        for (let at = 0n; ;) {
          const r = await ask(PROC.read, opaque(handle), u64(at), u32(readMax));
          r.maybeAttributes();
          r.u32();
          const last = r.u32();
          const data = r.opaque();
          if (data.length) yield data;
          at += BigInt(data.length);
          if (last) return;
          if (!data.length) throw new StorageError("The file did not arrive whole.");
        }
      };
      return Readable.from(parts(), { objectMode: false });
    },
    write: async (path, source, _bytes, replace) => {
      const { folder, name } = await folderOf(path);
      const before = await find(path);
      if (before && !replace) throw new StorageError("There is a file of this name already.");
      // Whole or not at all: under a name of its own first.
      const part = split(partName(path)).name;
      const c = await ask(
        PROC.create,
        opaque(folder),
        text(part),
        // Fails when there is one; who may read the old file may read the new one.
        u32(1),
        made(before ? before.is.mode & 0o777 : 0o644),
      );
      try {
        const handle = c.u32() ? Buffer.from(c.opaque()) : (await lookup(folder, part)).handle;
        let at = 0n;
        let boot: Buffer | null = null;
        const same = (verifier: Buffer) => {
          if (boot && !boot.equals(verifier))
            throw new StorageError("The server started again in between; try once more.");
          boot = Buffer.from(verifier);
        };
        for await (const chunk of source) {
          const data = Buffer.from(chunk as Buffer);
          for (let i = 0; i < data.length;) {
            const piece = data.subarray(i, i + writeMax);
            const r = await ask(
              PROC.write,
              opaque(handle),
              u64(at),
              u32(piece.length, 0),
              opaque(piece),
            );
            r.change();
            const n = r.u32();
            r.u32();
            same(r.bytes(8));
            if (!n) throw new StorageError("The file did not arrive whole.");
            i += n;
            at += BigInt(n);
          }
        }
        const r = await ask(PROC.commit, opaque(handle), u64(0n), u32(0));
        r.change();
        same(r.bytes(8));
        const rename = () =>
          ask(PROC.rename, opaque(folder), text(part), opaque(folder), text(name));
        if (before) return void (await rename());
        try {
          // A second name never lands on a file that is there, a rename does.
          await ask(PROC.link, opaque(handle), opaque(folder), text(name));
        } catch (error) {
          if (error instanceof NfsError && error.status === 17)
            throw new StorageError("There is a file of this name already.");
          await free(path);
          return void (await rename());
        }
        await ask(PROC.remove, opaque(folder), text(part));
      } catch (error) {
        await ask(PROC.remove, opaque(folder), text(part)).catch(() => {});
        throw error;
      }
    },
    overwrite: async (path, content) => {
      const { handle, is } = await walk(path);
      if (is.type === LINK) throw new StorageError("Links are not followed over NFS.");
      for (let at = 0; at < content.length;) {
        const piece = content.subarray(at, at + writeMax);
        // 2: on the disk before the server answers.
        const r = await ask(
          PROC.write,
          opaque(handle),
          u64(BigInt(at)),
          u32(piece.length, 2),
          opaque(piece),
        );
        r.change();
        const n = r.u32();
        if (!n) throw new StorageError("The file did not arrive whole.");
        at += n;
      }
      // Only the size: no rights, no owner, no times, no condition.
      await ask(
        PROC.setattr,
        opaque(handle),
        u32(0, 0, 0, 1),
        u64(BigInt(content.length)),
        u32(0, 0, 0),
      );
    },
    makeFolder: async (path) => {
      const { folder, name } = await folderOf(path);
      await ask(PROC.mkdir, opaque(folder), text(name), made(0o755));
    },
    move: async (from, to) => {
      const old = await folderOf(from);
      const next = await folderOf(to);
      await free(to);
      await ask(
        PROC.rename,
        opaque(old.folder),
        text(old.name),
        opaque(next.folder),
        text(next.name),
      );
    },
    remove: async (path, folder) => {
      const at = await folderOf(path);
      await ask(folder ? PROC.rmdir : PROC.remove, opaque(at.folder), text(at.name));
    },
    close: () => calls.end(),
  };
}
