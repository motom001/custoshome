import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { type Socket, connect } from "node:net";
import { Readable } from "node:stream";
import {
  answer,
  cmac,
  derive,
  hello,
  readChallenge,
  sha512,
  unwrap,
  wrapFirst,
  wrapNext,
} from "./ntlm.ts";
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
 * Windows shares: SMB 2.1 to 3.1.1 (MS-SMB2), as Windows and Samba (every NAS) speak it. The libraries for Node either
 * fail with Samba or carry old cryptography, so CustosHome speaks the few commands it needs itself.
 *
 * Every message is signed, and encrypted when the server can (SMB 3); an unsigned answer is refused, and so is a
 * sign-in as guest, which has no key to sign with. SMB 1 is not spoken. Links are followed by the server, as it does it.
 */

const COMMAND = {
  negotiate: 0,
  session: 1,
  tree: 3,
  create: 5,
  close: 6,
  read: 8,
  write: 9,
  list: 14,
  set: 17,
} as const;
const MAGIC = 0x424d53fe;
const MAGIC_SEALED = 0x424d53fd;
const SIGNED = 8;
const PENDING = 0x103;
const MORE = 0xc0000016;
const NO_MORE_FILES = 0x80000006;
const NOT_FOUND = [0xc0000034, 0xc000003a, 0xc000000f];
const COLLISION = 0xc0000035;
const CHUNK = 1024 * 1024;
const CREDIT = 65536;
/** The largest message that is taken: a chunk and its head. */
const MESSAGE_MAX = 9 * 1024 * 1024;

const ACCESS = { list: 0x81, read: 0x81, look: 0x80, write: 0x182, delete: 0x10080 } as const;
const SHARE_ALL = 7;
const OPEN = 1;
const CREATE = 2;
const FOLDER = 1;
const FILE = 0x40;
const IS_FOLDER = 0x10;

const REASONS: Record<number, string> = {
  0xc0000022: "The server does not allow this for the user.",
  0xc000006d: "The server did not accept the user and the password.",
  0xc000006a: "The server did not accept the user and the password.",
  0xc0000064: "The server did not accept the user and the password.",
  0xc000006e: "The server does not let this user in from here.",
  0xc000015b: "The server does not let this user in from here.",
  0xc0000071: "The password of the user has expired.",
  0xc0000224: "The user has to change the password on the server first.",
  0xc0000072: "The user is switched off on the server.",
  0xc0000234: "The user is locked on the server after too many tries.",
  0xc00000cc: "There is no share of this name on the server.",
  0xc00000ca: "This share holds no files.",
  0xc0000035: "There is something of this name already.",
  0xc0000043: "The file is in use on the server.",
  0xc0000121: "The server does not allow this for the user.",
  0xc000007f: "There is no room left on the server.",
  0xc0000044: "There is no room left on the server.",
  0xc0000101: "The folder is not empty.",
  0xc00000ba: "This is a folder, not a file.",
  0xc0000103: "This is a file, not a folder.",
  0xc0000033: "The server does not allow this name.",
  0xc00000a2: "The share is read-only.",
  0x8000002d: "This is a link that the server does not follow.",
  0xc0000257: "This folder lies on another server (DFS); set that one up instead.",
};

class SmbError extends StorageError {
  readonly status: number;
  constructor(status: number) {
    super(
      REASONS[status] ??
        (NOT_FOUND.includes(status)
          ? "There is no such file or folder."
          : `The server refused (SMB ${status.toString(16).toUpperCase()}).`),
    );
    this.status = status;
  }
}

const utf16 = (text: string) => Buffer.from(text, "utf16le");
/** A time of Windows: steps of 100 ns since 1601. */
const dateOf = (at: bigint) =>
  at > 0n ? new Date(Number(at / 10000n - 11644473600000n)).toISOString() : null;

interface Answer {
  status: number;
  body: Buffer;
  tree: number;
  session: bigint;
  raw: Buffer;
}

