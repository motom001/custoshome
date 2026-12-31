import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import { type Socket, createServer } from "node:net";
import { join } from "node:path";
import { type Fake, folder, start } from "./fake-servers.test-support.ts";
import { accountOf, ntowf, proofOf, rc4, unwrap } from "./ntlm.ts";

/** Made-up servers for the shares of Windows (SMB 2.1) and Linux (NFS 3): just enough for the tests. */

const codeOf = (error: unknown) => String((error as { code?: unknown }).code);

export interface SmbTricks {
  /** Lets everybody in, as a guest. */
  guest?: boolean;
  /** Changes a byte of every answer after the sign-in. */
  tampers?: boolean;
}

/** SMB 2.1 with signing. User sam, password demo-pass, share files. */
export function fakeSmb(tricks: SmbTricks = {}): Promise<Fake> {
  const dir = folder();
  const seen: string[] = [];
  const server = createServer((socket) => {
    socket.on("error", () => {});
    let key: Buffer | null = null;
    const nonce = randomBytes(8);
    const open = new Map<string, { path: string; deletes: boolean; listed: boolean }>();
    const statuses: Record<string, number> = {
      ENOENT: 0xc0000034,
      EEXIST: 0xc0000035,
      ENOTEMPTY: 0xc0000101,
      ENOTDIR: 0xc0000103,
      EISDIR: 0xc00000ba,
    };
    const fileTime = (ms: number) => (BigInt(Math.floor(ms)) + 11644473600000n) * 10000n;
    const pathOf = (name: string) => join(dir, name.replaceAll("\\", "/"));

    const work = (command: number, body: Buffer): [number, Buffer] => {
      const idAt = { 6: 8, 8: 16, 9: 16, 14: 8, 17: 16 }[command];
      const id = idAt === undefined ? "" : body.toString("hex", idAt, idAt + 16);
      const file = open.get(id)!;
      switch (command) {
        case 0: {
          const out = Buffer.alloc(65);
          out.writeUInt16LE(65, 0);
          out.writeUInt16LE(3, 2);
          out.writeUInt16LE(0x0210, 4);
          for (const at of [28, 32, 36]) out.writeUInt32LE(1024 * 1024, at);
          return [0, out];
        }
        case 1: {
          const token = unwrap(body.subarray(24));
          const head = Buffer.alloc(8);
          head.writeUInt16LE(9, 0);
          head.writeUInt16LE(72, 4);
          if (token.readUInt32LE(8) === 1) {
            const challenge = Buffer.alloc(52);
            challenge.write("NTLMSSP\0", "latin1");
            challenge.writeUInt32LE(2, 8);
            nonce.copy(challenge, 24);
            // An empty target info: only its end.
            challenge.writeUInt16LE(4, 40);
            challenge.writeUInt32LE(48, 44);
            const blob = Buffer.concat([Buffer.from([4, challenge.length]), challenge]);
            head.writeUInt16LE(blob.length, 6);
            return [0xc0000016, Buffer.concat([head, blob])];
          }
          const field = (at: number) =>
            token.subarray(
              token.readUInt32LE(at + 4),
              token.readUInt32LE(at + 4) + token.readUInt16LE(at),
            );
          const user = field(36).toString("utf16le");
          const nt = field(20);
          const { proof, base } = proofOf(ntowf("sam", "demo-pass"), nonce, nt.subarray(16));
          const right = user === accountOf("sam").name && proof.equals(nt.subarray(0, 16));
          seen.push(`sign-in ${user} ${right}`);
          if (!right && !tricks.guest) return [0xc000006d, head];
          key = rc4(base, field(52));
          if (tricks.guest) head.writeUInt16LE(1, 2);
          return [0, head];
        }
        case 3: {
          const share = body.toString("utf16le", 8).split("\\").at(-1);
          const out = Buffer.alloc(16);
          out.writeUInt16LE(16, 0);
          out.writeUInt8(1, 2);
          return share === "files" ? [0, out] : [0xc00000cc, out];
        }
        case 5: {
          const path = pathOf(body.toString("utf16le", 56, 56 + body.readUInt16LE(46)));
          const options = body.readUInt32LE(40);
          if (body.readUInt32LE(36) === 2)
            if (options & 1) fs.mkdirSync(path);
            else fs.writeFileSync(path, "", { flag: "wx" });
          const s = fs.statSync(path);
          if (options & 1 && !s.isDirectory()) return [statuses.ENOTDIR!, Buffer.alloc(9)];
          if (options & 0x40 && s.isDirectory()) return [statuses.EISDIR!, Buffer.alloc(9)];
          const handle = randomBytes(16);
          open.set(handle.toString("hex"), { path, deletes: false, listed: false });
          const out = Buffer.alloc(88);
          out.writeUInt16LE(89, 0);
          out.writeBigUInt64LE(fileTime(s.mtimeMs), 24);
          out.writeBigUInt64LE(BigInt(s.size), 48);
          out.writeUInt32LE(s.isDirectory() ? 0x10 : 0x80, 56);
          handle.copy(out, 64);
          return [0, out];
        }
        case 6:
          open.delete(id);
          if (file.deletes)
            if (fs.statSync(file.path).isDirectory()) fs.rmdirSync(file.path);
            else fs.unlinkSync(file.path);
          return [0, Buffer.alloc(60)];
        case 8: {
          const from = Number(body.readBigUInt64LE(8));
          const data = fs
            .readFileSync(file.path)
            .subarray(from, from + Math.min(body.readUInt32LE(4), 100_000));
          const head = Buffer.alloc(16);
          head.writeUInt8(80, 2);
          head.writeUInt32LE(data.length, 4);
          return data.length ? [0, Buffer.concat([head, data])] : [0xc0000011, head];
        }
        case 9: {
          const n = body.readUInt32LE(4);
          const fd = fs.openSync(file.path, "r+");
          fs.writeSync(fd, body, 48, n, Number(body.readBigUInt64LE(8)));
          fs.closeSync(fd);
          const out = Buffer.alloc(16);
          out.writeUInt32LE(n, 4);
          return [0, out];
        }
        case 14: {
          if (file.listed) return [0x80000006, Buffer.alloc(9)];
          file.listed = true;
          const names = [".", "..", ...fs.readdirSync(file.path)];
          const entries = names.map((name, i) => {
            const s = fs.statSync(join(file.path, name));
            const text = Buffer.from(name, "utf16le");
            const e = Buffer.alloc((64 + text.length + 7) & ~7);
            if (i < names.length - 1) e.writeUInt32LE(e.length, 0);
            e.writeBigUInt64LE(fileTime(s.mtimeMs), 24);
            e.writeBigUInt64LE(BigInt(s.size), 40);
            e.writeUInt32LE(s.isDirectory() ? 0x10 : 0x80, 56);
            e.writeUInt32LE(text.length, 60);
            text.copy(e, 64);
            return e;
          });
          const data = Buffer.concat(entries);
          const head = Buffer.alloc(8);
          head.writeUInt16LE(72, 2);
          head.writeUInt32LE(data.length, 4);
          return [0, Buffer.concat([head, data])];
        }
        case 17: {
          const data = body.subarray(32);
          if (body.readUInt8(3) === 13) {
            if (fs.statSync(file.path).isDirectory() && fs.readdirSync(file.path).length)
              return [statuses.ENOTEMPTY!, Buffer.alloc(9)];
            file.deletes = true;
          } else {
            const to = pathOf(data.toString("utf16le", 20, 20 + data.readUInt32LE(16)));
            if (fs.existsSync(to) && !data[0]) return [statuses.EEXIST!, Buffer.alloc(9)];
            fs.renameSync(file.path, to);
            file.path = to;
          }
          return [0, Buffer.alloc(2)];
        }
      }
      return [0xc0000002, Buffer.alloc(9)];
    };

    frames(socket, (raw) => {
      const command = raw.readUInt16LE(12);
      const signed = (message: Buffer) => {
        const copy = Buffer.from(message);
        copy.fill(0, 48, 64);
        return createHmac("sha256", key!).update(copy).digest().subarray(0, 16);
      };
      if (key && !signed(raw).equals(raw.subarray(48, 64))) return socket.destroy();
      let status: number;
      let body: Buffer;
      try {
        [status, body] = work(command, raw.subarray(64));
      } catch (error) {
        [status, body] = [statuses[codeOf(error)] ?? 0xc0000001, Buffer.alloc(9)];
      }
      const out = Buffer.concat([raw.subarray(0, 64), body]);
      out.writeUInt32LE(status, 8);
      out.writeUInt16LE(64, 14);
      out.writeUInt32LE(key ? 9 : 1, 16);
      out.writeBigUInt64LE(7n, 40);
      if (key) signed(out).copy(out, 48);
      if (tricks.tampers && command > 1) out[out.length - 1]! ^= 1;
      const head = Buffer.alloc(4);
      head.writeUInt32BE(out.length);
      socket.write(Buffer.concat([head, out]));
    });
  });
  return start(server, dir, seen);
}

