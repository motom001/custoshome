/**
 * What the services of a home say about themselves (ADR 0004). Packages declare in the content kind `service`
 * (`contents/service.yaml`) which of their tools answer in the shared language `service` 1, and what helps for each
 * reason they name. CustosHome offers `service.items.list`, `service.sensors.list` and `service.help.list` and asks
 * every connection the caller may read at once. It passes the answers on as they are: what a state or a sensor means
 * is known to the package, what to do with it is up to the program that asks. It looks nothing up on the internet.
 */
import type { ContentKind, PackageRef } from "@basis-app/packages";
import {
  instancePath,
  type McpTool,
  type McpToolContext,
  type McpToolResult,
  type McpTools,
} from "@basis-app/server";
import { type Item, type Source, askEvery } from "./ask-every.ts";

/** The content kind a package declares its `service` tools and its help in. */
export const SERVICE_KIND = "service";
/** The version of the shared language this CustosHome speaks. */
export const SERVICE_VERSION = 1;
const ENTRIES_MAX = 200;
const TEXT_MAX = 500;
const STEPS_MAX = 10;
/** So many entries of a sensor are named in the text. */
const AFFECTED_SHOWN = 20;
/** How long one source may take: a FRITZ!Box is asked a dozen questions one after the other. */
export const SOURCE_MS = 20_000;

/** The questions a tool of a package answers. */
export const QUESTIONS = ["items", "sensors"] as const;
export type Question = (typeof QUESTIONS)[number];

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const TOOL = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/** One tool of a package that answers a question; a package may split its sensors over several. */
export interface Answering {
  question: Question;
  tool: string;
}

interface HelpText {
  name: string;
  means: string;
  steps: string[];
}

/** What a reason means and what helps, in English and German. */
export interface Help extends HelpText {
  reason: string;
  link: string | null;
  de: HelpText;
}

type Key = { question: Question } | { reason: string };

/** `service.items:1` or `service.help.not_reachable:1`; null when it is neither. */
export function parseServiceKey(key: unknown): (Key & { version: number }) | null {
  const m =
    typeof key === "string"
      ? /^service\.(?:(items|sensors)|help\.([a-z][a-z0-9_]{0,63})):(\d{1,6})$/.exec(key)
      : null;
  if (!m) return null;
  const version = Number(m[3]);
  return m[1] ? { question: m[1] as Question, version } : { reason: m[2]!, version };
}

const text = (x: unknown) => (typeof x === "string" ? x.trim() : "");
const isText = (x: unknown) => text(x) !== "" && text(x).length <= TEXT_MAX;
const isSteps = (x: unknown): x is string[] =>
  Array.isArray(x) && x.length > 0 && x.length <= STEPS_MAX && x.every(isText);
const isLink = (x: unknown) =>
  typeof x === "string" && x.length <= TEXT_MAX && x.startsWith("https://");

/** Problems of a `service` content; none: it can be installed. */
export function checkService(content: unknown): string[] {
  if (!Array.isArray(content)) return ["service must be a list."];
  if (content.length > ENTRIES_MAX) return [`service holds at most ${ENTRIES_MAX} entries.`];
  const problems: string[] = [];
  const seen = new Set<string>();
  content.forEach((x, i) => {
    const say = (problem: string) => void problems.push(`entry ${i + 1}: ${problem}`);
    if (!isObj(x)) return say("must be a map.");
    const key = parseServiceKey(x.key);
    if (!key)
      return say("key must be service.items:1, service.sensors:1 or service.help.<reason>:1.");
    if (key.version !== SERVICE_VERSION)
      return say(`this CustosHome speaks service ${SERVICE_VERSION}, not ${key.version}.`);
    if (!isText(x.name)) say("name is missing or too long.");
    const same = `${String(x.key)} ${"question" in key ? text(x.tool) : ""}`;
    if (seen.has(same)) say("is named twice.");
    seen.add(same);
    if ("question" in key) {
      if (typeof x.tool !== "string" || !TOOL.test(x.tool))
        say("tool must name a tool of the package, such as service.items.");
      return;
    }
    const de = isObj(x.de) ? x.de : {};
    if (!isText(x.means) || !isText(de.means) || !isText(de.name))
      say("name and means are needed in English and in German (de).");
    if (!isSteps(x.steps) || !isSteps(de.steps) || x.steps.length !== de.steps.length)
      say(`steps needs 1 to ${STEPS_MAX} texts, as many in German (de) as in English.`);
    if (x.link !== undefined && !isLink(x.link)) say("link must be an https address.");
  });
  return problems;
}