/** One connection: frames, signing, encryption, credits. One request at a time. */
class Wire {
  private readonly socket: Socket;
  private buffer: Buffer[] = [];
  private held = 0;
  private waiting: { id: bigint; done: (a: Answer) => void; failed: (e: unknown) => void } | null =
    null;
  private turn: Promise<unknown> = Promise.resolve();
  private next = 0n;
  private broken: unknown = null;
  credits = 1;
  dialect = 0;
  session = 0n;
  tree = 0;
  signingKey: Buffer | null = null;
  /** Set once everything goes out encrypted. */
  seal: { cipher: "aes-128-gcm" | "aes-128-ccm"; out: Buffer; in: Buffer } | null = null;
  private sealed = 0n;
  /** Sees every raw message until the sign-in is over (SMB 3.1.1 mixes them into the keys). */
  saw: ((raw: Buffer) => void) | null = null;

  constructor(socket: Socket) {
    this.socket = socket;
    socket.on("data", (part: Buffer) => this.take(part));
    socket.on("error", (e) => this.fail(e));
    socket.on("close", () => this.fail(new StorageError("The server ended the connection.")));
    socket.on("timeout", () => {
      if (this.waiting) this.fail(new StorageError("The server did not answer in time."));
    });
  }

  private fail(error: unknown) {
    this.broken ??= error;
    this.waiting?.failed(this.broken);
    this.waiting = null;
    this.socket.destroy();
  }

  private take(part: Buffer) {
    this.buffer.push(part);
    this.held += part.length;
    try {
      while (this.held >= 4) {
        let all = this.buffer.length === 1 ? this.buffer[0]! : null;
        if (this.buffer[0]!.length < 4) all = Buffer.concat(this.buffer);
        const length = (all ?? this.buffer[0]!).readUInt32BE(0);
        if (length > MESSAGE_MAX) throw new StorageError("The server answers no SMB here.");
        if (this.held < length + 4) {
          if (all) this.buffer = [all];
          return;
        }
        all ??= Buffer.concat(this.buffer);
        const rest = all.subarray(length + 4);
        this.buffer = rest.length ? [rest] : [];
        this.held = rest.length;
        this.message(all.subarray(4, length + 4));
      }
    } catch (error) {
      this.fail(error);
    }
  }

  private open(sealed: Buffer): Buffer {
    if (!this.seal || sealed.length < 52 + 64)
      throw new StorageError("The server sent an answer that cannot be read.");
    const nonce = sealed.subarray(20, 20 + (this.seal.cipher === "aes-128-gcm" ? 12 : 11));
    const data = sealed.subarray(52);
    const d = createDecipheriv(this.seal.cipher as "aes-128-gcm", this.seal.in, nonce, {
      authTagLength: 16,
    });
    d.setAuthTag(sealed.subarray(4, 20));
    d.setAAD(sealed.subarray(20, 52), { plaintextLength: data.length });
    try {
      const out = d.update(data);
      d.final();
      return out;
    } catch {
      throw new StorageError("An answer of the server was changed on the way.");
    }
  }

  private message(whole: Buffer) {
    if (whole.length < 64) throw new StorageError("The server answers no SMB here.");
    const magic = whole.readUInt32LE(0);
    const wasSealed = magic === MAGIC_SEALED;
    const raw = wasSealed ? this.open(whole) : whole;
    if (raw.readUInt32LE(0) !== MAGIC) throw new StorageError("The server answers no SMB here.");
    const status = raw.readUInt32LE(8);
    const flags = raw.readUInt32LE(16);
    const id = raw.readBigUInt64LE(24);
    // Not asked for (the server wants a lock back, for example): nothing here holds one.
    if (!this.waiting || id !== this.waiting.id) return;
    if (this.seal && !wasSealed)
      throw new StorageError("The server answered unencrypted, so the answer does not count.");
    this.credits += raw.readUInt16LE(14);
    if (status === PENDING && flags & 2) return;
    if (this.signingKey && !wasSealed) this.verify(raw);
    const { done } = this.waiting;
    this.waiting = null;
    done({
      status,
      body: raw.subarray(64),
      tree: raw.readUInt32LE(36),
      session: raw.readBigUInt64LE(40),
      raw,
    });
  }

  private signature(raw: Buffer): Buffer {
    const copy = Buffer.from(raw);
    copy.fill(0, 48, 64);
    return this.dialect >= 0x300
      ? cmac(this.signingKey!, copy)
      : createHmac("sha256", this.signingKey!).update(copy).digest().subarray(0, 16);
  }

  verify(raw: Buffer) {
    if (
      !(raw.readUInt32LE(16) & SIGNED) ||
      !timingSafeEqual(this.signature(raw), raw.subarray(48, 64))
    )
      throw new StorageError("An answer of the server is not signed, so it does not count.");
  }

