import { AsyncLocalStorage } from "node:async_hooks";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type {
  ConnectionCheck,
  ContentKind,
  Logger,
  PackageManager,
  PackageRef,
} from "@basis-app/packages";
import type { McpTool, McpTools, ToolStep } from "@basis-app/server";
import { NAME, VERSION } from "./version.ts";

/**
 * Pass-through to the MCP server of another system (ADR 0001, decision 4): Home Assistant, later Homey.
 *
 * The package brings no code, only the content `mcpUpstream` (which settings hold the address and the sign-in,
 * how its tools fall into groups, which of them only read) and its settings (address, token; the token sealed).
 * CustosHome connects as an MCP client, reads the upstream tool list and offers each tool as
 * `<package>.<group>.<tool>`, so rights, preview, confirmation and the log work as for every other tool.
 *
 * A tool counts as reading when the upstream marks it `readOnlyHint`, or when the package names it in `read`;
 * everything else is a write: hidden from a new connection, and with a preview and a confirmation per call.
 *
 * The token setting takes the plain key, `Bearer <key>`, or the whole client configuration an app shows for its
 * MCP server (`{"mcpServers": {"x": {"url": …, "headers": {"Authorization": "Bearer …"}}}}`, as DomusVox does).
 * From that block CustosHome takes the key, and the address when the address setting is left empty.
 */

export const UPSTREAM_KIND = "mcpUpstream";

/** The content `mcpUpstream` of a package, as its manifest brings it. */
export interface Upstream {
  /** Key of the address setting, e.g. `url`. */
  address: string;
  /** Path of the MCP endpoint below the address, e.g. `/api/mcp`. */
  path: string;
  /** How CustosHome signs in at the upstream: a bearer token from a secret setting. */
  signIn: { kind: "token"; setting: string };
  /** The upstream tool name is split at this separator: the part before is the group, e.g. `intent__HassTurnOn`. */
  separator?: string;
  /** Group of tools without the separator; default `other`. */
  other?: string;
  /** Regular expressions of upstream tool names that only read, vouched for by the package. */
  read?: string[];
  /** Longest answer passed on to the assistant, in characters; default 20000. */
  limit?: number;
}

/** What "Test connection" does for a pass-through package: connect again and list the upstream tools. */
export const CHECK_TOOL = "tools/list";

/** The key and, if given, the endpoint from what was pasted into the token setting. */
export function signInFrom(text: string): { token: string | null; url: string | null } {
  const plain = text.trim();
  if (!plain.startsWith("{")) return { token: bearer(plain), url: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(plain);
  } catch {
    return { token: null, url: null };
  }
  let token: string | null = null;
  let url: string | null = null;
  // The first server in the block that carries a key; a block may also hold only the server itself.
  const visit = (x: unknown, depth: number) => {
    if (token || !x || typeof x !== "object" || Array.isArray(x) || depth > 4) return;
    const o = x as Record<string, unknown>;
    const headers = o.headers && typeof o.headers === "object" ? o.headers : null;
    const auth = headers
      ? Object.entries(headers).find(([k]) => k.toLowerCase() === "authorization")?.[1]
      : undefined;
    if (typeof auth === "string" && bearer(auth)) {
      token = bearer(auth);
      url = typeof o.url === "string" && /^https?:\/\//iu.test(o.url) ? o.url.trim() : null;
      return;
    }
    for (const v of Object.values(o)) visit(v, depth + 1);
  };
  visit(parsed, 0);
  return { token, url };
}

const bearer = (text: string): string | null =>
  text
    .trim()
    .replace(/^bearer\s+/iu, "")
    .trim() || null;

const NAME_PART = /^[a-z][a-z0-9_]{0,39}$/u;
const KEY = /^[a-z][a-z0-9_]{0,39}$/u;
const LIMIT = 20_000;
const RETRY_MS = 60_000;

