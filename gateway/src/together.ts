import type { Actor, Handler, Store } from "@basis-app/server";

/**
 * Brings an AI assistant to hand in a plan by itself (#166), so that the person answers once. It is told when it connects,
 * by every tool that changes something, and by the answer to its second change without a plan. All of it is advice: a
 * single change stays a single request, and what may run depends on none of it.
 */

/** Two changes within this time are likely one task. */
export const TOGETHER_MS = 10 * 60_000;
const SINGLE = "plan.single";

export const INSTRUCTIONS =
  "CustosHome connects you to the systems of a home. The person allows changes on their phone. If a task needs more " +
  "than one change, look up what you need first, then hand in a plan with custoshome_plan_propose: the person allows " +
  "its actions once. Then send the id of the plan as `plan` with every call that belongs to it, reading too. If a " +
  "step needs details that only an earlier step gives (the form of a setup, the id of something new), name those " +
  "inputs in its `open`. Send a single change directly, without a plan.";

/** Ends the description of every tool that changes something. */
export const PLAN_HINT =
  "If the task needs more than one change, hand in all of them with custoshome_plan_propose first.";

export const SECOND_CHANGE =
  "Nothing has changed, and the person was not asked yet: this is a further change within a few minutes, and each one " +
  "asks them on their phone. If more changes belong to this task, hand in all that are left, this one included, with " +
  "custoshome_plan_propose; inputs you only learn from an earlier step go into its `open`. If this is a separate " +
  "single change or the last one, call this again with the same input: then the person is asked.";

export const WHICH_PLAN =
  "Nothing has happened, and the person was not asked yet: a plan that is open covers this call, but the call names " +
  "none. If you handed in that plan, call this again with its id as `plan`. If not, call it again with the same input: " +
  "then the person is asked.";

export class Together {
  private readonly store: Store;
  private readonly clock: () => number;

  constructor(store: Store, clock: () => number) {
    this.store = store;
    this.clock = clock;
  }

  /**
   * Whether the assistant should be pointed to a plan before this change is asked; once for each change. `always`: also
   * when it is the first one.
   */
  async advise(actor: Actor, call: string, always: boolean): Promise<boolean> {
    const mine = `${actor.account!.id}:${actor.viaId ?? ""}:`;
    const known = await this.store.short.get(SINGLE, mine + call);
    // Marked before looking for others, so that of two sent at once at least one sees the other.
    await this.store.short.set(SINGLE, mine + call, {}, this.clock() + TOGETHER_MS);
    return !known && (always || (await this.store.short.list(SINGLE, mine, 2)).length > 1);
  }

  async endAccount(accountId: string): Promise<void> {
    await this.store.short.delete(SINGLE, `${accountId}:`, { prefix: true });
  }
}

/** The messages an assistant connects with, in the protocol of 2025 and of 2026. */
const CONNECTING = new Set(["initialize", "server/discover"]);
/** Such a message is short; anything longer passes unread. */
const CONNECTING_MAX = 20_000;

/** Adds the instructions to the answer an assistant gets when it connects; `mcpRoutes` has no option for them. */
export const withInstructions =
  (handler: Handler): Handler =>
  async (request, info) => {
    const length = Number(request.headers.get("content-length") ?? Number.NaN);
    const message =
      request.method === "POST" && length <= CONNECTING_MAX
        ? ((await request
            .clone()
            .json()
            .catch(() => null)) as { method?: unknown } | null)
        : null;
    const response = await handler(request, info);
    if (!response?.ok || !CONNECTING.has(String(message?.method))) return response;
    if (!response.headers.get("content-type")?.startsWith("application/json")) return response;
    const body = (await response
      .clone()
      .json()
      .catch(() => null)) as { result?: Record<string, unknown> } | null;
    if (!body?.result) return response;
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(
      JSON.stringify({ ...body, result: { instructions: INSTRUCTIONS, ...body.result } }),
      { status: response.status, headers },
    );
  };
