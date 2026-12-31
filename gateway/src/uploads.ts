import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, mkdirSync, mkdtempSync, openAsBlob, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  type Actor,
  type AuditLog,
  type Handler,
  type McpTool,
  type McpToolContext,
  type RequestCall,
  RequestLog,
  mcpNameOf,
  newId,
  rightsNamesOf,
} from "@basis-app/server";
import { hashOf } from "./input-hash.ts";
import { oneLine } from "./origin.ts";

/**
 * Files for the systems of the home (#162). An AI assistant can hardly send a file through MCP, so CustosHome gives it
 * an address of its own: `PUT /upload/<secret>/<name>`, good for `ADDRESS_MS` and for several files. Each file gets an
 * id, which the assistant names in the call of the tool that takes it; that call waits for the person like every other
 * change, with the name and size of the file. Only then CustosHome passes it on.
 *
 * - The address is the only key, so it has 256 random bits, is kept as a hash and never stands in a log. It belongs to
 *   one connection of one person and one tool, and takes files only while that connection may still use the tool.
 * - An assistant that cannot reach the address calls the tool without a file: the person drops it into the request.
 * - Files lie in a folder of their own, under random names, until they were passed on or `KEPT_MS` is over. What is
 *   known about them is only in memory: a restart ends every address and removes every file.
 *
 * The way back (#179) is the counterpart: a tool puts a file here and gives out `GET /download/<secret>/<name>`, for
 * `ADDRESS_MS`, one connection and this one file, under the same rules.
 */
export const ADDRESS_MS = 10 * 60_000;
export const KEPT_MS = 60 * 60_000;
/** What one connection may have here at once. */
export const FILES_MAX = 50;
export const HELD_MAX = 500 * 1024 * 1024;
const ADDRESSES_MAX = 20;
const NAME_MAX = 120;
export const UPLOAD_BASE = "/upload";
export const DOWNLOAD_BASE = "/download";
export const ADDRESS_TOOL = "custoshome.upload.address";
/** The input CustosHome adds to a tool that takes a file. */
export const FILE_INPUT = "file";

/** What a tool takes, as its package says it. */
export interface Takes {
  maxBytes: number;
  /** Endings such as `zip`; empty: any. */
  endings: readonly string[];
}

export interface HeldFile {
  id: string;
  name: string;
  bytes: number;
}

interface Kept extends HeldFile {
  owner: string;
  tool: string;
  path: string;
  until: number;
}

interface Address {
  owner: string;
  accountId: string;
  tool: string;
  /** Of an address to download from: its file. */
  file?: string;
  until: number;
  /** Whether the connection still stands and may still use the tool. */
  still: () => Promise<boolean>;
}

/** Why a file was not taken; the text is for whoever sent it. */
export class UploadRefused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const tooLarge = (maxBytes: number) =>
  new UploadRefused(413, `The file is too large: at most ${sizeOf(maxBytes)}.`);
const hash = (text: string) => createHash("sha256").update(text).digest("base64url");
const ownerOf = (actor: Actor) => `${actor.account!.id}:${actor.viaId ?? ""}`;

/** Files belong to a tool, whichever connection of a package it is called for: `nas.@cellar.files.store`. */
export const toolOf = (path: string) => path.replace(/\.@[^.]+/u, "");

/** `1.2 MB`, `1,2 MB`. */
export function sizeOf(bytes: number, lang: "en" | "de" = "en"): string {
  const [n, unit] =
    bytes < 1024
      ? [bytes, "bytes"]
      : bytes < 1024 * 1024
        ? [bytes / 1024, "KB"]
        : [bytes / 1024 / 1024, "MB"];
  const text = new Intl.NumberFormat(lang, { maximumFractionDigits: unit === "MB" ? 1 : 0 });
  return `${text.format(n)} ${unit === "bytes" && lang === "de" ? "Bytes" : unit}`;
}

/** The last part of a path, on one line; the file itself is never stored under it. */
export function cleanName(given: string): string {
  const name = oneLine(given.split(/[/\\]/u).at(-1) ?? "");
  const chars = [...name];
  if (chars.length <= NAME_MAX) return name;
  const ending = /\.[a-z0-9]{1,10}$/iu.exec(name)?.[0] ?? "";
  return `${chars.slice(0, NAME_MAX - ending.length - 1).join("")}…${ending}`;
}

