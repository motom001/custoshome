import { AsyncLocalStorage } from "node:async_hooks";
import { type Actor, type Store, maskSecrets, newId } from "@basis-app/server";
import { short } from "./origin.ts";
import type { Kind } from "./same-kind.ts";

/**
 * What ran without asking through a release for minutes (#164), so that the person sees how often and what. It lives in
 * the short-lived state of the store and goes with the release; the log of calls stays as it is.
 */

const RUN = "release.run";
/** Marks a waiting request that is allowed along with another one: nobody read it by itself. */
const ALONG = "release.along";
/** As long as an allowed call may take to come back for its answer. */
const ALONG_MS = 5 * 60_000;
/** The page gets the newest ones and the count of all. */
export const RUNS_SHOWN = 50;
const TEXT_MAX = 300;

type Title = { en: string; de: string };

export interface ReleaseRun {
  id: string;
  at: number;
  title: Title;
  /** The choices of its kind, as in `Kind`. */
  choices: string[];
  /** The rest of the input, secrets masked. */
  input: string;
  /** What the tool answered; empty when it broke off. */
  answer: string;
  failed: boolean;
}

export interface RunsOfRelease {
  count: number;
  failed: number;
  /** Newest first, at most `RUNS_SHOWN`. */
  latest: ReleaseRun[];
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

  /** Runs the tool, and notes it when a release let it through. */
  async noted<R>(
    of: { actor: Actor; title: Title; kind: Kind | null; args: Record<string, unknown> },
    run: () => Promise<R>,
    say: {
      result?: ((result: R) => string) | undefined;
      failed?: ((result: R) => boolean) | undefined;
    },
  ): Promise<R> {
    const by = this.call.getStore()?.by;
    if (!by) return run();
    const note = async (answer: string, failed: boolean) => {
      const at = this.clock();
      const value: ReleaseRun = {
        id: newId(),
        at,
        title: of.title,
        choices: of.kind?.choices ?? [],
        input: inputText(of.args, of.kind),
        answer: short(answer, TEXT_MAX) ?? "",
        failed,
      };
      // The change has happened: a note that cannot be kept must not make it look failed.
      await this.store.short
        .set(RUN, `${of.actor.account!.id}:${by.id}:${value.id}`, value, by.until)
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
    const all = (await this.store.short.list(RUN, `${accountId}:${releaseId}:`)).map(
      (e) => e.value as ReleaseRun,
    );
    return {
      count: all.length,
      failed: all.filter((r) => r.failed).length,
      latest: all.sort((a, b) => b.at - a.at).slice(0, RUNS_SHOWN),
    };
  }

  async allowAlong(accountId: string, call: string): Promise<void> {
    await this.store.short.set(ALONG, `${accountId}:${call}`, true, this.clock() + ALONG_MS);
  }

  /** Whether this call was allowed along with another one; counts once. */
  async wasAlong(accountId: string, call: string): Promise<boolean> {
    return (await this.store.short.take(ALONG, `${accountId}:${call}`)) !== null;
  }

  async end(accountId: string, releaseId: string): Promise<void> {
    await this.store.short.delete(RUN, `${accountId}:${releaseId}:`, { prefix: true });
  }

  async endAccount(accountId: string): Promise<void> {
    for (const kind of [RUN, ALONG])
      await this.store.short.delete(kind, `${accountId}:`, { prefix: true });
  }
}