/** Problems of an `mcpUpstream` content; none: it can be installed. */
export function checkUpstream(content: unknown): string[] {
  const problems: string[] = [];
  const o = content && typeof content === "object" && !Array.isArray(content) ? content : null;
  if (!o) return ["mcpUpstream must be a map."];
  const x = o as Record<string, unknown>;
  if (typeof x.address !== "string" || !KEY.test(x.address))
    problems.push("address: the key of the address setting.");
  if (typeof x.path !== "string" || !x.path.startsWith("/") || x.path.includes(".."))
    problems.push("path: a path that starts with /.");
  const signIn = x.signIn as Record<string, unknown> | undefined;
  if (
    !signIn ||
    signIn.kind !== "token" ||
    typeof signIn.setting !== "string" ||
    !KEY.test(signIn.setting)
  )
    problems.push("signIn: { kind: token, setting: <key of a secret setting> }.");
  if (x.separator !== undefined && (typeof x.separator !== "string" || !x.separator))
    problems.push("separator: a text.");
  if (x.other !== undefined && (typeof x.other !== "string" || !NAME_PART.test(x.other)))
    problems.push("other: a group name in lower case.");
  if (x.read !== undefined) {
    if (!Array.isArray(x.read)) problems.push("read: a list of patterns.");
    else
      for (const r of x.read)
        try {
          new RegExp(String(r), "u");
        } catch {
          problems.push(`read: ${String(r)} is not a pattern.`);
        }
  }
  if (x.limit !== undefined && (typeof x.limit !== "number" || x.limit < 100 || x.limit > 100_000))
    problems.push("limit: 100 to 100000 characters.");
  return problems;
}

/** `HassTurnOn` → `hass_turn_on`, `get-area` → `get_area`; null when nothing usable is left. */
export function snake(name: string): string | null {
  const s = name
    .replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
  if (!s) return null;
  return (/^[a-z]/u.test(s) ? s : `t_${s}`).slice(0, 40);
}

/** Where an upstream tool lands: `<package>.<group>.<tool>`, or null when the name does not fit. */
export function localName(pkg: string, upstream: Upstream, tool: string): string | null {
  const sep = upstream.separator;
  const at = sep ? tool.indexOf(sep) : -1;
  const group = at > 0 ? snake(tool.slice(0, at)) : (upstream.other ?? "other");
  const rest = snake(at > 0 && sep ? tool.slice(at + sep.length) : tool);
  if (!group || !rest) return null;
  const name = `${pkg}.${group}.${rest}`;
  return name.length <= 64 ? name : null;
}

interface UpstreamTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; title?: string };
}

interface Content {
  type: string;
  text?: string;
}

/** A connection to one upstream; `call` connects again once when the upstream forgot the session. */
/** The steps of the call running now, for the requests it sends to the upstream (#118). */
const steps = new AsyncLocalStorage<(step: ToolStep) => void>();

interface Link {
  client: Client;
  close(): Promise<void>;
}

export type UpstreamState =
  | { state: "connected"; tools: number }
  | { state: "not-set-up" }
  | { state: "failed"; reason: string };

export interface UpstreamsOptions {
  manager: Pick<PackageManager, "installed" | "contents" | "settingValues">;
  tools: McpTools;
  logger: Logger;
  /** For tests: the fetch the MCP client uses. */
  fetch?: typeof fetch;
  clock?: () => number;
}

/** All pass-through packages: their connections and the tools they bring. */
export class Upstreams {
  private readonly links = new Map<string, Link>();
  private readonly names = new Map<string, Set<string>>();
  private readonly states = new Map<string, UpstreamState>();
  private readonly titles = new Map<string, string>();
  private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();
  /** Why the last connection failed, kept only for "Test connection" (never logged, never in a tool answer). */
  private readonly problems = new Map<string, string>();
  private readonly busy = new Map<string, Promise<void>>();

  // A plain field, not a parameter property: Node runs this file with type stripping only (#40).
  private readonly o: UpstreamsOptions;