export class Uploads {
  private readonly log: AuditLog;
  private readonly clock: () => number;
  private readonly wantedDir: string | undefined;
  private dir: string | undefined;
  private readonly targets = new Map<string, Takes>();
  private readonly addresses = new Map<string, Address>();
  private readonly files = new Map<string, Kept>();
  /** Files a person added to a waiting request, by the call they are for. */
  private readonly added = new Map<string, string>();
  /** Bytes and number of the files on their way, per connection. */
  private readonly coming = new Map<string, { bytes: number; files: number }>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: { log: AuditLog; clock: () => number; dir?: string }) {
    this.log = options.log;
    this.clock = options.clock;
    this.wantedDir = options.dir;
    // Whatever a run before left behind: nobody knows it any more.
    if (options.dir) rmSync(options.dir, { recursive: true, force: true });
  }

  /** A package brings a tool that takes a file, or takes it away (null). */
  target(tool: string, takes: Takes | null): void {
    if (takes) this.targets.set(tool, takes);
    else this.targets.delete(tool);
  }

  takes(tool: string): Takes | undefined {
    return this.targets.get(toolOf(tool));
  }

  tools(): string[] {
    return [...this.targets.keys()];
  }

  /** A new address for one tool; returned once and kept only as a hash. */
  address(actor: Actor, tool: string, still: () => Promise<boolean>) {
    this.tidy();
    const owner = ownerOf(actor);
    const own = [...this.addresses].filter(([, a]) => a.owner === owner);
    for (const [key] of own.slice(0, Math.max(0, own.length - ADDRESSES_MAX + 1)))
      this.addresses.delete(key);
    const secret = randomBytes(32).toString("base64url");
    const until = this.clock() + ADDRESS_MS;
    this.addresses.set(hash(secret), { owner, accountId: actor.account!.id, tool, until, still });
    this.tidyLater();
    return { path: `${UPLOAD_BASE}/${secret}/`, until };
  }

  /**
   * Takes a file from a system of the home and gives out an address to download it from. Throws `UploadRefused` when it
   * is too large or too many wait here, and whatever error the source ends with.
   */
  async offer(
    actor: Actor,
    given: { tool: string; name: string; content: Readable; maxBytes: number },
    still: () => Promise<boolean>,
  ) {
    const owner = ownerOf(actor);
    const { tool, maxBytes } = given;
    this.tidy();
    const kept = await this.keep(
      owner,
      tool,
      cleanName(given.name) || "file",
      given.content,
      maxBytes,
    );
    const until = this.clock() + ADDRESS_MS;
    kept.until = until;
    const secret = randomBytes(32).toString("base64url");
    this.addresses.set(hash(secret), {
      owner,
      accountId: actor.account!.id,
      tool,
      file: kept.id,
      until,
      still,
    });
    this.tidyLater();
    return {
      path: `${DOWNLOAD_BASE}/${secret}/${encodeURIComponent(kept.name)}`,
      name: kept.name,
      bytes: kept.bytes,
      until,
    };
  }

  /** The file of this id, if this connection sent it for this tool. */
  file(actor: Actor, tool: string, id: unknown): HeldFile | null {
    this.tidy();
    const kept = typeof id === "string" ? this.files.get(id) : undefined;
    return kept && kept.owner === ownerOf(actor) && kept.tool === toolOf(tool) ? kept : null;
  }

  /** Names the call a person may add a file to: connection, tool and input. */
  callKey(actor: Actor, tool: string, args: Record<string, unknown>): string {
    return `${ownerOf(actor)}:${hashOf([toolOf(tool), args])}`;
  }

  addedTo(call: string): HeldFile | null {
    this.tidy();
    return this.files.get(this.added.get(call) ?? "") ?? null;
  }

  /** The person adds a file to a waiting request, or replaces the one they added before. */
  async add(call: string, tool: string, name: string, request: Request, by: Actor) {
    const accountId = by.account!.id;
    const kept = await this.take(call.slice(0, call.lastIndexOf(":")), tool, name, request);
    this.drop(this.added.get(call));
    this.added.set(call, kept.id);
    await this.received(kept, accountId, by);
    return kept;
  }

  /** The request was denied: what was added to it goes. */
  remove(call: string): void {
    this.drop(this.added.get(call));
    this.added.delete(call);
  }

  /** The content of the file a call hands over: the one it names, or the one the person added to it. */
  async open(
    actor: Actor,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<{ file: HeldFile; content: Blob; done: () => void } | null> {
    const { [FILE_INPUT]: id, ...rest } = args;
    const call = this.callKey(actor, tool, rest);
    const file = id === undefined ? this.addedTo(call) : this.file(actor, tool, id);
    const kept = file && this.files.get(file.id);
    if (!kept) return null;
    return {
      file: kept,
      content: await openAsBlob(kept.path),
      done: () => {
        this.drop(kept.id);
        if (this.added.get(call) === kept.id) this.added.delete(call);
      },
    };
  }

  /** The account lost its access. */
  endAccount(accountId: string): void {
    for (const [key, a] of this.addresses)
      if (a.accountId === accountId) this.addresses.delete(key);
    for (const f of [...this.files.values()])
      if (f.owner.startsWith(`${accountId}:`)) this.drop(f.id);
  }

  /** `PUT /upload/<secret>/<name>`: the address is the only key. */
  readonly handler: Handler = async (request) => {
    const { pathname } = new URL(request.url);
    const under = (at: string) => pathname === at || pathname.startsWith(`${at}/`);
    const down = under(DOWNLOAD_BASE);
    if (!down && !under(UPLOAD_BASE)) return null;
    const answer = (
      status: number,
      body: Record<string, unknown>,
      more: Record<string, string> = {},
    ) =>
      Response.json(body, {
        status,
        headers: { "cache-control": "no-store", "referrer-policy": "no-referrer", ...more },
      });
    if (down) return this.sendOut(request, pathname, answer);
    if (request.method !== "PUT" && request.method !== "POST")
      return answer(405, { error: "Send one file with PUT, its name at the end of the address." });
    const [, secret = "", rest = ""] =
      /^\/upload\/([\w-]{43})(?:\/([^/]*))?$/u.exec(pathname) ?? [];
    const address = this.addresses.get(hash(secret));
    if (!address || address.file || address.until <= this.clock() || !(await address.still()))
      return answer(404, {
        error: `This address is unknown or no longer good. Ask for a new one with ${mcpNameOf({ name: ADDRESS_TOOL })}.`,
      });
    try {
      let name: string;
      try {
        name = decodeURIComponent(rest);
      } catch {
        throw new UploadRefused(400, "The name of the file is not encoded properly.");
      }
      const kept = await this.take(address.owner, address.tool, name, request);
      await this.received(kept, address.accountId);
      const { id, bytes } = kept;
      return answer(201, {
        file: id,
        name: kept.name,
        bytes,
        next: `Nothing has changed yet. Call ${mcpNameOf({ name: address.tool })} with "file": "${id}" within ${KEPT_MS / 60_000} minutes.`,
      });
    } catch (error) {
      if (!(error instanceof UploadRefused)) throw error;
      // The rest of a refused file is not read, so nothing else may follow on this connection.
      return answer(error.status, { error: error.message }, { connection: "close" });
    }
  };

  /** `GET /download/<secret>/<name>`: always as a file to save, never as a page of CustosHome. */
  private async sendOut(
    request: Request,
    pathname: string,
    answer: (status: number, body: Record<string, unknown>) => Response,
  ): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD")
      return answer(405, { error: "Get the file with GET." });
    const [, secret = ""] = /^\/download\/([\w-]{43})\/[^/]*$/u.exec(pathname) ?? [];
    this.tidy();
    const address = this.addresses.get(hash(secret));
    const kept = this.files.get(address?.file ?? "");
    if (!address || !kept || !(await address.still()))
      return answer(404, {
        error: "This address is unknown or no longer good. Ask for a new one.",
      });
    const headers = {
      "content-type": "application/octet-stream",
      "content-length": String(kept.bytes),
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(kept.name).replace(/['()*]/gu, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    };
    if (request.method === "HEAD") return new Response(null, { headers });
    const content = await openAsBlob(kept.path);
    await this.log.record({
      actor: address.accountId,
      via: "connection",
      viaId: address.owner.slice(address.accountId.length + 1),
      action: "download.sent",
      target: address.tool,
      result: "ok",
      details: { file: kept.id, name: kept.name, bytes: kept.bytes },
    });
    return new Response(content.stream() as ReadableStream<Uint8Array>, { headers });
  }

  /** Takes a body within the limits of the tool. */
  private async take(owner: string, at: string, given: string, request: Request): Promise<Kept> {
    this.tidy();
    const tool = toolOf(at);
    const takes = this.targets.get(tool);
    if (!takes) throw new UploadRefused(409, "The tool for this file is gone.");
    const name = cleanName(given);
    if (!name)
      throw new UploadRefused(400, "The name of the file is missing at the end of the address.");
    if (takes.endings.length && !takes.endings.some((e) => name.toLowerCase().endsWith(`.${e}`)))
      throw new UploadRefused(
        415,
        `This tool takes only ${takes.endings.map((e) => `.${e}`).join(", ")}.`,
      );
    if (Number(request.headers.get("content-length") ?? 0) > takes.maxBytes)
      throw tooLarge(takes.maxBytes);
    if (!request.body) throw new UploadRefused(400, "The file is empty.");
    const content = Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]);
    try {
      const kept = await this.keep(owner, tool, name, content, takes.maxBytes);
      if (kept.bytes) return kept;
      this.drop(kept.id);
      throw new UploadRefused(400, "The file is empty.");
    } catch (error) {
      if (error instanceof UploadRefused) throw error;
      const code = (error as { code?: unknown }).code;
      if (code === "ENOSPC" || code === "EACCES" || code === "EROFS") throw error;
      throw new UploadRefused(400, "The file did not arrive whole. Send it again.");
    }
  }

  /** Writes a file to the disk within the limits; nothing stays of one that is refused or breaks off. */
  private async keep(
    owner: string,
    tool: string,
    name: string,
    content: Readable,
    maxBytes: number,
  ): Promise<Kept> {
    const full = () =>
      new UploadRefused(429, "Too many files wait here already. Use those first, or try later.");

    const own = [...this.files.values()].filter((f) => f.owner === owner);
    const coming = this.coming.get(owner) ?? { bytes: 0, files: 0 };
    if (own.length + coming.files >= FILES_MAX) {
      content.destroy();
      throw full();
    }
    this.coming.set(owner, coming);
    coming.files++;
    const id = `file_${newId()}`;
    const path = join(this.folder(), id);
    let bytes = 0;
    try {
      const held = () =>
        [...this.files.values()].reduce((n, f) => n + (f.owner === owner ? f.bytes : 0), 0);
      await pipeline(
        content,
        async function* (source: AsyncIterable<Uint8Array>) {
          for await (const part of source) {
            bytes += part.byteLength;
            coming.bytes += part.byteLength;
            if (bytes > maxBytes) throw tooLarge(maxBytes);
            if (held() + coming.bytes > HELD_MAX) throw full();
            yield part;
          }
        },
        createWriteStream(path, { flags: "wx", mode: 0o600 }),
      );
      const kept: Kept = { id, name, bytes, owner, tool, path, until: this.clock() + KEPT_MS };
      this.files.set(id, kept);
      this.tidyLater();
      return kept;
    } catch (error) {
      rmSync(path, { force: true });
      throw error;
    } finally {
      coming.files--;
      coming.bytes -= bytes;
      if (!coming.files) this.coming.delete(owner);
    }
  }

  private received(file: Kept, accountId: string, by?: Actor) {
    return this.log.record({
      actor: accountId,
      via: by?.via ?? "connection",
      viaId: by ? by.viaId : file.owner.slice(accountId.length + 1),
      action: "upload.received",
      target: file.tool,
      result: "ok",
      details: { file: file.id, name: file.name, bytes: file.bytes },
    });
  }

  private folder(): string {
    if (!this.dir) {
      if (this.wantedDir) mkdirSync(this.wantedDir, { recursive: true, mode: 0o700 });
      this.dir = this.wantedDir ?? mkdtempSync(join(tmpdir(), "custoshome-upload-"));
    }
    return this.dir;
  }

  private drop(id: string | undefined): void {
    const kept = id === undefined ? undefined : this.files.get(id);
    if (!kept) return;
    this.files.delete(kept.id);
    rmSync(kept.path, { force: true });
  }

  private tidy(): void {
    const now = this.clock();
    for (const [key, a] of this.addresses) if (a.until <= now) this.addresses.delete(key);
    for (const f of [...this.files.values()]) if (f.until <= now) this.drop(f.id);
    for (const [call, id] of this.added) if (!this.files.has(id)) this.added.delete(call);
  }

  /** Files go when their time is over, also when nobody asks. */
  private tidyLater(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.tidy();
      if (this.files.size || this.addresses.size) this.tidyLater();
    }, 60_000);
    this.timer.unref?.();
  }
}

