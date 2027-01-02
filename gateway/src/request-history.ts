import type { ApprovalRequest, Store } from "@basis-app/server";
import { short } from "./origin.ts";
import type { ReleaseRun, RunsOfRelease } from "./release-runs.ts";
import { PROPOSE_TOOL, type Waiting, markOf } from "./same-kind.ts";

/**
 * What became of the requests of the last days (#173): the page lists them under "Done", and a new request is marked by
 * what happened in the same chat before. It lives in the short-lived state of the store and ends by itself; the log of
 * calls stays as it is.
 *
 * The chat is only what the assistant says, so a mark is a hint for the person: nothing is allowed or refused by it.
 */

export const KEEP_MS = 3 * 24 * 60 * 60_000;
/** The marks look back this far. */
export const LOOK_BACK_MS = 24 * 60 * 60_000;
/** So many yeses in one chat make it a known one. */
export const KNOWN_FROM = 3;
const KEEP_MAX = 200;
const LATEST = 5;
const PREVIEW_MAX = 300;
const DEVICE_MAX = 300;

const PAST = "approval.past";

/** Which release the yes gave, that it was allowed along with another one or for good, or that locking the access denied it. */
export type How =
  | { minutes: number; kind?: true; release: string }
  | { along: true }
  | { locked: true }
  | { always: true };

export interface PastRequest extends Pick<
  Waiting,
  "id" | "app" | "tool" | "title" | "scopeTitle" | "preview" | "deletes" | "askedAt" | "until"
> {
  chat?: string;
  purpose?: string;
  table?: Waiting["table"];
  departs?: true;
  outcome: "allowed" | "denied" | "expired";
  /** When it was answered. */
  at?: number;
  /** Who answered, when it was somebody else: several people may answer for an API key. */
  by?: string;
  /** The user agent it was answered with. */
  device?: string;
  how?: How;
  /** Of a plan. */
  plan?: string;
  /** What ran through the plan or the release. */
  runs?: RunsOfRelease;
  /** How the one call went that the yes was about; missing while the assistant has not come back for it. */
  own?: ReleaseRun;
  /** The plan or the release still goes on. */
  open?: true;
}

type Stored = Omit<PastRequest, "outcome" | "runs" | "own" | "open" | "by"> & {
  /** The account that answered. */
  answeredBy?: string;
  /** The connection of the assistant: never sent to the page. */
  connection: string;
  /** The tool with what it acts on, to find the same action again. */
  action: string;
  /** Finds the request again when its call runs. */
  call?: string;
  outcome?: "allowed" | "denied";
};

/** Why a waiting request is marked, and what happened in its chat within a day. */
export interface Hint {
  why: "denied" | "same-denied" | "no-chat" | "first" | "known" | "some";
  allowed: number;
  denied: number;
  /** Newest first. */
  latest: Pick<PastRequest, "id" | "tool" | "title" | "preview" | "purpose" | "outcome" | "at">[];
}

