/**
 * One question to every package that declares an answer to it (ADR 0003, ADR 0004): asks the declared tools of every
 * connection the caller may read, at once, and names the source of every entry. Nothing is merged or stored; a source
 * that fails or is too slow is named, the others still answer. What the entries mean is up to the packages.
 */
import {
  instancePath,
  mcpNameOf,
  type McpToolContext,
  type McpToolResult,
  type McpTools,
} from "@basis-app/server";

/** Where an entry comes from. */
export interface Source {
  package: string;
  /** The connection (ADR 0004), null for a package with one. */
  connection: string | null;
  /** For people and the assistant: the connection's name, or the package's. */
  name: string;
  /** Where a person opens the system in the browser; left out when the package does not know it. */
  address?: string;
}

export type Item = Record<string, unknown> & { source: Source };

export interface AskEvery<D extends { tool: string }> {
  tools: McpTools;
  /** Package id → its name and declarations. */
  declared: Iterable<[string, { name: string; tools: D[] }]>;
  /** The declarations that answer this question; a package may answer with several tools. */
  wanted: (declaration: D) => boolean;
  /** The list in the answer of each tool. */
  field: string;
  /** For people, when an answer has no such list: `home 1`. */
  language: string;
  /** How long one source may take. */
  sourceMs: number;
  input: Record<string, unknown>;
  context: McpToolContext;
}

export interface EveryAnswer {
  items: Item[];
  /** Who answered, each connection once. */
  sources: Source[];
  failed: Array<Source & { reason: string }>;
}

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

export async function askEvery<D extends { tool: string }>(o: AskEvery<D>): Promise<EveryAnswer> {
  const { context, field } = o;
  const { may } = context;
  const calls: Array<Promise<{ source: Source; items?: Item[]; failed?: string }>> = [];
  for (const [id, p] of [...o.declared].sort(([a], [b]) => a.localeCompare(b)))
    for (const d of p.tools.filter(o.wanted)) {
      const tool = o.tools.get(`${id}.${d.tool}`);
      if (!tool || tool.kind !== "read") {
        calls.push(
          Promise.resolve({
            source: { package: id, connection: null, name: p.name },
            failed: "its tool is not running",
          }),
        );
        continue;
      }
      const connections = tool.instances?.length ? tool.instances : [null];
      for (const c of connections) {
        const source: Source = { package: id, connection: c?.id ?? null, name: c?.name ?? p.name };
        const path = c ? instancePath(tool.name, c.id) : tool.name;
        calls.push(
          (async () => {
            // Only what the caller may read, by the rules of each connection (ADR 0003, decision 3).
            const decision = may ? await may(path) : "deny";
            if (decision === "deny") return { source };
            // One question cannot stand for several systems: the assistant asks this one by its own tool (#168).
            if (decision === "confirm")
              return {
                source,
                failed: `the person is asked before it is read, call ${mcpNameOf(tool)} for it`,
              };
            try {
              const answer: McpToolResult = await within(
                tool.run(c ? { ...o.input, instance: c.id } : { ...o.input }, {
                  actor: context.actor,
                  scopes: context.scopes,
                  ...(context.trace ? { trace: context.trace } : {}),
                }),
                o.sourceMs,
              );
              // The package says why it could not read its system (a refused key, an address nobody answers at).
              if (typeof answer !== "string" && answer.failed && !hasItems(answer.data?.[field]))
                return { source, failed: reasonOf(answer.text) };
              const data = typeof answer === "string" ? undefined : answer.data;
              const address = browserAddress(data?.address);
              if (address) source.address = address;
              const list = data?.[field];
              if (!Array.isArray(list))
                return { source, failed: `its answer is not in ${o.language}` };
              return { source, items: list.filter(isObj).map((x) => ({ ...x, source }) as Item) };
            } catch (error) {
              return {
                source,
                failed: error instanceof Timeout ? "no answer in time" : "its call failed",
              };
            }
          })(),
        );
      }
    }
  const answers = await Promise.all(calls);
  const sources = new Map<string, Source>();
  for (const a of answers)
    if (a.items) sources.set(`${a.source.package}|${a.source.connection ?? ""}`, a.source);
  return {
    items: answers.flatMap((a) => a.items ?? []),
    sources: [...sources.values()],
    failed: answers.filter((a) => a.failed).map((a) => ({ ...a.source, reason: a.failed! })),
  };
}

const ADDRESS_MAX = 300;

/** An address a package names for the browser; anything but a plain http(s) address is left out. */
function browserAddress(x: unknown): string | undefined {
  if (typeof x !== "string" || x.length > ADDRESS_MAX || /[\s\\?#]/u.test(x)) return undefined;
  const url = URL.parse(x);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
    return undefined;
  return url.href.replace(/\/+$/u, "");
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Timeout()), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

class Timeout extends Error {}

/** A package may mark an answer as failed and still list its device as not reachable: that is worth showing. */
const hasItems = (x: unknown) => Array.isArray(x) && x.length > 0;

/** The first line of a failed answer, without the full stop, as the reason a source did not answer. */
const reasonOf = (answer: string) =>
  (answer.trim().split("\n")[0] ?? "").slice(0, 200).replace(/\.$/u, "") || "its call failed";