/** A `service` content as installed; entries this CustosHome cannot use are left out. */
export function readService(content: unknown): { tools: Answering[]; help: Help[] } {
  const out: { tools: Answering[]; help: Help[] } = { tools: [], help: [] };
  if (!Array.isArray(content)) return out;
  for (const x of content.slice(0, ENTRIES_MAX)) {
    if (checkService([x]).length) continue;
    const key = parseServiceKey(x.key)!;
    if ("question" in key) {
      const { question } = key;
      if (!out.tools.some((t) => t.question === question && t.tool === x.tool))
        out.tools.push({ question, tool: x.tool });
    } else if (!out.help.some((h) => h.reason === key.reason))
      out.help.push({
        reason: key.reason,
        name: x.name,
        means: x.means,
        steps: x.steps,
        link: x.link ?? null,
        de: { name: x.de.name, means: x.de.means, steps: x.de.steps },
      });
  }
  return out;
}

export interface ServicesOptions {
  tools: McpTools;
  /** How long one source may take; default `SOURCE_MS`. */
  sourceMs?: number;
}

const NAMES = ["service.items.list", "service.sensors.list", "service.help.list"] as const;

export class Services {
  /** Package id → its name, its answering tools and its help. */
  private readonly declared = new Map<string, { name: string; tools: Answering[]; help: Help[] }>();
  private readonly o: ServicesOptions;

  constructor(o: ServicesOptions) {
    this.o = o;
  }

  /** The content kind for the package manager. */
  kind(): ContentKind {
    const names = (c: unknown) => {
      const { tools, help } = readService(c);
      return [...tools.map((t) => t.tool), ...help.map((h) => h.name)];
    };
    return {
      kind: SERVICE_KIND,
      label: "custoshome.kind.service",
      check: (content) => checkService(content),
      preview: (content, before) => {
        const now = names(content);
        const was = before ? names(before) : [];
        return {
          added: now.filter((n) => !was.includes(n)),
          changed: [],
          removed: was.filter((n) => !now.includes(n)),
        };
      },
      apply: async (pkg, content) => this.declare(pkg, content),
      kept: () => [],
    };
  }

  /** Takes the `service` content of a package (null: none any more). */
  declare(pkg: Pick<PackageRef, "id" | "name">, content: unknown): void {
    const read = readService(content);
    if (read.tools.length) this.declared.set(pkg.id, { name: pkg.name, ...read });
    else this.declared.delete(pkg.id);
    const all = [this.itemsTool(), this.sensorsTool(), this.helpTool()];
    for (const name of NAMES) {
      const wanted =
        name === "service.sensors.list"
          ? [...this.declared.values()].some((p) => p.tools.some((t) => t.question === "sensors"))
          : this.declared.size > 0;
      if (wanted && !this.o.tools.get(name)) this.o.tools.add(all.find((t) => t.name === name)!);
      if (!wanted && this.o.tools.get(name)) this.o.tools.remove(name);
    }
  }

  private itemsTool(): McpTool {
    return {
      name: "service.items.list",
      title: { en: "State and version of every service", de: "Zustand und Version aller Dienste" },
      description:
        "Lists what the connected systems have to watch (containers, devices, apps, repositories …) in one answer, each with its state (ok, degraded, down, unknown), the reasons, the running version and where it comes from. What helps for a reason: service.help.list.",
      kind: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: (_input, context) => this.ask("items", context),
    };
  }

  private sensorsTool(): McpTool {
    return {
      name: "service.sensors.list",
      title: { en: "Sensors of every service", de: "Messwerte aller Dienste" },
      description:
        "Lists the values the connected systems offer to watch (internet line, access points, clients, alerts …) in one answer, each with unit, the range that counts as normal where there is one, the entries it is about where the package names them (affected: which devices do not answer, which updates wait), and where it comes from.",
      kind: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: (_input, context) => this.ask("sensors", context),
    };
  }

