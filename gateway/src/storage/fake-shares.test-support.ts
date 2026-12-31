import fs from "node:fs";
import { type Socket, createServer } from "node:net";
import { join } from "node:path";
import { type Fake, folder, start } from "./fake-servers.test-support.ts";

/** A made-up server for the shares of Linux (NFS 3): just enough for the tests. */

const codeOf = (error: unknown) => String((error as { code?: unknown }).code);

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
          case 2: {
            const path = place();
            if (next() || next() || next() || !next()) return reply(u32(10004));
            fs.truncateSync(path, Number(raw.readBigUInt64BE(at)));
            return reply(u32(0), nothing);
          }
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
