import { AsyncLocalStorage } from "node:async_hooks";
import { type Right, type Actor, type Store, maskSecrets, newId } from "@basis-app/server";
import { short } from "./origin.ts";
import type { Kind } from "./same-kind.ts";

/**
 * What ran without asking through a release for minutes (#164), so that the person sees how often and what. It lives in
 * the short-lived state of the store and stays some days, for the list of answered requests (#173); the log of calls
 * stays as it is. What ran in a plan is noted the same way, and so is the one call a yes was about.
 */

const RUN = "release.run";
/** Marks a waiting request that is allowed along with another one: nobody read it by itself. */
const ALONG = "release.along";
/** As long as an allowed call may take to come back for its answer. */
const ALONG_MS = 5 * 60_000;
/** The page gets the newest ones and the count of all. */
export const RUNS_SHOWN = 50;
const TEXT_MAX = 300;
const RUNS_KEPT_MS = 3 * 24 * 60 * 60_000;

type Title = { en: string; de: string };

export interface ReleaseRun {
  id: string;
  at: number;
  title: Title;
  /** What it acts on. */
  choices: string[];
  /** In a plan: the rights it used. */
  rights?: Right[];
  /** In a plan: allowed, but not one of the steps the person saw. */
  extra?: true;
  /** The rest of the input, secrets masked. */
  input: string;
  /** What the tool answered; empty when it broke off. */
  answer: string;
  failed: boolean;
  /** What it was about, by name: a repository, a domain, an area. Only for showing. */
  target?: string;
  /** The input that named it, such as `repo`: what several of them are called together. */
  targetBy?: string;
  /** The tool says that there was nothing to change. Only for showing. */
  unchanged?: true;
}

export interface RunsOfRelease {
  count: number;
  failed: number;
  /** Newest first, at most `RUNS_SHOWN`. */
  latest: ReleaseRun[];
}

/** What ran in a plan. */
export interface PlannedCall {
  plan: string;
  rights: Right[];
  choices: string[];
  extra: boolean;
}

/** A release that lets a call through. */
export interface Covering {
  id: string;
  until: number;
}