/** Messages behind their length. */
function frames(socket: Socket, each: (message: Buffer) => void) {
  let held = Buffer.alloc(0);
  socket.on("data", (part: Buffer) => {
    held = Buffer.concat([held, part]);
    while (held.length >= 4) {
      const n = held.readUInt32BE(0) & 0x7fffffff;
      if (held.length < n + 4) return;
      const message = held.subarray(4, n + 4);
      held = held.subarray(n + 4);
      each(message);
    }
  });
}

/** NFS 3 with port mapper and mount on one port. It shares /files. */
export function fakeNfs(): Promise<Fake> {
  const dir = folder();
  const seen: string[] = [];
  const server = createServer((socket) => {
    socket.on("error", () => {});
    const u32 = (...n: number[]) => {
      const out = Buffer.alloc(n.length * 4);
      n.forEach((x, i) => out.writeUInt32BE(x, i * 4));
      return out;
    };
    const u64 = (n: number) => {
      const out = Buffer.alloc(8);
      out.writeBigUInt64BE(BigInt(n));
      return out;
    };
    const opaque = (data: Buffer | string) => {
      const b = Buffer.from(data as string);
      return Buffer.concat([u32(b.length), b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
    };
    const attributes = (path: string) => {
      const s = fs.lstatSync(path);
      return Buffer.concat([
        u32(s.isDirectory() ? 2 : s.isSymbolicLink() ? 5 : 1, s.mode & 0o777, 1, 0, 0),
        u64(s.size),
        Buffer.alloc(32),
        Buffer.alloc(8),
        u32(Math.floor(s.mtimeMs / 1000), 0),
        Buffer.alloc(8),
      ]);
    };
    const statuses: Record<string, number> = { ENOENT: 2, EEXIST: 17, ENOTDIR: 20, ENOTEMPTY: 66 };
    const nothing = u32(0, 0);

    frames(socket, (raw) => {
      let at = 0;
      const next = () => raw.readUInt32BE((at += 4) - 4);
      const bytes = () => {
        const n = next();
        const out = raw.subarray(at, at + n);
        at += n + ((4 - (n % 4)) % 4);
        return out;
      };
      const id = next();
      at = 12;
      const program = next();
      next();
      const proc = next();
      next();
      const who = bytes();
      next();
      bytes();
      const place = () => join(dir, bytes().toString());
      const inside = () => join(place(), bytes().toString());
      const reply = (...body: Buffer[]) => {
        const all = Buffer.concat([u32(id, 1, 0, 0, 0, 0), ...body]);
        socket.write(Buffer.concat([u32((0x80000000 | all.length) >>> 0), all]));
      };
      const handle = (path: string) => opaque(path.slice(dir.length) || "/");
      if (program === 100000) return reply(u32((server.address() as { port: number }).port));
      if (program === 100005) {
        if (proc === 3) return reply();
        const path = bytes().toString();
        seen.push(`mount ${path} as ${who.readUInt32BE(who.length - 12)}`);
        return path === "/files" ? reply(u32(0), opaque("/"), u32(1, 1)) : reply(u32(2));
      }
      try {
        switch (proc) {
          case 1:
            return reply(u32(0), attributes(place()));
          case 3: {
            const path = inside();
            fs.lstatSync(path);
            return reply(u32(0), handle(path), u32(1), attributes(path), u32(0));
          }
          case 6: {
            const path = place();
            const from = Number(raw.readBigUInt64BE(at));
            const all = fs.readFileSync(path);
            const data = all.subarray(from, from + 100_000);
            const last = from + data.length >= all.length ? 1 : 0;
            return reply(u32(0, 0, data.length, last), opaque(data));
          }
          case 7: {
            const path = place();
            const to = Number(raw.readBigUInt64BE(at));
            at += 16;
            const data = bytes();
            const fd = fs.openSync(path, "r+");
            fs.writeSync(fd, data, 0, data.length, to);
            fs.closeSync(fd);
            return reply(u32(0), nothing, u32(data.length, 0), Buffer.alloc(8));
          }
          case 8: {
            const path = inside();
            fs.writeFileSync(path, "", { flag: "wx" });
            return reply(u32(0, 1), handle(path), u32(0), nothing);
          }
          case 9:
            fs.mkdirSync(inside());
            return reply(u32(0, 0, 0), nothing);
          case 12:
            fs.unlinkSync(inside());
            return reply(u32(0), nothing);
          case 13:
            fs.rmdirSync(inside());
            return reply(u32(0), nothing);
          case 14:
            fs.renameSync(inside(), inside());
            return reply(u32(0), nothing, nothing);
          case 15:
            fs.linkSync(place(), inside());
            return reply(u32(0, 0), nothing);
          case 17: {
            const path = place();
            const from = Number(raw.readBigUInt64BE(at));
            const names = fs.readdirSync(path);
            // Two at a time, and without details for every other one, as some servers do it.
            const some = names
              .slice(from, from + 2)
              .map((name, i) =>
                Buffer.concat([
                  u32(1),
                  u64(1),
                  opaque(name),
                  u64(from + i + 1),
                  ...(i ? [u32(0)] : [u32(1), attributes(join(path, name))]),
                  u32(0),
                ]),
              );
            const last = from + 2 >= names.length ? 1 : 0;
            return reply(u32(0, 0), Buffer.alloc(8), ...some, u32(0, last));
          }
          case 19:
            return reply(u32(0, 0, 65536, 65536, 1, 65536, 65536, 1, 65536), Buffer.alloc(24));
          case 21:
            return reply(u32(0), nothing, Buffer.alloc(8));
        }
        return reply(u32(10004));
      } catch (error) {
        return reply(u32(statuses[codeOf(error)] ?? 5), nothing, nothing);
      }
    });
  });
  return start(server, dir, seen);
}