const PLAN_ID = /^\{\s*"id": "(plan_[\w-]+)"/u;

const actionIn = (w: Waiting) =>
  JSON.stringify([w.tool, w.table?.[0]?.rows[0]?.choices ?? [], w.deletes]);

const chatOf = (w: Waiting) => w.origin?.chat;

export class RequestHistory {
  private readonly store: Store;
  private readonly clock: () => number;

  constructor(store: Store, clock: () => number) {
    this.store = store;
    this.clock = clock;
  }

  private entry(asked: ApprovalRequest, shown: Waiting): Stored {
    const { id, app, tool, title, scopeTitle, preview, deletes, askedAt, until } = shown;
    const chat = chatOf(shown);
    const plan = tool === PROPOSE_TOOL ? PLAN_ID.exec(asked.input)?.[1] : undefined;
    return {
      id,
      app,
      tool,
      title,
      scopeTitle,
      preview: short(preview, PREVIEW_MAX) ?? "",
      deletes,
      askedAt,
      until,
      connection: markOf(asked)?.connection ?? "",
      action: actionIn(shown),
      call: markOf(asked)?.call ?? "",
      ...(chat ? { chat } : {}),
      ...(shown.purpose ? { purpose: shown.purpose } : {}),
      ...(shown.table ? { table: shown.table } : {}),
      ...(shown.departs ? { departs: true as const } : {}),
      ...(plan ? { plan } : {}),
    };
  }

  /** A request nobody has answered so far: without an answer, it has run out. */
  async asked(accountId: string, asked: ApprovalRequest, shown: Waiting): Promise<void> {
    await this.store.short.claim(
      PAST,
      `${accountId}:${asked.id}`,
      KEEP_MS,
      this.entry(asked, shown),
    );
    await this.tidy(accountId);
  }

  async answered(
    accountId: string,
    asked: ApprovalRequest,
    shown: Waiting,
    answer: { allow: boolean; by: string; device?: string | undefined; how?: How | undefined },
  ): Promise<void> {
    const at = this.clock();
    const device = short(answer.device, DEVICE_MAX);
    const value: Stored = {
      ...this.entry(asked, shown),
      outcome: answer.allow ? "allowed" : "denied",
      at,
      answeredBy: answer.by,
      ...(device ? { device } : {}),
      ...(answer.how ? { how: answer.how } : {}),
    };
    await this.store.short.set(PAST, `${accountId}:${asked.id}`, value, at + KEEP_MS);
    await this.tidy(accountId);
  }

  private async tidy(accountId: string): Promise<void> {
    const all = await this.stored(accountId);
    for (const old of all.slice(KEEP_MAX))
      await this.store.short.delete(PAST, `${accountId}:${old.id}`);
  }

  /** Newest first. */
  private async stored(accountId: string): Promise<Stored[]> {
    return (await this.store.short.list(PAST, `${accountId}:`))
      .map((e) => e.value as Stored)
      .sort((a, b) => (b.at ?? b.until) - (a.at ?? a.until));
  }

  /** What is answered or has run out, with its connection. */
  private async over(
    accountId: string,
  ): Promise<(Omit<Stored, "outcome"> & Pick<PastRequest, "outcome">)[]> {
    const now = this.clock();
    return (await this.stored(accountId)).flatMap((s) =>
      s.outcome || s.until <= now ? [{ ...s, outcome: s.outcome ?? ("expired" as const) }] : [],
    );
  }

  async list(accountId: string): Promise<(PastRequest & { answeredBy?: string })[]> {
    return (await this.over(accountId)).map(
      ({ connection: _connection, action: _action, call: _call, ...rest }) => rest,
    );
  }

  /** How often the person allowed the same action of the same app, among what is kept. */
  async timesAllowed(accountId: string, asked: ApprovalRequest, shown: Waiting): Promise<number> {
    const connection = markOf(asked)?.connection;
    const action = actionIn(shown);
    return (await this.stored(accountId)).filter(
      (p) => p.outcome === "allowed" && p.connection === connection && p.action === action,
    ).length;
  }

  /** The newest request for this very call. */
  async idOf(accountId: string, call: string): Promise<string | null> {
    const mine = (await this.stored(accountId)).filter((s) => s.call === call);
    return mine.sort((a, b) => b.askedAt - a.askedAt)[0]?.id ?? null;
  }

  /** The connection an answered request came from. */
  async connectionOf(
    accountId: string,
    id: string,
  ): Promise<{ connection: string; app: string | null } | null> {
    const entry = await this.store.short.get(PAST, `${accountId}:${id}`);
    const past = entry && (entry.value as Stored);
    return past?.connection ? { connection: past.connection, app: past.app } : null;
  }

  /** The marks of the waiting requests, by the id of each. */
  async hints(
    accountId: string,
    waiting: readonly { asked: ApprovalRequest; shown: Waiting }[],
  ): Promise<Map<string, Hint>> {
    const out = new Map<string, Hint>();
    if (waiting.length === 0) return out;
    const since = this.clock() - LOOK_BACK_MS;
    const past = (await this.over(accountId)).filter(
      // What locking the access denied says nothing about its chat.
      (p) => (p.at ?? p.until) >= since && !(p.how && "locked" in p.how),
    );
    for (const { asked, shown } of waiting) {
      const mine = past.filter((p) => p.connection === (markOf(asked)?.connection ?? ""));
      const chat = chatOf(shown);
      const here = mine.filter((p) => p.chat === chat);
      const count = (outcome: string) => here.filter((p) => p.outcome === outcome).length;
      const allowed = count("allowed");
      const denied = count("denied");
      const action = actionIn(shown);
      const why: Hint["why"] =
        denied > 0 && chat
          ? "denied"
          : shown.tool !== PROPOSE_TOOL &&
              mine.some((p) => p.outcome === "denied" && p.action === action)
            ? "same-denied"
            : !chat
              ? "no-chat"
              : here.length === 0
                ? "first"
                : // Never a green light for what deletes or leaves its plan.
                  allowed >= KNOWN_FROM && !shown.deletes && !shown.departs
                  ? "known"
                  : "some";
      out.set(asked.id, {
        why,
        allowed,
        denied,
        latest: here.slice(0, LATEST).map(({ id, tool, title, preview, purpose, outcome, at }) => ({
          id,
          tool,
          title,
          preview,
          outcome,
          ...(purpose ? { purpose } : {}),
          ...(at === undefined ? {} : { at }),
        })),
      });
    }
    return out;
  }

  async endAccount(accountId: string): Promise<void> {
    await this.store.short.delete(PAST, `${accountId}:`, { prefix: true });
  }
}
