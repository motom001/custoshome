/**
 * A read-only bridge to the Docker socket, so CustosHome runs as one container (#32).
 *
 * Package code reaches systems only over HTTP, never a Unix socket. When CustosHome gets the Docker socket mounted
 * (DOCKER_SOCKET), this bridge listens on 127.0.0.1 inside the container and passes on exactly the reading requests
 * the docker package needs: GET only, a fixed list of paths and query keys, no streaming. Everything else gets 403
 * without touching the socket.
 *
 * One change passes too (#146): removing a single image by its full id, never forced, and never one that a container
 * uses, running or stopped. CustosHome checks that itself before it asks Docker. Who may do it is decided in one place,
 * the table of rights: the change passes only at the address with the secret of this start, which only the docker
 * package gets. Without it another program that reaches the port (`network_mode: host`) could pass the rights by.
 *
 * Updating a container passes as five narrow steps of CustosHome's own (`docker-updates.ts`), at the same address with the
 * secret. The requests to Docker behind them are written here, never by the caller.
 *
 * Mounting the socket with `:ro` does not make the Docker API read-only: whoever can open the socket can start
 * containers. This list is the guard; a mistake here would be root on the host (docs/deploy.md, "Docker socket").
 */
import { randomBytes } from "node:crypto";
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
  createServer,
  request,
} from "node:http";
import { DockerUpdates } from "./docker-updates.ts";

const NAME = "[A-Za-z0-9][A-Za-z0-9_.-]{0,127}";

/** The reading paths of the Docker API that pass, after an optional version prefix (/v1.47). */
export const DOCKER_READ_PATHS: readonly RegExp[] = [
  /^\/_ping$/u,
  /^\/version$/u,
  /^\/info$/u,
  /^\/containers\/json$/u,
  new RegExp(`^/containers/${NAME}/(json|logs|stats)$`, "u"),
  /^\/images\/json$/u,
  /^\/volumes$/u,
  /^\/networks$/u,
];

/** The one change that passes: an image by its full id. A name could move to another image meanwhile. */
const REMOVE_IMAGE = /^\/images\/(sha256:[0-9a-f]{64})$/u;

/** Query keys that pass; `follow` and streaming stats would never end, so they do not. */
const QUERY = new Set([
  "all",
  "size",
  "stdout",
  "stderr",
  "tail",
  "timestamps",
  "since",
  "until",
  "stream",
  "one-shot",
]);

/** The path without its version prefix (/v1.47). */
const unversioned = (path: string) => path.replace(/^\/v1\.\d{1,3}(?=\/)/u, "");

/** The id of the image a request removes, or null when it is no such request. A query (`force`) never passes. */
function imageToRemove(method: string | undefined, url: string | undefined): string | null {
  return method === "DELETE" ? (REMOVE_IMAGE.exec(unversioned(url ?? ""))?.[1] ?? null) : null;
}

/** Why a request does not pass, or null when it does. */
export function dockerRefusal(
  method: string | undefined,
  url: string | undefined,
  fromPackage = false,
): string | null {
  if (imageToRemove(method, url))
    return fromPackage
      ? null
      : "only the docker package removes images, with its address left empty in the settings";
  if (method !== "GET") return "only GET passes";
  let u: URL;
  try {
    u = new URL(url ?? "/", "http://docker");
  } catch {
    return "not a valid path";
  }
  // The raw path must already be the normalised one: no dot segments, no encoded slashes.
  const raw = (url ?? "").split("?")[0] ?? "";
  if (raw !== u.pathname || /%/u.test(raw)) return "not a plain path";
  const path = unversioned(u.pathname);
  if (!DOCKER_READ_PATHS.some((p) => p.test(path))) return "path not on the reading list";
  for (const [key, value] of u.searchParams) {
    if (!QUERY.has(key)) return `query ${key} not allowed`;
    if (key === "stream" && !/^(0|false)$/u.test(value)) return "streaming not allowed";
  }
  // Stats stream unless told not to.
  if (path.endsWith("/stats") && !u.searchParams.has("stream")) return "streaming not allowed";
  return null;
}