  private helpTool(): McpTool {
    return {
      name: "service.help.list",
      title: { en: "What helps when a service has a problem", de: "Was bei Störungen hilft" },
      description:
        "Says for the reasons service.items.list names what they mean and which steps help, in order, in English and German. Filter by package and reason.",
      kind: "read",
      inputSchema: {
        type: "object",
        properties: {
          package: { type: "string", description: "Only this package, such as fritzbox." },
          reason: { type: "string", description: "Only this reason, such as not_reachable." },
        },
        additionalProperties: false,
      },
      summary: (input) => input,
      run: (input, context) => this.help(input, context),
    };
  }

  private async ask(question: Question, context: McpToolContext): Promise<McpToolResult> {
    const at = new Date().toISOString();
    const { items, sources, failed } = await askEvery({
      tools: this.o.tools,
      declared: this.declared.entries(),
      wanted: (d) => d.question === question,
      field: question,
      language: `service ${SERVICE_VERSION}`,
      sourceMs: this.o.sourceMs ?? SOURCE_MS,
      input: {},
      context,
    });
    return {
      text: textOf(question, items, sources, failed),
      data: { at, [question]: items, sources, failed },
      ...(failed.length && !sources.length ? { failed: true as const } : {}),
    };
  }

  /** The help of the packages of which the caller may read at least one answer. */
  private async help(
    input: Record<string, unknown>,
    { may }: McpToolContext,
  ): Promise<McpToolResult> {
    const help: Array<Help & { package: string }> = [];
    for (const [id, p] of [...this.declared].sort(([a], [b]) => a.localeCompare(b))) {
      if (input.package !== undefined && input.package !== id) continue;
      if (!(await this.mayAny(id, p.tools, may))) continue;
      for (const h of p.help)
        if (input.reason === undefined || input.reason === h.reason)
          help.push({ package: id, ...h });
    }
    const lines = help.map(
      (h) =>
        `- ${h.package}, ${h.reason}: ${h.means}\n${h.steps.map((s, i) => `  ${i + 1}. ${s}\n`).join("")}${h.link ? `  ${h.link}\n` : ""}`,
    );
    return { text: lines.join("") || "No help for that.\n", data: { help } };
  }

  private async mayAny(
    id: string,
    tools: Answering[],
    may: McpToolContext["may"],
  ): Promise<boolean> {
    if (!may) return false;
    for (const t of tools) {
      const tool = this.o.tools.get(`${id}.${t.tool}`);
      if (!tool) continue;
      const paths = tool.instances?.length
        ? tool.instances.map((c) => instancePath(tool.name, c.id))
        : [tool.name];
      for (const path of paths) if ((await may(path)) !== "deny") return true;
    }
    return false;
  }
}

/** The entries a sensor is about, for the assistant; the whole list with its pages is in the data. */
function affectedText(affected: unknown): string {
  const named = (Array.isArray(affected) ? affected : [])
    .filter(isObj)
    .filter((a) => text(a.name))
    .map((a) => (text(a.detail) ? `${text(a.name)} (${text(a.detail)})` : text(a.name)));
  if (!named.length) return "";
  const more = named.length - AFFECTED_SHOWN;
  return `: ${named.slice(0, AFFECTED_SHOWN).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

function textOf(
  question: Question,
  items: Item[],
  sources: Source[],
  failed: Array<Source & { reason: string }>,
): string {
  const lines: string[] = [];
  if (!sources.length && !failed.length)
    lines.push("No system you may read says anything about its services.");
  for (const x of items) {
    const name = text(x.name) || "?";
    if (question === "items") {
      const reasons = (Array.isArray(x.reasons) ? x.reasons : [])
        .filter(isObj)
        .map((r) => (text(r.detail) ? `${text(r.id)} (${text(r.detail)})` : text(r.id)));
      lines.push(
        `- ${name}: ${text(x.status) || "unknown"}${reasons.length ? `, ${reasons.join(", ")}` : ""}` +
          `${text(x.version) ? `, version ${text(x.version)}` : ""} (${x.source.name}, id ${text(x.id)})`,
      );
    } else {
      const value = x.value === null || x.value === undefined ? "unknown" : String(x.value);
      lines.push(
        `- ${name}: ${value}${text(x.unit) ? ` ${text(x.unit)}` : ""} (${x.source.name})${affectedText(x.affected)}`,
      );
    }
  }
  if (!items.length && sources.length)
    lines.push(`Nothing from ${sources.map((s) => s.name).join(", ")}.`);
  for (const f of failed) lines.push(`Not answered: ${f.name}, ${f.reason}.`);
  return `${lines.join("\n")}\n`;
}
