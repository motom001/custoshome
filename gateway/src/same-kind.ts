import { createHash } from "node:crypto";
import {
  type Actor,
  type ApprovalRequest,
  type McpTool,
  type Release,
  type Right,
  type RightsColumn,
  type Store,
  newId,
} from "@basis-app/server";
import type { LineChange } from "./text-edits.ts";
import type { Origin } from "./origin.ts";
import type { Hint } from "./request-history.ts";
import type { Covering, RunsOfRelease } from "./release-runs.ts";

/**
 * "Allow everything of this kind for 15 minutes" (#158): on a request, the person lets the assistant repeat this one
 * kind of change without asking, also when it deletes.
 *
 * Same kind = same connection of the assistant, same tool, same connection of the package and the same choices in the
 * input: every input with fixed values (`action: delete`, `what: area`), the input its rights go by, and what names a
 * target in a tool for any endpoint. Free text such as the name of an entry may differ.
 */
export const SAME_MINUTES = 15;

const RELEASE = "same-kind.release";
/** Free text that says what a call does, not to which entry: a different one is a different kind of change. */
export const DECIDES = ["path", "call", "service", "soap_action", "type", "endpoint"];
const VALUE_MAX = 200;

type Title = { en: string; de: string };

export interface Kind {
  /** Tool and choices, hashed. */
  key: string;
  /** The choices as the person sees them, for example `delete`, `area`. */
  choices: string[];
  /** The inputs `choices` shows whole; an address without its ids is not one of them. */
  whole?: string[];
}

/** One call of one connection, to find it again when it is allowed along with another. */
export interface CallMark {
  connection: string;
  call: string;
}

/**
 * A title that carries the kind and the origin through the stored request of `@basis-app/server`, which keeps it as it
 * is.
 */
/** The tool that hands in a plan. */
export const PROPOSE_TOOL = "custoshome.plan.propose";

interface KindTitle extends Title {
  kind?: Kind & { connection: string };
  origin?: Origin;
  mark?: CallMark;
  /** Of a call that hands a file over; null: the assistant sent it already. */
  file?: WantedFile | null;
  /** What the call acts on (#172). */
  act?: Omit<TableRow, "title">;
  /** The column of the table of rights in which an admin can end the questions for this tool. */
  lasting?: Lasting;
  /** Of a call that departs from its plan: the title without the warning, and what the plan allows. */
  departs?: PlanAllows & { title: Title };
}

/** What "always without asking" allows in the table of rights. */
export interface Lasting {
  column: RightsColumn;
  rights: readonly Right[];
}

/** What the plan allows that a call departs from. */
export interface PlanAllows {
  table: RightsTable[];
  /** The systems it may read. */
  reading: Title[];
}

/** One line of the excerpt of the table of rights on a card (#172). */
export interface TableRow {
  title: Title;
  /** What the action acts on: `area`, `light`. */
  choices: string[];
  rights: readonly Right[];
  /** The plan that runs allows it already. */
  allowed?: true;
}

/** The lines of one system. */
export interface RightsTable {
  system: Title;
  rows: TableRow[];
}

/** One step of a plan as the page lists it. */
export interface ShownStep {
  title: Title;
  system: Title;
  rights: readonly Right[];
  /** What it would do, in the words of its package; of a program with an API key the exact input. */
  text: string;
  /** When it is taken, as the caller puts it; never checked. */
  when?: string;
}

/** The file a request waits for (#162). */
export interface WantedFile {
  /** The call it belongs to, as `Uploads` names it. */
  call: string;
  maxBytes: number;
  endings: readonly string[];
}

/** What the page gets beside a request it can release by kind. */
export interface SameKind {
  /** Equal for requests one release covers. */
  id: string;
  choices: string[];
}

export interface Waiting extends ApprovalRequest {
  /**
   * This person may end the questions for good: the table of rights then allows the tool without asking, for this app.
   * `times`: how often they allowed the same lately.
   */
  lasting?: { times: number };
  /** Of a long plan; `preview` has every step. */
  overview?: string;
  sameKind?: SameKind;
  /** What the assistant says about itself (#160): shown, never checked. */
  origin?: Origin;
  /** The person adds a file before they allow this; `given`: the one they added. */
  file?: {
    maxBytes: number;
    endings: readonly string[];
    given?: { name: string; bytes: number };
  };
  /** The lines it changes in a text file (#192); null: they are no longer known. */
  changes?: LineChange[] | null;
  /** Asked every time: no release covers it. */
  always?: true;
  /** Which rights on what it asks for; a request from before an update has none. */
  table?: RightsTable[];
  /** It departs from the plan its assistant named; `table` also has what that plan allows. */
  departs?: true;
  /** The systems the plan may read, the one asked for or the one departed from. */
  reading?: Title[];
  /** Of a plan, as the assistant puts it; never checked. */
  purpose?: string;
  steps?: ShownStep[];
  /** Of a plan that allows its steps with exactly these inputs only. */
  exact?: true;
  /** What happened in the same chat before (#173). */
  hint?: Hint;
  /** Of a plan that takes the place of the running one. */
  replaces?: true;
}

