import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import * as fs from "node:fs";
import { createServer as createHttp } from "node:http";
import { type AddressInfo, type Server, type Socket, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ssh2 from "ssh2";

/** Small made-up servers over a temporary folder, just enough for the tests: user `sam`, password `demo-pass`. */
export interface Fake {
  /** `127.0.0.1:<port>` */
  at: string;
  dir: string;
  /** What was asked for, as far as a test looks at it. */
  seen: string[];
  stop(): Promise<void>;
}

export async function start(
  server: Pick<Server, "listen" | "close" | "address">,
  dir: string,
  seen: string[],
) {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    at: `127.0.0.1:${(server.address() as AddressInfo).port}`,
    dir,
    seen,
    stop: async () => {
      await new Promise<void>((done) => {
        server.close(() => done());
        (server as { closeAllConnections?: () => void }).closeAllConnections?.();
      });
      rmSync(dir, { recursive: true, force: true });
    },
  } satisfies Fake;
}
export const folder = () => fs.realpathSync(mkdtempSync(join(tmpdir(), "custoshome-fake-")));

/** WebDAV, with prefixes and encodings of its own like the real ones. */
export function fakeWebdav(): Promise<Fake> {
  const dir = folder();
  const seen: string[] = [];
  const server = createHttp(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url!, "http://x").pathname);
    seen.push(`${req.method} ${path}`);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const end = (status: number, body = "") => res.writeHead(status).end(body);
    if (req.headers.authorization !== `Basic ${Buffer.from("sam:demo-pass").toString("base64")}`)
      return res.writeHead(401, { "www-authenticate": 'Basic realm="x"' }).end();
    if (!path.startsWith("/dav")) return end(404);
    const file = join(dir, path.slice(4));
    if (req.method === "PUT") {
      const body = Buffer.concat(chunks);
      try {
        fs.writeFileSync(file, body, { flag: "wx" });
        return end(201);
      } catch {
        if (req.headers["if-none-match"] === "*") return end(412);
        fs.writeFileSync(file, body);
        return end(204);
      }
    }
    const there = fs.existsSync(file);
    if (req.method === "PROPFIND") {
      if (!there) return end(404);
      const one = (at: string, on: string) => {
        const s = statSync(on);
        return `<D:response><D:href>${encodeURI(at)}</D:href><D:propstat><D:prop><D:resourcetype>${
          s.isDirectory() ? "<D:collection/>" : ""
        }</D:resourcetype><D:getlastmodified>${s.mtime.toUTCString()}</D:getlastmodified>${
          s.isDirectory() ? "" : `<D:getcontentlength>${s.size}</D:getcontentlength>`
        }</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
      };
      const at = path.replace(/\/$/u, "");
      const inside =
        req.headers.depth === "1" && statSync(file).isDirectory()
          ? readdirSync(file).map((n) => one(`${at}/${n}`, join(file, n)))
          : [];
      return end(
        207,
        `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">${one(path, file)}${inside.join("")}</D:multistatus>`,
      );
    }
    if (req.method === "GET") return there ? end(200, readFileSync(file) as never) : end(404);
    if (req.method === "MKCOL") return there ? end(405) : (fs.mkdirSync(file), end(201));
    if (req.method === "DELETE") return (rmSync(file, { recursive: true }), end(204));
    if (req.method === "MOVE") {
      const to = join(
        dir,
        decodeURIComponent(new URL(String(req.headers.destination)).pathname).slice(4),
      );
      if (fs.existsSync(to) && req.headers.overwrite === "F") return end(412);
      fs.renameSync(file, to);
      return end(201);
    }
    return end(405);
  });
  return start(server as never, dir, seen);
}

