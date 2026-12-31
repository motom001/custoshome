/**
 * One question for every smart home system (ADR 0003). Packages say in the content kind `home` which of their tools
 * answer in the shared language `home` 1 (`contents/home.yaml`: `{ key: "home.rooms.list:1", name: Rooms, tool:
 * rooms.list }`). CustosHome offers `home.rooms.list`, `home.devices.list` and `home.scenes.list`: each asks the
 * declared tool of every connection the caller may read, at once, and names the source of every entry. Nothing is
 * merged or stored; a source that fails or is too slow is named, the others still answer.
 */
import type { ContentKind, PackageRef } from "@basis-app/packages";
import type { McpTool, McpToolContext, McpToolResult, McpTools } from "@basis-app/server";
import { type Item, type Source, askEvery } from "./ask-every.ts";

/** The content kind a package declares its `home` tools in. */
export const HOME_KIND = "home";
/** The version of the shared language this CustosHome speaks. */
export const HOME_VERSION = 1;
/** Declarations per package, as for discovery signs. */
const DECLARATIONS_MAX = 20;
/** How long one source may take. */
export const SOURCE_MS = 5_000;

export const SHARED = ["rooms.list", "devices.list", "scenes.list"] as const;
export type Shared = (typeof SHARED)[number];

/** One tool of a package that answers a shared tool. */
export interface Declaration {
  shared: Shared;
  tool: string;
  name: string;
}

export type { Source };

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const TOOL = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/** `home.rooms.list:1` → the shared tool and the version; null when it is not one. */
export function parseHomeKey(key: string): { shared: Shared; version: number } | null {
  const m = /^home\.([a-z.]+):(\d+)$/.exec(key);
  if (!m || !(SHARED as readonly string[]).includes(m[1]!)) return null;
  return { shared: m[1] as Shared, version: Number(m[2]) };
}

/** Problems of a `home` content; none: it can be installed. */
export function checkHome(content: unknown): string[] {
  if (!Array.isArray(content)) return ["home must be a list."];
  if (content.length > DECLARATIONS_MAX) return [`home holds at most ${DECLARATIONS_MAX} entries.`];
  const problems: string[] = [];
  const seen = new Set<string>();
  content.forEach((x, i) => {
    if (!isObj(x)) return void problems.push(`entry ${i + 1} must be a map.`);
    const key = typeof x.key === "string" ? parseHomeKey(x.key) : null;
    if (!key)
      problems.push(
        `entry ${i + 1}: key must be home.<tool>:<version>, tool one of ${SHARED.join(", ")}.`,
      );
    else if (key.version !== HOME_VERSION)
      problems.push(
        `entry ${i + 1}: this CustosHome speaks home ${HOME_VERSION}, not ${key.version}.`,
      );
    else if (seen.has(key.shared))
      problems.push(`entry ${i + 1}: home.${key.shared} is named twice.`);
    else seen.add(key.shared);
    if (typeof x.name !== "string" || !x.name.trim())
      problems.push(`entry ${i + 1}: name is missing.`);
    if (typeof x.tool !== "string" || !TOOL.test(x.tool))
      problems.push(`entry ${i + 1}: tool must name a tool of the package, such as rooms.list.`);
  });
  return problems;
}

/** The declarations of a `home` content as installed; entries this CustosHome cannot use are left out. */
export function readHome(content: unknown): Declaration[] {
  if (!Array.isArray(content)) return [];
  const out: Declaration[] = [];
  for (const x of content.slice(0, DECLARATIONS_MAX)) {
    if (!isObj(x) || typeof x.key !== "string" || typeof x.tool !== "string") continue;
    const key = parseHomeKey(x.key);
    if (!key || key.version !== HOME_VERSION || !TOOL.test(x.tool)) continue;
    if (out.some((d) => d.shared === key.shared)) continue;
    out.push({
      shared: key.shared,
      tool: x.tool,
      name: typeof x.name === "string" ? x.name : x.tool,
    });
  }
  return out;
}

const LIST: Record<Shared, "rooms" | "devices" | "scenes"> = {
  "rooms.list": "rooms",
  "devices.list": "devices",
  "scenes.list": "scenes",
};

export interface HomeOptions {
  tools: McpTools;
  /** How long one source may take; default `SOURCE_MS`. */
  sourceMs?: number;
}

export class Home {
  /** Package id → its name and declarations. */
  private readonly declared = new Map<string, { name: string; tools: Declaration[] }>();
  private readonly o: HomeOptions;

  constructor(o: HomeOptions) {
    this.o = o;
  }

  /** The content kind for the package manager: checks `home`, names the tools in the preview, keeps the list. */
  kind(): ContentKind {
    const names = (c: unknown) => readHome(c).map((d) => `home.${d.shared}`);
    return {
      kind: HOME_KIND,
      label: "custoshome.kind.home",
      check: (content) => checkHome(content),
      preview: (content, before) => {
        const now = names(content);
        const was = new Set(before ? names(before) : []);
        return {
          added: now.filter((n) => !was.has(n)),
          changed: [],
          removed: [...was].filter((n) => !now.includes(n)),
        };
      },
      apply: async (pkg, content) => this.declare(pkg, content),
      kept: () => [],
    };
  }