export interface KindRelease extends Release {
  /** The tool and its choices; a release of a whole system or a plan has none. */
  sameKind?: { title: Title; choices: string[] };
  /** What ran through it (#164); a plan has none. */
  runs?: RunsOfRelease;
  /** Of a plan: the chat it says it comes from; shown, never checked. */
  chat?: string;
}

/** `/api/areas/12` and `/api/areas/13` are the same kind: a part with a digit is an id. Anything unusual stays. */
const withoutIds = (path: string) =>
  path
    .split("/")
    .map((part) => (/^[\w-]*\d[\w-]*$/u.test(part) ? "…" : part))
    .join("/");

/** What a call chooses by fixed values; null when the person could not judge it by reading. */
function choicesOf(
  source: McpTool,
  args: Record<string, unknown>,
  counts: { by: boolean; flags: boolean },
): { choices: [string, string][]; whole: string[]; by: string | null } | null {
  const properties = (source.inputSchema?.properties ?? {}) as Record<string, { enum?: unknown }>;
  const by =
    source.rights && !Array.isArray(source.rights) ? (source.rights as { by: string }).by : null;
  const choices: [string, string][] = [];
  const whole: string[] = [];
  for (const [name, value] of Object.entries(args)) {
    if (name === "instance" || value === undefined) continue;
    const decides =
      name === by
        ? counts.by
        : DECIDES.includes(name) ||
          Array.isArray(properties[name]?.enum) ||
          // `force` and the like change what deleting means.
          (counts.flags && typeof value === "boolean");
    if (!decides) continue;
    if (typeof value === "object") return null;
    const text = name === "path" ? withoutIds(String(value)) : String(value);
    if (text.length > VALUE_MAX || /[\p{C}\n]/u.test(text)) return null;
    choices.push([name, text]);
    if (text === String(value)) whole.push(name);
  }
  choices.sort(([a], [b]) => (a < b ? -1 : 1));
  return { choices, whole, by };
}

/**
 * What a call acts on (#170), without the value its rights go by: "delete an area" and "rename an area" are the same
 * action with different rights, "delete a light" is another one. null: only the whole input says it.
 */
export function actionOf(
  source: McpTool,
  args: Record<string, unknown>,
  needs: readonly Right[],
): string[][] | null {
  return choicesOf(source, args, { by: false, flags: needs.includes("D") })?.choices ?? null;
}

const inWords = ([name, value]: readonly string[]) =>
  value === "true" ? name! : value === "false" ? `${name}: false` : value!;

/** The choices of an action as the person sees them. */
export const choicesInWords = (action: readonly string[][]) => action.map(inWords);

/** The kind of a call; null when it has none the person could judge by reading it. */
export function kindOf(
  source: McpTool,
  tool: string,
  args: Record<string, unknown>,
  needs: readonly Right[],
): Kind | null {
  const chosen = choicesOf(source, args, { by: true, flags: true });
  if (!chosen) return null;
  const { choices, whole, by } = chosen;
  const first = (name: string) => (name === by || name === "action" || name === "method" ? 0 : 1);
  return {
    key: createHash("sha256")
      .update(JSON.stringify([tool, [...needs].sort(), choices]))
      .digest("base64url"),
    choices: [...choices].sort(([a], [b]) => first(a) - first(b)).map(inWords),
    whole,
  };
}

/** The releases by kind, in the short-lived state of the store: they survive a restart and end by themselves. */
export class KindReleases {
  private readonly store: Store;
  private readonly clock: () => number;

  constructor(store: Store, clock: () => number) {
    this.store = store;
    this.clock = clock;
  }

  /** The release that covers this kind now. */
  async covering(actor: Actor, kind: Kind): Promise<Covering | null> {
    const key = `${actor.account!.id}:${actor.viaId ?? ""}:${kind.key}`;
    const entry = await this.store.short.get(RELEASE, key);
    return entry && { id: (entry.value as KindRelease).id, until: entry.until ?? 0 };
  }