/** FTP in passive mode. */
export function fakeFtp(): Promise<Fake> {
  const dir = folder();
  const seen: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((control) => {
    sockets.add(control);
    control.on("error", () => {});
    let cwd = "/";
    let from = "";
    let data: Promise<Socket> | undefined;
    const say = (line: string) => control.write(`${line}\r\n`);
    const on = (arg: string) => join(dir, arg.startsWith("/") ? arg : join(cwd, arg));
    const run = async (line: string) => {
      const [, command = "", arg = ""] = /^(\S+) ?(.*)$/u.exec(line) ?? [];
      seen.push(command === "PASS" ? "PASS" : line);
      const file = on(arg);
      switch (command.toUpperCase()) {
        case "USER":
          return say("331 password");
        case "PASS":
          return say(arg === "demo-pass" ? "230 in" : "530 no");
        case "CWD":
          if (!fs.existsSync(file) || !statSync(file).isDirectory()) return say("550 no");
          cwd = arg.startsWith("/") ? arg : join(cwd, arg);
          return say("250 ok");
        case "EPSV": {
          const server = createServer();
          data = new Promise((done) =>
            server.once("connection", (s) => {
              server.close();
              s.on("error", () => {});
              done(s);
            }),
          );
          return server.listen(0, "127.0.0.1", () =>
            say(`229 ok (|||${(server.address() as AddressInfo).port}|)`),
          );
        }
        case "LIST": {
          const lines = readdirSync(on("")).map((n) => {
            const s = statSync(on(n));
            return `${s.isDirectory() ? "d" : "-"}rw-r--r-- 1 sam sam ${s.size} Dec 01 2025 ${n}\r\n`;
          });
          say("150 list");
          (await data!).end(lines.join(""), () => say("226 done"));
          return;
        }
        case "RETR":
          if (!fs.existsSync(file)) return say("550 no");
          say("150 go");
          (await data!).end(readFileSync(file), () => say("226 done"));
          return;
        case "STOR": {
          say("150 go");
          const chunks: Buffer[] = [];
          for await (const c of await data!) chunks.push(c as Buffer);
          fs.writeFileSync(file, Buffer.concat(chunks));
          return say("226 done");
        }
        case "SIZE":
          return say(fs.existsSync(file) ? `213 ${statSync(file).size}` : "550 no");
        case "RNFR":
          from = file;
          return say("350 to");
        case "RNTO":
          // Like some servers: never onto a file that is there.
          if (fs.existsSync(file)) return say("553 exists");
          fs.renameSync(from, file);
          return say("250 ok");
        case "DELE":
          if (!fs.existsSync(file)) return say("550 no");
          rmSync(file);
          return say("250 ok");
        case "MKD":
          fs.mkdirSync(file);
          return say("257 ok");
        case "RMD":
          fs.rmdirSync(file);
          return say("250 ok");
        case "TYPE":
        case "OPTS":
        case "STRU":
          return say("200 ok");
        default:
          return say("502 unknown");
      }
    };
    say("220 demo");
    let rest = "";
    let queue = Promise.resolve<unknown>(undefined);
    control.on("data", (part) => {
      rest += part.toString();
      const lines = rest.split("\r\n");
      rest = lines.pop()!;
      for (const line of lines) queue = queue.then(() => run(line));
    });
  });
  return start(server, dir, seen).then((f) => ({
    ...f,
    stop: () => {
      for (const s of sockets) s.destroy();
      return f.stop();
    },
  }));
}