export interface DockerBridgeOptions {
  /** Path of the mounted Docker socket. */
  socket: string;
  /** Port on 127.0.0.1; 0 picks a free one. */
  port?: number;
  /** Time for one request, in ms. */
  timeoutMs?: number;
}

/** The names of the containers that use an image, running or stopped. Throws when Docker does not say. */
function usersOfImage(socketPath: string, id: string, timeout: number): Promise<string[]> {
  return new Promise((done, fail) => {
    const ask = request(
      { socketPath, path: "/containers/json?all=1", headers: { host: "docker" }, timeout },
      (answer) => {
        const parts: Buffer[] = [];
        answer.on("data", (part: Buffer) => parts.push(part));
        answer.on("error", fail);
        answer.on("end", () => {
          try {
            if (answer.statusCode !== 200) throw new Error(`Docker answered ${answer.statusCode}`);
            const list = JSON.parse(Buffer.concat(parts).toString("utf8")) as Array<{
              ImageID?: unknown;
              Names?: string[];
            }>;
            // A container without the id of its image could use this one: then nothing is removed.
            if (list.some((c) => typeof c.ImageID !== "string"))
              throw new Error("a container does not name its image");
            done(
              list
                .filter((c) => c.ImageID === id)
                .map((c) => (c.Names?.[0] ?? "?").replace(/^\//u, "")),
            );
          } catch (e) {
            fail(e as Error);
          }
        });
      },
    );
    ask.on("timeout", () => ask.destroy(new Error("time limit reached")));
    ask.on("error", fail);
    ask.end();
  });
}

/**
 * Starts the bridge; resolves once it listens with the server, its address for reading (`url`) and the address with
 * the secret of this start (`packageUrl`), which goes to the docker package only and never into the log.
 */
export async function startDockerBridge(
  o: DockerBridgeOptions,
): Promise<{ server: Server; url: string; packageUrl: string; updates: DockerUpdates }> {
  const secret = `/${randomBytes(24).toString("hex")}`;
  const timeout = o.timeoutMs ?? 30_000;
  const updates = new DockerUpdates({ socket: o.socket, timeoutMs: timeout });
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const fromPackage = req.url?.startsWith(`${secret}/`) ?? false;
    const path = fromPackage ? req.url?.slice(secret.length) : req.url;
    const refuse = (status: number, message: string) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ message }));
    };
    if (fromPackage && DockerUpdates.takes(path)) {
      const { status, body } = await updates.answer(req.method, path!);
      res.writeHead(status, { "content-type": "application/json" });
      return void res.end(JSON.stringify(body));
    }
    const why = dockerRefusal(req.method, path, fromPackage);
    if (why) return refuse(403, `refused by CustosHome: ${why}`);
    const image = imageToRemove(req.method, path);
    if (image) {
      try {
        const users = await usersOfImage(o.socket, image, timeout);
        if (users.length)
          return refuse(409, `refused by CustosHome: used by the container ${users.join(", ")}`);
      } catch {
        return refuse(502, "refused by CustosHome: Docker did not say which containers use it");
      }
    }
    const upstream = request(
      {
        socketPath: o.socket,
        path,
        method: image ? "DELETE" : "GET",
        headers: { host: "docker" },
        timeout,
      },
      (answer) => {
        const headers: Record<string, string | string[]> = {};
        for (const k of ["content-type", "content-length", "api-version"])
          if (answer.headers[k] !== undefined) headers[k] = answer.headers[k] as string | string[];
        res.writeHead(answer.statusCode ?? 502, headers);
        answer.pipe(res);
      },
    );
    upstream.on("timeout", () => upstream.destroy(new Error("time limit reached")));
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "the Docker socket did not answer" }));
    });
    upstream.end();
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(o.port ?? 2375, "127.0.0.1", () => done());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : (o.port ?? 2375);
  const url = `http://127.0.0.1:${port}`;
  return { server, url, packageUrl: url + secret, updates };
}