  /** The largest piece of a file that one request may carry now. */
  room(max: number) {
    return Math.min(max, CHUNK, Math.max(1, this.credits) * CREDIT);
  }

  ask(command: number, body: Buffer, carries = 0): Promise<Answer> {
    const work = this.turn.then(() => this.send(command, body, carries));
    this.turn = work.catch(() => {});
    return work;
  }

  private send(command: number, body: Buffer, carries: number): Promise<Answer> {
    if (this.broken) return Promise.reject(this.broken);
    const charge = this.dialect ? Math.max(1, Math.ceil(carries / CREDIT)) : 1;
    const raw = Buffer.alloc(64 + body.length);
    raw.writeUInt32LE(MAGIC, 0);
    raw.writeUInt16LE(64, 4);
    raw.writeUInt16LE(command === COMMAND.negotiate ? 0 : charge, 6);
    raw.writeUInt16LE(command, 12);
    raw.writeUInt16LE(64, 14);
    const id = this.next;
    raw.writeBigUInt64LE(id, 24);
    raw.writeUInt32LE(this.tree, 36);
    raw.writeBigUInt64LE(this.session, 40);
    body.copy(raw, 64);
    this.next += BigInt(charge);
    this.credits -= charge;
    if (this.signingKey && !this.seal) {
      raw.writeUInt32LE(SIGNED, 16);
      this.signature(raw).copy(raw, 48);
    }
    this.saw?.(raw);
    const out = this.seal ? this.close(raw) : raw;
    const head = Buffer.alloc(4);
    head.writeUInt32BE(out.length);
    return new Promise((done, failed) => {
      this.waiting = { id, done, failed };
      this.socket.write(head);
      this.socket.write(out);
    });
  }

  private close(raw: Buffer): Buffer {
    const head = Buffer.alloc(52);
    head.writeUInt32LE(MAGIC_SEALED, 0);
    // The key lives as long as this connection, so counting is enough to never use a nonce twice.
    head.writeBigUInt64LE(++this.sealed, 20);
    head.writeUInt32LE(raw.length, 36);
    head.writeUInt16LE(1, 42);
    head.writeBigUInt64LE(this.session, 44);
    const { cipher, out } = this.seal!;
    const nonce = head.subarray(20, 20 + (cipher === "aes-128-gcm" ? 12 : 11));
    const c = createCipheriv(cipher as "aes-128-gcm", out, nonce, { authTagLength: 16 });
    c.setAAD(head.subarray(20, 52), { plaintextLength: raw.length });
    const data = c.update(raw);
    c.final();
    c.getAuthTag().copy(head, 4);
    return Buffer.concat([head, data]);
  }

  end() {
    this.broken ??= new StorageError("The connection is closed.");
    this.socket.destroy();
  }
}

/** The first message: which versions and ciphers there are. */
function negotiation(): Buffer {
  const dialects = [0x0210, 0x0300, 0x0302, 0x0311];
  const head = Buffer.alloc(36 + dialects.length * 2);
  head.writeUInt16LE(36, 0);
  head.writeUInt16LE(dialects.length, 2);
  // Signing is a must.
  head.writeUInt16LE(3, 4);
  // More than one credit at a time, and encryption (asked this way before 3.1.1).
  head.writeUInt32LE(0x44, 8);
  randomBytes(16).copy(head, 12);
  dialects.forEach((d, i) => head.writeUInt16LE(d, 36 + i * 2));
  const context = (type: number, data: Buffer) => {
    const h = Buffer.alloc(8);
    h.writeUInt16LE(type, 0);
    h.writeUInt16LE(data.length, 2);
    return Buffer.concat([h, data]);
  };
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((8 - (b.length % 8)) % 8)]);
  const front = pad(head);
  front.writeUInt32LE(64 + front.length, 28);
  front.writeUInt16LE(2, 32);
  return Buffer.concat([
    front,
    // One hash (SHA-512) with 32 bytes of salt.
    pad(context(1, Buffer.concat([Buffer.from([1, 0, 32, 0, 1, 0]), randomBytes(32)]))),
    // AES-128-GCM, then CCM. No padding at the end: older Samba takes it for a third context.
    context(2, Buffer.from([2, 0, 2, 0, 1, 0])),
  ]);
}