  /** Takes the `home` content of a package (null: none any more) and offers the shared tools that now have a source. */
  declare(pkg: Pick<PackageRef, "id" | "name">, content: unknown): void {
    const tools = content === null ? [] : readHome(content);
    if (tools.length) this.declared.set(pkg.id, { name: pkg.name, tools });
    else this.declared.delete(pkg.id);
    this.sync();
  }

  /** The shared tools some package declares: offered while at least one does. */
  private sync(): void {
    for (const shared of SHARED) {
      const name = `home.${shared}`;
      const wanted = [...this.declared.values()].some((p) =>
        p.tools.some((t) => t.shared === shared),
      );
      if (wanted && !this.o.tools.get(name)) this.o.tools.add(this.tool(shared));
      if (!wanted && this.o.tools.get(name)) this.o.tools.remove(name);
    }
  }

  private tool(shared: Shared): McpTool {
    const filters = {
      room: { type: "string", description: "Only this room (or part of its name)." },
      kind: {
        type: "string",
        description: "Only this kind of device, such as dimmable_light or contact_sensor.",
      },
      query: { type: "string", description: "Only devices whose name contains this." },
    };
    const about: Record<Shared, { title: { en: string; de: string }; description: string }> = {
      "rooms.list": {
        title: { en: "Rooms of every system", de: "Räume aller Systeme" },
        description:
          "Lists the rooms of every connected smart home system (Home Assistant, Homey, Hue, Zigbee2MQTT …) in one answer, each with the system it comes from. A room known to two systems appears twice, once per source.",
      },
      "devices.list": {
        title: { en: "Devices of every system", de: "Geräte aller Systeme" },
        description:
          "Lists the devices of every connected smart home system in one answer, with room, kind after Matter and the system it comes from. Filter by room, kind or part of the name. The same device can appear once per system that knows it.",
      },
      "scenes.list": {
        title: { en: "Scenes of every system", de: "Szenen aller Systeme" },
        description:
          "Lists the scenes and moods of every connected smart home system in one answer, each with its room and the system it comes from.",
      },
    };
    return {
      name: `home.${shared}`,
      ...about[shared],
      kind: "read",
      inputSchema:
        shared === "devices.list"
          ? { type: "object", properties: filters, additionalProperties: false }
          : { type: "object", properties: {}, additionalProperties: false },
      summary: (input) => input,
      run: (input, context) => this.ask(shared, input, context),
    };
  }

  /** Asks every source of a shared tool the caller may read, at once. */
  async ask(
    shared: Shared,
    input: Record<string, unknown>,
    context: McpToolContext,
  ): Promise<McpToolResult> {
    const field = LIST[shared];
    const { items, sources, failed } = await askEvery({
      tools: this.o.tools,
      declared: this.declared.entries(),
      wanted: (d) => d.shared === shared,
      field,
      language: `home ${HOME_VERSION}`,
      sourceMs: this.o.sourceMs ?? SOURCE_MS,
      input,
      context,
    });
    items.sort(byRoomAndName);
    return {
      text: textOf(shared, items, sources, failed),
      data: { [field]: items, sources, failed },
      // Some sources are an answer; none at all is a failure.
      ...(failed.length && !sources.length ? { failed: true as const } : {}),
    };
  }
}

const text = (x: unknown) => (typeof x === "string" ? x : "");

/** By room (entries without one last), then name, then source: the same room of two systems stands together. */
function byRoomAndName(a: Item, b: Item): number {
  const room = (x: Item) => text(x.room) || text(x.name);
  const ra = text(a.room) ? 0 : 1;
  const rb = text(b.room) ? 0 : 1;
  return (
    ra - rb ||
    room(a).localeCompare(room(b)) ||
    text(a.name).localeCompare(text(b.name)) ||
    a.source.name.localeCompare(b.source.name)
  );
}

function textOf(
  shared: Shared,
  items: Item[],
  sources: Source[],
  failed: Array<Source & { reason: string }>,
): string {
  const lines: string[] = [];
  const what = LIST[shared];
  if (!sources.length && !failed.length)
    lines.push(`No smart home system you may read answers ${shared}.`);
  else {
    const from = sources.map((s) => s.name).join(", ");
    lines.push(
      items.length
        ? `${items.length} ${items.length === 1 ? what.slice(0, -1) : what} from ${from}:`
        : sources.length
          ? `No ${what} in ${from}.`
          : `No answer.`,
    );
  }
  for (const x of items) {
    const name = text(x.name) || "?";
    const where = text(x.room);
    if (shared === "rooms.list") {
      const inside = text(x.in);
      const n =
        typeof x.devices === "number"
          ? `: ${x.devices} ${x.devices === 1 ? "device" : "devices"}`
          : "";
      lines.push(`- ${name}${inside ? `, in ${inside}` : ""}${n} (${x.source.name})`);
    } else if (shared === "devices.list") {
      const kind = text(x.kind) || "other";
      const off = x.reachable === false ? ", not reachable" : "";
      lines.push(
        `- ${name} (${where || "no room"}, ${kind}${off}) (${x.source.name}, id ${text(x.id)})`,
      );
    } else {
      const active = x.active === true ? ", active" : "";
      lines.push(`- ${name}${where ? ` in ${where}` : ""}${active} (${x.source.name})`);
    }
  }
  for (const f of failed) lines.push(`Not answered: ${f.name}, ${f.reason}.`);
  return `${lines.join("\n")}\n`;
}
