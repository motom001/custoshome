/**
 * A read-only bridge to the Docker socket, for running CustosHome without a socket proxy (#32).
 *
 * Package code reaches systems only over HTTP, never a Unix socket. When CustosHome gets the Docker socket mounted
 * (DOCKER_SOCKET), this bridge listens on 127.0.0.1 inside the container and passes on exactly the reading requests
 * the docker package needs: GET only, a fixed list of paths and query keys, no streaming. Everything else gets 403
 * without touching the socket.
 *
 * Mounting the socket with `:ro` does not make the Docker API read-only: whoever can open the socket can start
 * containers. This list is the only guard in this setup; a mistake in CustosHome would be root on the host. The
 * socket proxy stays the safer setup (docs/deploy.md).
 */
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
  createServer,
  request,
} from "node:http";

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

/** Why a request does not pass, or null when it does. */
export function dockerRefusal(method: string | undefined, url: string | undefined): string | null {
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
  const path = u.pathname.replace(/^\/v1\.\d{1,3}(?=\/)/u, "");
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

/** Starts the bridge; resolves with the server and its address once it listens. */
export async function startDockerBridge(
  o: DockerBridgeOptions,
): Promise<{ server: Server; url: string }> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const why = dockerRefusal(req.method, req.url);
    if (why) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: `refused by CustosHome: ${why}` }));
      return;
    }
    const upstream = request(
      {
        socketPath: o.socket,
        path: req.url,
        method: "GET",
        headers: { host: "docker" },
        timeout: o.timeoutMs ?? 30_000,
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
  return { server, url: `http://127.0.0.1:${port}` };
}