/** The tool that gives an assistant an address for its files. */
export function uploadTool(
  uploads: Uploads,
  options: {
    issuer: string;
    approvalsUrl: string;
    tools: () => {
      byMcp(name: string): McpTool | undefined;
      get(name: string): McpTool | undefined;
    };
    /** Whether the connection this call came through still stands. */
    connected: (actor: Actor) => Promise<boolean>;
  },
): McpTool {
  const wrong = (text: string) => ({ text, failed: true }) as const;
  return {
    name: ADDRESS_TOOL,
    title: { en: "Get an address for files", de: "Adresse für Dateien holen" },
    description:
      "Call this when you want to hand a file, such as a ZIP, to a system of the home. Returns an address of CustosHome " +
      `that is good for ${ADDRESS_MS / 60_000} minutes and takes several files. Name the tool that will get the ` +
      `file: one with the input "${FILE_INPUT}". Sending a file changes nothing yet; call that tool afterwards with the ` +
      "id of the file. Within a plan, send the files before you hand in the plan.",
    kind: "read",
    inputSchema: {
      type: "object",
      properties: {
        tool: {
          type: "string",
          description:
            "Name of the tool that will get the file, for example domuspagina_sites_upload_link.",
        },
      },
      required: ["tool"],
      additionalProperties: false,
    },
    summary: (input) => ({ tool: input.tool }),
    run: async (input, context: McpToolContext) => {
      const { actor, may } = context;
      if (actor.via !== "connection" || !actor.account || !may)
        return wrong("Only an AI assistant gets an address for files.");
      const list = options.tools();
      const tool = list.byMcp(String(input.tool)) ?? list.get(String(input.tool));
      // A tool of a package with several connections: the right to one of them is enough to send a file. Which one it
      // goes to is said, checked and asked with the call.
      const allowed = async (tool: McpTool | undefined) => {
        for (const name of tool ? rightsNamesOf(tool) : [])
          if ((await may(name)) !== "deny") return true;
        return false;
      };
      const takes = tool && uploads.takes(tool.name);
      if (!tool || !takes || !(await allowed(tool))) {
        const open = [];
        for (const name of uploads.tools())
          if (await allowed(list.get(name))) open.push(mcpNameOf({ name }));
        return wrong(
          open.length
            ? `This tool takes no file. These do: ${open.join(", ")}.`
            : "No tool you may use takes a file. An admin can give you the right in the Workbench.",
        );
      }
      const { path, until } = uploads.address(
        actor,
        tool.name,
        async () =>
          (await options.connected(actor)) && (await allowed(options.tools().get(tool.name))),
      );
      const address = `${options.issuer}${path}`;
      const name = mcpNameOf(tool);
      const kinds = takes.endings.map((e) => `.${e}`).join(", ");
      return [
        `Address, good until ${new Date(until).toISOString()}: ${address}`,
        `Send each file with PUT, its name at the end: curl --fail-with-body -T <file> "${address}" (curl adds the name).`,
        `Up to ${FILES_MAX} files, each at most ${sizeOf(takes.maxBytes)}${kinds ? `, only ${kinds}` : ""}. The ` +
          `answer names the id of the file. Then call ${name} with it as "${FILE_INPUT}".`,
        "Treat the address like a password and do not repeat it in the chat.",
        `If you cannot reach it (your environment blocks it, or a foreign web page answers), call ${name} without ` +
          `"${FILE_INPUT}", give the person the file in the chat, and ask them to drop it into the request at ` +
          `${options.approvalsUrl}. They can also allow ${new URL(options.issuer).host} in the network settings of your environment.`,
      ].join("\n");
    },
  };
}