  /** Returns the id of the release. */
  async start(accountId: string, request: ApprovalRequest): Promise<string> {
    const { kind, en, de } = request.title as KindTitle;
    const now = this.clock();
    const release: Omit<KindRelease, "until"> = {
      id: `kind_${newId()}`,
      app: request.app,
      scope: request.scope,
      scopeTitle: request.scopeTitle,
      since: now,
      sameKind: { title: { en, de }, choices: kind!.choices },
    };
    await this.store.short.set(
      RELEASE,
      `${accountId}:${kind!.connection}:${kind!.key}`,
      release,
      now + SAME_MINUTES * 60_000,
    );
    return release.id;
  }

  async list(accountId: string): Promise<{ key: string; release: KindRelease }[]> {
    return (await this.store.short.list(RELEASE, `${accountId}:`)).map((e) => ({
      key: e.key,
      release: { ...(e.value as Omit<KindRelease, "until">), until: e.until ?? 0 },
    }));
  }

  async end(key: string): Promise<void> {
    await this.store.short.delete(RELEASE, key);
  }

  async endAccount(accountId: string): Promise<void> {
    await this.store.short.delete(RELEASE, `${accountId}:`, { prefix: true });
  }
}

export const titleWithKind = (title: Title, actor: Actor, kind: Kind): Title => {
  const out: KindTitle = { ...title, kind: { ...kind, connection: actor.viaId ?? "" } };
  return out;
};

export const titleWithOrigin = (title: Title, origin: Origin): Title => {
  const out: KindTitle = { ...title, origin };
  return out;
};

export const titleWithFile = (title: Title, file: WantedFile | null): Title => {
  const out: KindTitle = { ...title, file };
  return out;
};

export const titleWithAct = (title: Title, act: Omit<TableRow, "title">): Title => {
  const out: KindTitle = { ...title, act };
  return out;
};

/** The title warns, for the notification; the page shows the warning by itself. */
export const titleOfDeparture = (title: Title, allows: PlanAllows): Title => {
  const out: KindTitle = {
    ...title,
    en: `Not in the plan: ${title.en}`,
    de: `Nicht im Plan: ${title.de}`,
    departs: { title: { en: title.en, de: title.de }, ...allows },
  };
  return out;
};

export const titleWithLasting = (title: Title, lasting: Lasting): Title => {
  const out: KindTitle = { ...title, lasting };
  return out;
};

/** Undefined where "always without asking" is not offered. */
export const lastingOf = (request: ApprovalRequest): Lasting | undefined =>
  (request.title as KindTitle).lasting;

export const titleWithMark = (title: Title, mark: CallMark): Title => {
  const out: KindTitle = { ...title, mark };
  return out;
};

export const markOf = (request: ApprovalRequest): CallMark | undefined =>
  (request.title as KindTitle).mark;

/** undefined: the call takes no file; null: its file is there. */
export const wantedFileOf = (request: ApprovalRequest): WantedFile | null | undefined =>
  (request.title as KindTitle).file;

/** Equal for two requests one release covers; undefined for one that has no kind. */
export const kindIdOf = (request: ApprovalRequest): string | undefined => {
  const kind = (request.title as KindTitle).kind;
  return kind && createHash("sha256").update(`${kind.connection}:${kind.key}`).digest("base64url");
};

/** The request as the page gets it: kind and origin beside the title, the connection not at all. */
export function forPage(request: ApprovalRequest): Waiting {
  const { kind, origin, file, act, departs, en, de } = request.title as KindTitle;
  const title = departs?.title ?? { en, de };
  const asked = act && { title, ...act };
  const others = departs?.table ?? [];
  const same = (t: RightsTable) => t.system.en === request.scopeTitle.en;
  return {
    ...request,
    title,
    ...(asked
      ? {
          table: [
            {
              system: request.scopeTitle,
              rows: [asked, ...others.filter(same).flatMap((t) => t.rows)],
            },
            ...others.filter((t) => !same(t)),
          ],
        }
      : {}),
    ...(departs
      ? {
          departs: true as const,
          reading: departs.reading,
          // The page says the warning itself.
          preview: request.preview.split("\n\n").slice(1).join("\n\n"),
        }
      : {}),
    ...(kind ? { sameKind: { id: kindIdOf(request)!, choices: kind.choices } } : {}),
    ...(origin ? { origin } : {}),
    ...(file === undefined ? {} : { always: true as const }),
  };
}