  constructor(o: UpstreamsOptions) {
    this.o = o;
  }

  /** The content kind for the package manager: checks, previews and applies `mcpUpstream`. */
  kind(): ContentKind {
    return {
      kind: UPSTREAM_KIND,
      label: "custoshome.kind.mcpUpstream",
      check: (content) => checkUpstream(content),
      preview: (content, before) => ({
        added: before ? [] : [describe(content)],
        changed:
          before && JSON.stringify(before) !== JSON.stringify(content) ? [describe(content)] : [],
        removed: [],
      }),
      apply: async (pkg, content) => {
        if (content === null) await this.drop(pkg.id);
        else this.later(pkg, 0);
      },
      kept: () => [],
    };
  }

  /** Connects every installed pass-through package; call once at the start. */
  async start(): Promise<void> {
    for (const p of await this.o.manager.installed())
      if ((await this.o.manager.contents(p.id))[UPSTREAM_KIND]) await this.connect(p);
  }

  /** After its settings were saved: connect again with the new address and token. */
  async refresh(id: string): Promise<void> {
    const p = (await this.o.manager.installed()).find((x) => x.id === id);
    if (p && (await this.o.manager.contents(id))[UPSTREAM_KIND]) await this.connect(p);
  }

  /**
   * "Test connection" of the Workbench for a pass-through package: connects again with the saved settings and
   * lists the upstream tools. Null when the package is no pass-through package, so its own code is asked.
   */
  async check(id: string): Promise<ConnectionCheck | null> {
    const p = (await this.o.manager.installed()).find((x) => x.id === id);
    if (!p || !(await this.o.manager.contents(id))[UPSTREAM_KIND]) return null;
    const started = Date.now();
    await this.connect(p);
    const ms = Date.now() - started;
    const state = this.states.get(id);
    if (state?.state === "connected") return { ok: true, ms, tool: CHECK_TOOL };
    const error =
      state?.state === "not-set-up"
        ? "the address or the key is missing"
        : (this.problems.get(id) ?? "not reachable");
    return { ok: false, ms, tool: CHECK_TOOL, error };
  }

  /** What each pass-through package is doing, for the status tool. */
  list(): { id: string; name: string; state: UpstreamState }[] {
    return [...this.states].map(([id, state]) => ({ id, name: this.titles.get(id) ?? id, state }));
  }

  async stop(): Promise<void> {
    for (const t of this.retries.values()) clearTimeout(t);
    this.retries.clear();
    for (const id of [...this.links.keys()]) await this.disconnect(id);
  }

  private later(pkg: PackageRef, ms: number) {
    clearTimeout(this.retries.get(pkg.id));
    const timer = setTimeout(() => {
      this.retries.delete(pkg.id);
      void this.connect(pkg);
    }, ms);
    timer.unref?.();
    this.retries.set(pkg.id, timer);
  }

  private async drop(id: string) {
    clearTimeout(this.retries.get(id));
    this.retries.delete(id);
    await this.disconnect(id);
    this.setTools(id, []);
    this.states.delete(id);
    this.titles.delete(id);
    this.problems.delete(id);
  }

  private async disconnect(id: string) {
    const link = this.links.get(id);
    this.links.delete(id);
    await link?.close().catch(() => {});
  }