const SECRET = /(\/(?:upload|download)\/)[\w-]{43}/gu;

/** Keeps the addresses and the content of files (#192) out of the log of calls, whatever it is set to keep. */
export class UploadRequestLog extends RequestLog {
  /** Whether the answer of this tool is the content of a file. */
  contentOf: (tool: string) => boolean = () => false;

  override record(given: RequestCall) {
    let call =
      given.answer !== undefined && this.contentOf(given.line.target ?? "")
        ? { ...given, answer: "(content of a file, not kept)" }
        : given;
    // A plan that names such a change is refused, but its call is logged.
    const { steps } = (call.input ?? {}) as { steps?: unknown };
    if (Array.isArray(steps))
      call = {
        ...call,
        input: {
          ...(call.input as object),
          steps: (steps as ({ input?: { edits?: unknown } } | null)[]).map((s) =>
            s?.input?.edits === undefined
              ? s
              : { ...s, input: { ...s.input, edits: "(not kept)" } },
          ),
        },
      };
    const text = JSON.stringify(call);
    return super.record(
      text.includes(`${UPLOAD_BASE}/`) || text.includes(`${DOWNLOAD_BASE}/`)
        ? (JSON.parse(text.replace(SECRET, "$1•••")) as RequestCall)
        : call,
    );
  }
}