const inputText = (args: Record<string, unknown>, kind: Kind | null) =>
  short(
    Object.entries(maskSecrets(args) as Record<string, unknown>)
      .filter(([name, value]) => value !== undefined && !kind?.whole?.includes(name))
      .map(
        ([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
      )
      .join(" · "),
    TEXT_MAX,
  ) ?? "";

/** Inputs that name what a call is about, the most telling first. */
const NAMES = ["repo", "repository", "domain", "hostname", "host", "container", "entity_id"];
const MORE_NAMES = ["device", "entity", "area", "site", "name", "title", "id"];
const TARGET_MAX = 80;

/** What a call is about, by name. */
function targetOf(args: Record<string, unknown>): { target?: string; targetBy?: string } {
  const masked = maskSecrets(args) as Record<string, unknown>;
  for (const key of [...NAMES, ...MORE_NAMES]) {
    const value = masked[key];
    if (typeof value === "string" && value)
      // "owner/name": the name is enough to tell them apart.
      return {
        target: short(key.startsWith("repo") ? value.split("/").at(-1) : value, TARGET_MAX) ?? "",
        targetBy: key,
      };
  }
  // Several at once: `items: [{ name: … }]`.
  for (const value of Object.values(masked)) {
    if (!Array.isArray(value)) continue;
    const names = value.flatMap((v: unknown) => {
      const name = (v as { name?: unknown } | null)?.name;
      return typeof name === "string" ? [name] : [];
    });
    if (names.length > 0) return { target: short(names.join(", "), TARGET_MAX) ?? "" };
  }
  return {};
}

/** Packages have no field for it, but say it in these words. */
const UNCHANGED = /\bnothing to change\b/iu;

const summed = (all: ReleaseRun[]): RunsOfRelease => ({
  count: all.length,
  failed: all.filter((r) => r.failed).length,
  latest: all.sort((a, b) => b.at - a.at).slice(0, RUNS_SHOWN),
});

export class ReleaseRuns {
  private readonly store: Store;
  private readonly clock: () => number;
  /** The call running now; the approvals say here which release lets it through. */
  private readonly call = new AsyncLocalStorage<{ by?: Covering }>();

  constructor(store: Store, clock: () => number) {
    this.store = store;
    this.clock = clock;
  }

  /** Runs a call so that `through` can say which release covers it. */
  during<T>(work: () => Promise<T>): Promise<T> {
    return this.call.run({}, work);
  }

  through(release: Covering | null): void {
    const call = this.call.getStore();
    if (call && release) call.by = release;
  }

  /** The person allowed exactly this call: it is noted under its request. */
  byItself(request: string): void {
    const call = this.call.getStore();
    if (call) call.by ??= { id: request, until: 0 };
  }

  /** Runs the tool, and notes it when a release let it through. */
  async noted<R>(
    of: {
      actor: Actor;
      title: Title;
      kind: Kind | null;
      args: Record<string, unknown>;
      planned?: PlannedCall;
    },
    run: () => Promise<R>,
    say: {
      result?: ((result: R) => string) | undefined;
      failed?: ((result: R) => boolean) | undefined;
    },
  ): Promise<R> {
    const { planned } = of;
    const by = planned?.plan ?? this.call.getStore()?.by?.id;
    if (!by) return run();
    const note = async (answer: string, failed: boolean) => {
      const at = this.clock();
      const value: ReleaseRun = {
        id: newId(),
        at,
        title: of.title,
        choices: planned?.choices ?? of.kind?.choices ?? [],
        ...(planned ? { rights: planned.rights } : {}),
        ...(planned?.extra ? { extra: true as const } : {}),
        input: inputText(of.args, of.kind),
        answer: short(answer, TEXT_MAX) ?? "",
        failed,
        ...targetOf(of.args),
        ...(!failed && UNCHANGED.test(answer) ? { unchanged: true as const } : {}),
      };
      // The change has happened: a note that cannot be kept must not make it look failed.
      await this.store.short
        .set(RUN, `${of.actor.account!.id}:${by}:${value.id}`, value, at + RUNS_KEPT_MS)
        .catch(() => undefined);
    };
    let result: R;
    try {
      result = await run();
    } catch (error) {
      await note("", true);
      throw error;
    }
    await note(say.result?.(result) ?? "", say.failed?.(result) ?? false);
    return result;
  }

  async of(accountId: string, releaseId: string): Promise<RunsOfRelease> {
    return summed(
      (await this.store.short.list(RUN, `${accountId}:${releaseId}:`)).map(
        (e) => e.value as ReleaseRun,
      ),
    );
  }

  /** What ran, by the plan, the release or the request that let it through. */
  async all(accountId: string): Promise<(id: string) => RunsOfRelease> {
    const by = new Map<string, ReleaseRun[]>();
    for (const { key, value } of await this.store.short.list(RUN, `${accountId}:`)) {
      const id = key.slice(accountId.length + 1, key.lastIndexOf(":"));
      const runs = by.get(id) ?? [];
      runs.push(value as ReleaseRun);
      by.set(id, runs);
    }
    return (id) => summed(by.get(id) ?? []);
  }

  async allowAlong(accountId: string, call: string): Promise<void> {
    await this.store.short.set(ALONG, `${accountId}:${call}`, true, this.clock() + ALONG_MS);
  }

  /** Whether this call was allowed along with another one; counts once. */
  async wasAlong(accountId: string, call: string): Promise<boolean> {
    return (await this.store.short.take(ALONG, `${accountId}:${call}`)) !== null;
  }

  async endAccount(accountId: string): Promise<void> {
    for (const kind of [RUN, ALONG])
      await this.store.short.delete(kind, `${accountId}:`, { prefix: true });
  }
}