/** The cipher the server chose, from the contexts of its answer (3.1.1). */
function cipherOf(raw: Buffer): number {
  let at = raw.readUInt32LE(64 + 60);
  for (let n = raw.readUInt16LE(64 + 6); n > 0 && at + 8 <= raw.length; n--) {
    const length = raw.readUInt16LE(at + 2);
    if (raw.readUInt16LE(at) === 2 && length >= 4) return raw.readUInt16LE(at + 10);
    at += 8 + length + ((8 - (length % 8)) % 8);
  }
  return 0;
}

export async function openSmb(target: Target): Promise<Drive> {
  const socket = connect({ host: target.host, port: target.port });
  socket.setNoDelay(true);
  socket.setTimeout(CONNECT_MS, () => socket.destroy());
  await new Promise<void>((done, failed) => {
    socket.once("connect", done);
    socket.once("error", failed);
    socket.once("timeout", () => failed(new StorageError("The server did not answer in time.")));
  });
  const wire = new Wire(socket);
  try {
    return await signIn(wire, socket, target);
  } catch (error) {
    wire.end();
    throw error;
  }
}

async function signIn(wire: Wire, socket: Socket, target: Target): Promise<Drive> {
  // SMB 3.1.1: a hash over everything said so far goes into the keys, so nobody can change it on the way.
  let said: Buffer = Buffer.alloc(64);
  wire.saw = (raw) => void (said = sha512(said, raw));
  const first = await wire.ask(COMMAND.negotiate, negotiation()).catch((error: unknown) => {
    throw error instanceof StorageError && /ended the connection/u.test(error.message)
      ? new StorageError("The server ended the connection. It needs to offer SMB 2.1 or newer.")
      : error;
  });
  if (first.status) throw new SmbError(first.status);
  const dialect = first.body.readUInt16LE(4);
  if (![0x0210, 0x0300, 0x0302, 0x0311].includes(dialect))
    throw new StorageError(
      "The server speaks no version of SMB that is safe enough (2.1 or newer).",
    );
  said = sha512(said, first.raw);
  wire.dialect = dialect;
  const maxRead = first.body.readUInt32LE(32);
  const maxWrite = first.body.readUInt32LE(36);
  const chosen =
    dialect === 0x0311
      ? cipherOf(first.raw)
      : dialect >= 0x300 && first.body.readUInt32LE(24) & 0x40
        ? 1
        : 0;
  const cipher = ({ 1: "aes-128-ccm", 2: "aes-128-gcm" } as const)[chosen];

  const step = (token: Buffer) => {
    const head = Buffer.alloc(24);
    head.writeUInt16LE(25, 0);
    head.writeUInt8(2, 3);
    head.writeUInt16LE(88, 12);
    head.writeUInt16LE(token.length, 14);
    return wire.ask(COMMAND.session, Buffer.concat([head, token]));
  };
  const token = (a: Answer) => {
    const at = a.body.readUInt16LE(4) - 64;
    return a.body.subarray(at, at + a.body.readUInt16LE(6));
  };
  const begin = hello();
  const asked = await step(wrapFirst(begin));
  if (asked.status !== MORE) throw new SmbError(asked.status);
  said = sha512(said, asked.raw);
  wire.session = asked.session;
  const { message, key } = answer(begin, readChallenge(unwrap(token(asked))), target);
  const inside = await step(wrapNext(message, key));
  if (inside.status) throw new SmbError(inside.status);
  if (inside.body.readUInt16LE(2) & 3)
    throw new StorageError(
      "The server let the user in only as a guest, so nobody could tell whether an answer is real. Is the user name right?",
    );
  wire.saw = null;
  wire.signingKey =
    dialect === 0x0311
      ? derive(key, "SMBSigningKey", said)
      : dialect >= 0x300
        ? derive(key, "SMB2AESCMAC", Buffer.from("SmbSign\0"))
        : key;
  // Only who knows the password can have signed this: the server is the real one.
  wire.verify(inside.raw);
  if (cipher)
    wire.seal = {
      cipher,
      out:
        dialect === 0x0311
          ? derive(key, "SMBC2SCipherKey", said)
          : derive(key, "SMB2AESCCM", Buffer.from("ServerIn \0")),
      in:
        dialect === 0x0311
          ? derive(key, "SMBS2CCipherKey", said)
          : derive(key, "SMB2AESCCM", Buffer.from("ServerOut\0")),
    };
  socket.setTimeout(IDLE_MS);

  const ok = async (command: number, body: Buffer, carries = 0) => {
    const a = await wire.ask(command, body, carries);
    if (a.status) throw new SmbError(a.status);
    return a;
  };
  {
    const path = utf16(`\\\\${target.host}\\${target.share}`);
    const head = Buffer.alloc(8);
    head.writeUInt16LE(9, 0);
    head.writeUInt16LE(72, 4);
    head.writeUInt16LE(path.length, 6);
    const tree = await ok(COMMAND.tree, Buffer.concat([head, path]));
    if (tree.body.readUInt8(2) !== 1) throw new StorageError("This share holds no files.");
    wire.tree = tree.tree;
  }

  const nameOf = (path: string) => {
    // A colon would open a hidden stream of a file, the others are wildcards or nothing Windows can store.
    if (/[:*?"<>|]/u.test(path))
      throw new StorageError('The name must not have any of these characters: : * ? " < > |');
    return path.slice(1).replaceAll("/", "\\");
  };
  interface Handle {
    id: Buffer;
    folder: boolean;
    bytes: number;
    modified: string | null;
  }
  const open = async (path: string, access: number, how: number, options: number) => {
    const name = utf16(nameOf(path));
    const head = Buffer.alloc(56);
    head.writeUInt16LE(57, 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(access, 24);
    head.writeUInt32LE(SHARE_ALL, 32);
    head.writeUInt32LE(how, 36);
    head.writeUInt32LE(options, 40);
    head.writeUInt16LE(120, 44);
    head.writeUInt16LE(name.length, 46);
    const { body } = await ok(
      COMMAND.create,
      Buffer.concat([head, name.length ? name : Buffer.alloc(1)]),
    );
    const folder = (body.readUInt32LE(56) & IS_FOLDER) !== 0;
    return {
      id: Buffer.from(body.subarray(64, 80)),
      folder,
      bytes: Number(body.readBigUInt64LE(48)),
      modified: dateOf(body.readBigUInt64LE(24)),
    } satisfies Handle;
  };
  const close = async (handle: Handle) => {
    const body = Buffer.alloc(24);
    body.writeUInt16LE(24, 0);
    handle.id.copy(body, 8);
    await ok(COMMAND.close, body);
  };
  const using = async <T>(handle: Handle, work: (h: Handle) => Promise<T>): Promise<T> => {
    let out: T;
    try {
      out = await work(handle);
    } catch (error) {
      await close(handle).catch(() => {});
      throw error;
    }
    await close(handle);
    return out;
  };
  const set = async (handle: Handle, what: number, data: Buffer) => {
    const head = Buffer.alloc(32);
    head.writeUInt16LE(33, 0);
    head.writeUInt8(1, 2);
    head.writeUInt8(what, 3);
    head.writeUInt32LE(data.length, 4);
    head.writeUInt16LE(96, 8);
    handle.id.copy(head, 16);
    await ok(COMMAND.set, Buffer.concat([head, data]));
  };
  const rename = async (from: string, to: string, replace: boolean) => {
    const name = utf16(nameOf(to));
    const data = Buffer.alloc(Math.max(24, 20 + name.length));
    data.writeUInt8(replace ? 1 : 0, 0);
    data.writeUInt32LE(name.length, 16);
    name.copy(data, 20);
    await using(await open(from, ACCESS.delete, OPEN, 0), (h) => set(h, 10, data));
  };
  const remove = async (path: string, folder: boolean) =>
    using(await open(path, ACCESS.delete, OPEN, folder ? FOLDER : FILE), (h) =>
      set(h, 13, Buffer.from([1])),
    );
  const piece = async (handle: Handle, offset: number, length: number) => {
    const body = Buffer.alloc(49);
    body.writeUInt16LE(49, 0);
    body.writeUInt8(0x50, 2);
    body.writeUInt32LE(length, 4);
    body.writeBigUInt64LE(BigInt(offset), 8);
    handle.id.copy(body, 16);
    const a = await ok(COMMAND.read, body, length);
    const at = a.body.readUInt8(2) - 64;
    return a.body.subarray(at, at + a.body.readUInt32LE(4));
  };
  const put = async (handle: Handle, offset: number, data: Buffer) => {
    const head = Buffer.alloc(48);
    head.writeUInt16LE(49, 0);
    head.writeUInt16LE(112, 2);
    head.writeUInt32LE(data.length, 4);
    head.writeBigUInt64LE(BigInt(offset), 8);
    handle.id.copy(head, 16);
    const a = await ok(COMMAND.write, Buffer.concat([head, data]), data.length);
    const written = a.body.readUInt32LE(4);
    if (!written) throw new StorageError("The file did not arrive whole.");
    return written;
  };
  const entries = async (handle: Handle) => {
    const out: Entry[] = [];
    const all = utf16("*");
    for (;;) {
      const head = Buffer.alloc(32);
      head.writeUInt16LE(33, 0);
      head.writeUInt8(1, 2);
      handle.id.copy(head, 8);
      head.writeUInt16LE(96, 24);
      head.writeUInt16LE(all.length, 26);
      head.writeUInt32LE(CREDIT, 28);
      const a = await wire.ask(COMMAND.list, Buffer.concat([head, all]), CREDIT);
      if (a.status === NO_MORE_FILES) return out;
      if (a.status) throw new SmbError(a.status);
      const at = a.body.readUInt16LE(2) - 64;
      const data = a.body.subarray(at, at + a.body.readUInt32LE(4));
      if (!data.length) return out;
      for (let i = 0; ;) {
        const name = data.toString("utf16le", i + 64, i + 64 + data.readUInt32LE(i + 60));
        const folder = (data.readUInt32LE(i + 56) & IS_FOLDER) !== 0;
        if (name !== "." && name !== "..")
          out.push({
            name,
            folder,
            bytes: folder ? null : Number(data.readBigUInt64LE(i + 40)),
            modified: dateOf(data.readBigUInt64LE(i + 24)),
          });
        const next = data.readUInt32LE(i);
        if (!next) break;
        i += next;
      }
    }
  };

  return {
    encrypted: !!wire.seal,
    stat: async (path) => {
      try {
        return await using(await open(path, ACCESS.look, OPEN, 0), async (h) => ({
          name: split(path).name,
          folder: h.folder,
          bytes: h.folder ? null : h.bytes,
          modified: h.modified,
        }));
      } catch (error) {
        if (error instanceof SmbError && NOT_FOUND.includes(error.status)) return null;
        throw error;
      }
    },
    list: async (path) => using(await open(path, ACCESS.list, OPEN, FOLDER), entries),
    read: async (path) => {
      const handle = await open(path, ACCESS.read, OPEN, FILE);
      const parts = async function* () {
        try {
          for (let at = 0; at < handle.bytes;) {
            const part = await piece(handle, at, Math.min(wire.room(maxRead), handle.bytes - at));
            if (!part.length) throw new StorageError("The file did not arrive whole.");
            at += part.length;
            yield part;
          }
        } finally {
          await close(handle).catch(() => {});
        }
      };
      return Readable.from(parts(), { objectMode: false });
    },
    write: async (path, source, _bytes, replace) => {
      const taken = async () => {
        const there = await open(path, ACCESS.look, OPEN, 0).catch((error: unknown) => {
          if (error instanceof SmbError && NOT_FOUND.includes(error.status)) return null;
          throw error;
        });
        if (there) await close(there);
        return !!there;
      };
      if (!replace && (await taken()))
        throw new StorageError("There is a file of this name already.");
      // Whole or not at all: under a name of its own first.
      const part = partName(path);
      const handle = await open(part, ACCESS.write, CREATE, FILE);
      try {
        await using(handle, async (h) => {
          let at = 0;
          for await (const chunk of source) {
            const data = Buffer.from(chunk as Buffer);
            for (let i = 0; i < data.length;) {
              const n = await put(h, at, data.subarray(i, i + wire.room(maxWrite)));
              i += n;
              at += n;
            }
          }
        });
        await rename(part, path, replace);
      } catch (error) {
        await remove(part, false).catch(() => {});
        if (error instanceof SmbError && error.status === COLLISION)
          throw new StorageError("There is a file of this name already.");
        throw error;
      }
    },
    makeFolder: async (path) => close(await open(path, ACCESS.look, CREATE, FOLDER)),
    move: (from, to) => rename(from, to, false),
    remove,
    close: () => wire.end(),
  };
}