/** SFTP; `key` is its host key. */
export function fakeSftp(key: string): Promise<Fake> {
  const { Server: SshServer, utils } = ssh2;
  const { STATUS_CODE: S, flagsToString } = utils.sftp;
  const dir = folder();
  const seen: string[] = [];
  const clients = new Set<{ end(): void }>();
  const server = new SshServer({ hostKeys: [key] }, (client) => {
    clients.add(client);
    client.on("error", () => {});
    client.on("authentication", (ctx) => {
      seen.push(`auth ${ctx.method}`);
      if (ctx.method === "password" && ctx.username === "sam" && ctx.password === "demo-pass")
        ctx.accept();
      else ctx.reject(["password"]);
    });
    client.on("session", (accept) =>
      accept().on("sftp", (acceptSftp) => {
        const sftp = acceptSftp();
        const open: (number | string)[] = [];
        const listed = new Set<number>();
        const on = (path: string) => join(dir, path);
        const attrs = (s: fs.Stats) => ({
          mode: s.mode,
          uid: 0,
          gid: 0,
          size: s.size,
          atime: s.atimeMs / 1000,
          mtime: s.mtimeMs / 1000,
        });
        const handle = (x: number | string) => {
          const h = Buffer.alloc(4);
          h.writeUInt32BE(open.push(x) - 1);
          return h;
        };
        const at = (h: Buffer) => open[h.readUInt32BE(0)]!;
        const attempt = (id: number, work: () => unknown) => {
          try {
            if (work() !== "answered") sftp.status(id, S.OK);
          } catch (error) {
            sftp.status(
              id,
              (error as { code?: string }).code === "ENOENT" ? S.NO_SUCH_FILE : S.FAILURE,
            );
          }
        };
        const answered = (_: unknown) => "answered";
        sftp.on("REALPATH", (id, path) =>
          attempt(id, () => {
            const real = fs.realpathSync(on(path));
            // A link that leads out of the folder shows its real place.
            const name =
              real === dir
                ? "/"
                : real.startsWith(`${dir}/`)
                  ? real.slice(dir.length)
                  : `/outside${real}`;
            return answered(
              sftp.name(id, [{ filename: name, longname: name, attrs: {} as never }]),
            );
          }),
        );
        sftp.on("STAT", (id, path) =>
          attempt(id, () => answered(sftp.attrs(id, attrs(fs.statSync(on(path)))))),
        );
        sftp.on("LSTAT", (id, path) =>
          attempt(id, () => answered(sftp.attrs(id, attrs(fs.lstatSync(on(path)))))),
        );
        sftp.on("OPENDIR", (id, path) =>
          attempt(id, () => (readdirSync(on(path)), answered(sftp.handle(id, handle(on(path)))))),
        );
        sftp.on("READDIR", (id, h) => {
          const n = h.readUInt32BE(0);
          if (listed.has(n)) return void sftp.status(id, S.EOF);
          listed.add(n);
          const path = at(h) as string;
          sftp.name(
            id,
            [".", ...readdirSync(path)].map((filename) => ({
              filename,
              longname: filename,
              attrs: attrs(fs.lstatSync(join(path, filename))),
            })),
          );
        });
        sftp.on("OPEN", (id, path, flags) =>
          attempt(id, () =>
            answered(sftp.handle(id, handle(fs.openSync(on(path), flagsToString(flags)!)))),
          ),
        );
        sftp.on("FSTAT", (id, h) =>
          attempt(id, () => answered(sftp.attrs(id, attrs(fs.fstatSync(at(h) as number))))),
        );
        sftp.on("READ", (id, h, offset, length) =>
          attempt(id, () => {
            const part = Buffer.alloc(length);
            const n = fs.readSync(at(h) as number, part, 0, length, offset);
            return answered(n ? sftp.data(id, part.subarray(0, n)) : sftp.status(id, S.EOF));
          }),
        );
        sftp.on("WRITE", (id, h, offset, part) =>
          attempt(id, () => fs.writeSync(at(h) as number, part, 0, part.length, offset)),
        );
        sftp.on("CLOSE", (id, h) =>
          attempt(id, () => {
            const x = at(h);
            if (typeof x === "number") fs.closeSync(x);
          }),
        );
        sftp.on("SETSTAT", (id) => void sftp.status(id, S.OK));
        sftp.on("FSETSTAT", (id, h, to) =>
          attempt(id, () => {
            if (to.size !== undefined) fs.ftruncateSync(at(h) as number, to.size);
          }),
        );
        sftp.on("MKDIR", (id, path) => attempt(id, () => fs.mkdirSync(on(path))));
        sftp.on("RMDIR", (id, path) => attempt(id, () => fs.rmdirSync(on(path))));
        sftp.on("REMOVE", (id, path) => attempt(id, () => fs.unlinkSync(on(path))));
        sftp.on("RENAME", (id, a, b) =>
          attempt(id, () => {
            if (fs.existsSync(on(b))) throw new Error("exists");
            fs.renameSync(on(a), on(b));
          }),
        );
      }),
    );
  });
  return start(server as never, dir, seen).then((f) => ({
    ...f,
    stop: () => {
      for (const c of clients) c.end();
      return f.stop();
    },
  }));
}