  private async open(id: string, upstream: Upstream): Promise<Link | null> {
    const values = await this.o.manager.settingValues(id);
    const base = values[upstream.address];
    const secret = values[upstream.signIn.setting];
    const signIn = typeof secret === "string" ? signInFrom(secret) : { token: null, url: null };
    const token = signIn.token;
    // The address setting wins: CustosHome may reach the upstream at another address than the assistant app.
    const endpoint =
      typeof base === "string" && base.trim()
        ? `${base.trim().replace(/\/+$/u, "")}${upstream.path}`
        : signIn.url;
    if (!endpoint || !token) return null;
    const url = new URL(endpoint);
    const client = new Client({ name: "custoshome", version: VERSION });
    const plain = this.o.fetch ?? fetch;
    // Each request of a call goes into the call's steps (#118): host, method, status and sizes, never paths or bodies.
    const traced: typeof fetch = async (input, init) => {
      const trace = steps.getStore();
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      const sent = typeof init?.body === "string" ? Buffer.byteLength(init.body) : 0;
      try {
        const r = await plain(input, init);
        trace?.({
          kind: "net",
          method,
          host: url.host,
          status: r.status,
          count: 1,
          sent,
          received: Number(r.headers.get("content-length")) || 0,
        });
        return r;
      } catch (error) {
        trace?.({ kind: "net", method, host: url.host, status: null, count: 1, sent, received: 0 });
        throw error;
      }
    };
    const transport = new StreamableHTTPClientTransport(url, {
      authProvider: { token: async () => token },
      fetch: traced,
    });
    await client.connect(transport);
    return { client, close: () => client.close() };
  }

  /** One connection attempt at a time per package: saving the settings and a test may ask at once. */
  private connect(pkg: PackageRef): Promise<void> {
    const next = (this.busy.get(pkg.id) ?? Promise.resolve()).then(() => this.connectNow(pkg));
    const done = next.catch(() => {});
    this.busy.set(pkg.id, done);
    void done.then(() => {
      if (this.busy.get(pkg.id) === done) this.busy.delete(pkg.id);
    });
    return next;
  }

  private async connectNow(pkg: PackageRef): Promise<void> {
    const id = pkg.id;
    this.titles.set(id, pkg.name);
    const upstream = (await this.o.manager.contents(id))[UPSTREAM_KIND] as Upstream | undefined;
    if (!upstream || checkUpstream(upstream).length) return;
    await this.disconnect(id);
    try {
      const link = await this.open(id, upstream);
      if (!link) {
        this.setTools(id, []);
        this.states.set(id, { state: "not-set-up" });
        return;
      }
      this.links.set(id, link);
      this.problems.delete(id);
      const listed: UpstreamTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await link.client.listTools(cursor ? { cursor } : {});
        listed.push(...(page.tools as UpstreamTool[]));
        cursor = page.nextCursor;
      } while (cursor && listed.length < 500);
      const tools = this.toolsOf(id, pkg.name, upstream, listed);
      this.setTools(id, tools);
      this.states.set(id, { state: "connected", tools: tools.length });
      this.o.logger.info("Upstream connected", { package: id, tools: tools.length });
    } catch (error) {
      await this.disconnect(id);
      this.setTools(id, []);
      // Only the kind of error: a message of the upstream may echo the address or more.
      const reason = error instanceof Error ? error.name : "error";
      this.states.set(id, { state: "failed", reason });
      this.problems.set(id, problemOf(error));
      this.o.logger.warn("Upstream not reachable", { package: id, reason });
      this.later(pkg, RETRY_MS);
    }
  }

  private setTools(id: string, tools: McpTool[]) {
    const next = new Set(tools.map((t) => t.name));
    for (const name of this.names.get(id) ?? []) if (!next.has(name)) this.o.tools.remove(name);
    for (const tool of tools) this.o.tools.add(tool);
    this.names.set(id, next);
  }

  private toolsOf(
    id: string,
    title: string,
    upstream: Upstream,
    listed: UpstreamTool[],
  ): McpTool[] {
    const read = (upstream.read ?? []).map((r) => new RegExp(r, "u"));
    const limit = upstream.limit ?? LIMIT;
    const out: McpTool[] = [];
    const seen = new Set<string>();
    for (const t of listed) {
      const name = localName(id, upstream, t.name);
      if (!name || seen.has(name)) {
        this.o.logger.warn("Upstream tool left out", { package: id, tool: t.name.slice(0, 80) });
        continue;
      }
      seen.add(name);
      const reads = t.annotations?.readOnlyHint === true || read.some((r) => r.test(t.name));
      const label = (t.title ?? t.annotations?.title ?? t.name).slice(0, 80);
      const schema = t.inputSchema && t.inputSchema.type === "object" ? t.inputSchema : undefined;
      // A write is never sent twice: only a reading call is tried again after a broken connection.
      const call = async (input: Record<string, unknown>) =>
        this.call(id, t.name, input, limit, reads);
      out.push({
        name,
        title: { en: `${title}: ${label}`, de: `${title}: ${label}` },
        description: `${title} (through ${NAME}): ${(t.description ?? label).slice(0, 2000)}`,
        kind: reads ? "read" : "write",
        ...(schema ? { inputSchema: schema as McpTool["inputSchema"] & object } : {}),
        run: (input, context) =>
          context?.trace ? steps.run(context.trace, () => call(input)) : call(input),
        ...(reads
          ? {}
          : {
              preview: async (input: Record<string, unknown>) =>
                `Would call ${t.name} of ${title} with ${short(JSON.stringify(input), 600)}.`,
            }),
      });
    }
    return out;
  }

  private async linkOf(id: string, again: boolean): Promise<Link> {
    if (again) await this.refresh(id);
    let link = this.links.get(id);
    if (!link && !again) {
      await this.refresh(id);
      link = this.links.get(id);
    }
    if (!link) throw new Error("Upstream not connected");
    return link;
  }

  private async call(
    id: string,
    tool: string,
    input: Record<string, unknown>,
    limit: number,
    retry: boolean,
  ) {
    type Answer = { content?: Content[]; isError?: boolean };
    let result: Answer;
    try {
      result = (await (
        await this.linkOf(id, false)
      ).client.callTool({
        name: tool,
        arguments: input,
      })) as Answer;
    } catch (error) {
      if (!retry) {
        await this.refresh(id);
        throw error;
      }
      // The upstream restarted and forgot the session, or the connection broke: once more, newly connected.
      result = (await (
        await this.linkOf(id, true)
      ).client.callTool({
        name: tool,
        arguments: input,
      })) as Answer;
    }
    const text = (result.content ?? [])
      .map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type}]`))
      .join("\n");
    const answer = short(text, limit);
    // Marked as failed, so the assistant sees an error and the call does not count as done.
    return result.isError
      ? { text: `The system answered with an error: ${answer}`, failed: true as const }
      : answer;
  }
}

/**
 * Why a connection failed, for the person who tests it: the HTTP status or the network code, never the message
 * of the upstream (it may echo the address or more).
 */
function problemOf(error: unknown): string {
  if (!(error instanceof Error)) return "not reachable";
  const text = `${error.name} ${error.message}`;
  if (/unauthori[sz]ed|\b401\b/iu.test(text)) return "the key was not accepted (401)";
  if (/forbidden|\b403\b/iu.test(text)) return "the key may not do this (403)";
  if (/\b404\b|not found/iu.test(text)) return "no MCP server at this address (404)";
  const cause = (error as { cause?: { code?: unknown } }).cause;
  const code = typeof cause?.code === "string" ? cause.code : null;
  if (code === "ECONNREFUSED") return "nobody answers at this address (ECONNREFUSED)";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return `the name of the address is unknown (${code})`;
  if (code && /CERT|SSL|TLS|SELF_SIGNED/u.test(code))
    return `the certificate is not trusted (${code})`;
  if (code) return `not reachable (${code})`;
  const status = /\b([45]\d\d)\b/u.exec(error.message)?.[1];
  return status ? `the server answered ${status}` : `not reachable (${error.name})`;
}

const short = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max)}\n… (cut after ${max} characters)`;

function describe(content: unknown): string {
  const x = (content ?? {}) as Partial<Upstream>;
  return `MCP server at <${x.address ?? "?"}>${x.path ?? ""}`;
}
