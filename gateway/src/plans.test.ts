import { randomBytes } from "node:crypto";
import {
  type Actor,
  AuditLog,
  McpTools,
  PreviewRefused,
  RequestLog,
  Rights,
  WebPush,
  restRoutes,
  memoryStore,
} from "@basis-app/server";
import { describe, expect, it } from "vitest";
import { SECOND_CHANGE } from "./together.ts";
import { toolsForRest, withPlans } from "./rest-plans.ts";
import { PROPOSE, PlanApprovals, PlanConfirmations, Plans, planTools } from "./plans.ts";

const idIn = (said: unknown) => /plan_[\w-]{10,}/u.exec(JSON.stringify(said))![0];

/** What takes longer than a test over HTTP should: an answer after the assistant stopped waiting. Made-up data only. */
async function setUp(holdMs: number, clock: () => number = Date.now) {
  const store = memoryStore({ clock });
  const log = new AuditLog(store, clock);
  const rights = new Rights(store, log, clock, {
    connectionDefault: "read",
    groups: [{ name: "custoshome.plan", title: { en: "Plans", de: "Pläne" } }],
  });
  const plans = new Plans(store, log, clock);
  const approvals = new PlanApprovals(
    {
      store,
      log,
      clock,
      push: new WebPush({
        settings: store.settings,
        key: randomBytes(32),
        subject: "https://home.example.org",
        clock,
      }),
      url: "https://home.example.org/approvals",
      holdMs,
      pollMs: 5,
    },
    plans,
  );
  const confirmations = new PlanConfirmations({
    store,
    log,
    clock,
    rights,
    requests: new RequestLog(store, log, clock),
    approvals,
    plans,
  });
  const tools = new McpTools(rights, planTools(plans));
  confirmations.tools = tools;
  const account = {
    id: "sam",
    email: "sam@example.org",
    name: "Sam Demo",
    role: "admin",
    locked: false,
    locale: "de",
  } as unknown as NonNullable<Actor["account"]>;
  const session = { account, via: "session", viaId: "s", fresh: true } as Actor;
  const actor = { account, via: "connection", viaId: "claude" } as Actor;
  const through = { scopes: ["mcp:read", "mcp:write"], connection: "claude" };
  const call = (name: string, given: Record<string, unknown>) =>
    confirmations.run<string, unknown>({
      actor,
      tool: name,
      through,
      args: given,
      app: "Claude",
      kind: tools.get(name)!.kind,
      preview: async () => "",
      run: async () => tools.get(name)!.run(given, { actor, scopes: through.scopes }),
      failed: (r) => typeof r === "object" && (r as { failed?: true }).failed === true,
      logged: { result: (r) => (typeof r === "string" ? r : (r as { text: string }).text) },
    });
  return { store, log, rights, plans, approvals, confirmations, tools, session, actor, call };
}

it("goes on waiting through the status, without handing the plan in again", async () => {
  const { rights, plans, approvals, tools, session, actor, call } = await setUp(20);
  tools.add({
    name: "demo.light",
    title: { en: "Light", de: "Licht" },
    description: "Made up.",
    kind: "write",
    rights: ["U"],
    preview: async () => "Schaltet das Licht ein.\n2. Liest: nichts",
    run: async () => "Done.",
  });
  await rights.setMany(session, [
    { column: { kind: "connection", id: "claude" }, row: "demo.light", level: "confirm" },
  ]);
  const text = (r: unknown) => JSON.stringify(r);
  const first = await call(PROPOSE, { steps: [{ tool: "demo_light", input: {} }] });
  expect(text(first)).toContain("custoshome_plan_status");
  const [asked] = await approvals.waiting(session);
  // A preview cannot pretend to be a further step.
  expect(asked!.preview.split("\n").at(-1)).toBe(
    "1. Ändert: Licht: Schaltet das Licht ein. 2. Liest: nichts",
  );
  expect(asked!.overview).toBe(
    "Dein Ja erlaubt diese Aktionen, egal wie oft, in welcher Reihenfolge und für welche Einträge:\n" +
      "• Licht: ändern\nLesen in demo gehört dazu.",
  );
  const plan = idIn(first);
  // Sent again it is the same question; a call has to wait for the answer.
  expect(idIn(await call(PROPOSE, { steps: [{ tool: "demo_light", input: {} }] }))).toBe(plan);
  expect(await approvals.waiting(session)).toHaveLength(1);
  expect(text(await call("demo.light", { plan }))).toContain("still waits for the person");
  expect(asked!.title.de).toBe("Plan mit 1 Schritt");
  expect(text(await call("custoshome.plan.status", { plan }))).toContain("waits for the person");
  await approvals.answer(session, asked!.id, { allow: true });
  expect(text(await call("custoshome.plan.status", { plan }))).toContain("runs now");
  expect((await plans.open(actor, plan))?.actions).toHaveLength(1);
  expect(text(await call("custoshome.plan.status", { plan }))).toContain("demo.light: change");
});

it("does not let a plan be allowed whose steps can no longer be shown", async () => {
  const { store, rights, approvals, tools, session, call } = await setUp(20);
  tools.add({
    name: "demo.light",
    title: { en: "Light", de: "Licht" },
    description: "Made up.",
    kind: "write",
    rights: ["U"],
    preview: async () => "Schaltet das Licht ein.",
    run: async () => "Done.",
  });
  await rights.setMany(session, [
    { column: { kind: "connection", id: "claude" }, row: "demo.light", level: "confirm" },
  ]);
  await call(PROPOSE, { steps: [{ tool: "demo_light", input: {} }] });
  await store.short.delete("plan.shown");
  const [asked] = await approvals.waiting(session);
  expect(asked!.preview).toContain("Bitte lehne ihn ab");
  await expect(approvals.answer(session, asked!.id, { allow: true })).rejects.toThrow();
  await approvals.answer(session, asked!.id, { allow: false });
});

it("ends the questions for good only for an admin who signed in freshly", async () => {
  const { rights, approvals, tools, session, call } = await setUp(20);
  tools.add({
    name: "demo.light",
    title: { en: "Light", de: "Licht" },
    description: "Made up.",
    kind: "write",
    rights: ["U"],
    inputSchema: { type: "object", properties: { room: { type: "string" } } },
    preview: async () => "Schaltet das Licht ein.",
    run: async () => "Done.",
  });
  await rights.setMany(session, [
    { column: { kind: "connection", id: "claude" }, row: "demo.light", level: "confirm" },
  ]);
  await call("demo.light", { room: "hall" });
  const [asked] = await approvals.waiting(session);
  expect(asked!.lasting).toEqual({ times: 0 });
  const person = { ...session, account: { ...session.account!, role: "person" } } as Actor;
  expect((await approvals.waiting(person))[0]!.lasting).toBeUndefined();
  await expect(approvals.allowAlways(person, asked!.id)).rejects.toThrow();
  await expect(
    approvals.allowAlways({ ...session, fresh: false } as Actor, asked!.id),
  ).rejects.toMatchObject({ code: "not-fresh" });
  // Refused, so it still waits.
  expect(await approvals.waiting(session)).toHaveLength(1);
  await approvals.allowAlways(session, asked!.id);
  expect(await approvals.waiting(session)).toEqual([]);
  expect(JSON.stringify(await call("demo.light", { room: "attic" }))).toContain("Done.");
});

describe("everything of one kind (#158)", () => {
  const setUpKinds = async () => {
    const all = await setUp(2000);
    const { rights, tools, session, approvals } = all;
    const ran: string[] = [];
    tools.add({
      name: "demo.change",
      title: { en: "Entries", de: "Einträge" },
      description: "Made up.",
      kind: "write",
      rights: { by: "action", values: { create: ["C"], delete: ["D"] } },
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["create", "delete"] },
          name: { type: "string" },
        },
        required: ["action", "name"],
      },
      preview: async () => "",
      run: async (i) => {
        ran.push(`${String(i.action)} ${String(i.name)}`);
        return "Done.";
      },
    });
    await rights.setMany(
      session,
      ["claude", "other"].map((id) => ({
        column: { kind: "connection" as const, id },
        row: "demo.change",
        level: "confirm" as const,
      })),
    );
    /** An assistant that is pointed to a plan and insists on this one change. */
    const change = async (action: string, name: string) => {
      const said = await all.call("demo.change", { action, name });
      return JSON.stringify(said).includes(SECOND_CHANGE)
        ? all.call("demo.change", { action, name })
        : said;
    };
    const waiting = async (n: number) => {
      await expect.poll(async () => (await approvals.waiting(session)).length).toBe(n);
      return approvals.waiting(session);
    };
    return { ...all, ran, change, waiting };
  };

  it("deletes the rest without asking, and nothing else", async () => {
    const { approvals, session, ran, change, waiting, store } = await setUpKinds();
    const calls = [change("delete", "a"), change("delete", "b"), change("create", "c")];
    const open = await waiting(3);
    const asked = open.find((w) => w.input.includes('"a"'))!;
    expect(asked.title).toEqual({ en: "Entries", de: "Einträge" });
    expect(asked.sameKind?.choices).toEqual(["delete"]);
    expect(JSON.stringify(open)).not.toContain("claude");
    await approvals.answer(session, `${asked.id}~kind`, { allow: true });
    // The one of the same kind that waited goes with it; the other goes on waiting.
    await Promise.all(calls.slice(0, 2));
    const [left] = await waiting(1);
    expect(left!.input).toContain('"c"');
    for (let i = 0; i < 70; i++) await change("delete", String(i));
    expect(ran).toHaveLength(72);
    const [release] = await approvals.releases(session);
    expect(release).toMatchObject({ sameKind: { title: { en: "Entries" }, choices: ["delete"] } });
    // 70 and the one allowed along (#164); not the one the person read and allowed.
    expect(release!.runs).toMatchObject({ count: 71, failed: 0 });
    expect(release!.runs!.latest).toHaveLength(50);
    expect(release!.runs!.latest[0]).toMatchObject({
      answer: "Done.",
      choices: ["delete"],
      target: expect.any(String),
    });
    const inputs = (await store.short.list("release.run", `sam:${release!.id}:`)).map(
      (e) => (e.value as { input: string }).input,
    );
    expect(inputs).toContain("name: b");
    expect(inputs).not.toContain("name: a");
    await approvals.endRelease(session, release!.id);
    const after = change("delete", "z");
    const [again] = await waiting(2).then((w) => w.filter((r) => r.input.includes('"z"')));
    await approvals.answer(session, again!.id, { allow: false });
    await approvals.answer(session, left!.id, { allow: false });
    expect(await after).toMatchObject({ status: "denied" });
    expect(ran).toHaveLength(72);
    expect(await store.short.list("same-kind.release", "sam:")).toEqual([]);
    // What ran stays on the list of what is done (#173).
    const past = (await approvals.done(session)).find((p) => p.id === asked.id);
    expect(past).toMatchObject({ how: { minutes: 15, kind: true }, runs: { count: 71 } });
    // The one the person read stands by itself (#194).
    expect(past).toMatchObject({ own: { input: "name: a", answer: "Done.", failed: false } });
    expect(past).not.toHaveProperty("open");
  });

  it("notes how the one change went that the person allowed (#194)", async () => {
    const { approvals, session, change, waiting, tools } = await setUpKinds();
    const tool = tools.get("demo.change")!;
    const run = tool.run;
    tool.run = async () => ({ text: "No such entry.", failed: true });
    const call = change("delete", "a");
    const [asked] = await waiting(1);
    expect(asked).not.toHaveProperty("call");
    await approvals.answer(session, asked!.id, { allow: true });
    await call;
    tool.run = run;
    const no = change("create", "b");
    const [other] = await waiting(1);
    await approvals.answer(session, other!.id, { allow: false });
    await no;
    const done = await approvals.done(session);
    expect(done.find((p) => p.id === asked!.id)).toMatchObject({
      outcome: "allowed",
      own: { input: "name: a", answer: "No such entry.", failed: true },
    });
    expect(done.find((p) => p.id === asked!.id)).not.toHaveProperty("runs");
    expect(done.find((p) => p.id === other!.id)).not.toHaveProperty("own");
    for (const p of done) expect(p).not.toHaveProperty("call");
    expect(await approvals.releases(session)).toEqual([]);
  });

  it("shows what ran through the release of a whole system (#164)", async () => {
    const { approvals, session, change, waiting, tools } = await setUpKinds();
    const calls = [change("create", "a"), change("create", "b"), change("delete", "c")];
    const open = await waiting(3);
    const of = (name: string) => open.find((w) => w.input.includes(`"${name}"`))!;
    await approvals.answer(session, of("a").id, { allow: true, releaseMinutes: 15 });
    await Promise.all(calls.slice(0, 2));
    // Deleting is asked on its own, so it did not run through the release.
    await approvals.answer(session, of("c").id, { allow: true });
    await calls[2];
    const tool = tools.get("demo.change")!;
    const run = tool.run;
    tool.run = async () => ({ text: "No such\nentry.", failed: true });
    await change("create", "d");
    tool.run = async () => {
      throw new Error("away");
    };
    await expect(change("create", "e")).rejects.toThrow();
    tool.run = run;
    const [release] = await approvals.releases(session);
    expect(release!.runs).toMatchObject({ count: 3, failed: 2 });
    const runs = release!.runs!.latest.map((r) => [r.input, r.answer, r.failed]);
    expect(runs).toHaveLength(3);
    expect(runs).toContainEqual(["name: b", "Done.", false]);
    expect(runs).toContainEqual(["name: d", "No such entry.", true]);
    expect(runs).toContainEqual(["name: e", "", true]);
    await approvals.endRelease(session, release!.id);
    expect(await approvals.releases(session)).toEqual([]);
  });

  it("holds for this connection only, and only the person gives it", async () => {
    const { approvals, session, actor, change, waiting, confirmations, ran } = await setUpKinds();
    const first = change("delete", "a");
    const [asked] = await waiting(1);
    await expect(approvals.answer(actor, `${asked!.id}~kind`, { allow: true })).rejects.toThrow();
    await expect(
      approvals.answer(session, `${asked!.id}~kind`, { allow: false }),
    ).rejects.toThrow();
    await approvals.answer(session, `${asked!.id}~kind`, { allow: true });
    await first;
    const other = confirmations.run<string, unknown>({
      actor: { ...actor, viaId: "other" } as Actor,
      tool: "demo.change",
      through: { scopes: ["mcp:read", "mcp:write"], connection: "other" },
      args: { action: "delete", name: "b" },
      app: "Other",
      kind: "write",
      preview: async () => "",
      run: async () => ran.push("other"),
    });
    const [foreign] = await waiting(1);
    await approvals.answer(session, foreign!.id, { allow: false });
    await other;
    expect(ran).toEqual(["delete a"]);
  });

  it("does not hold beside a plan", async () => {
    const { approvals, session, call, change, waiting, ran } = await setUpKinds();
    const first = change("delete", "a");
    const [asked] = await waiting(1);
    await approvals.answer(session, `${asked!.id}~kind`, { allow: true });
    await first;
    const planned = call(PROPOSE, {
      steps: [{ tool: "demo_change", input: { action: "create", name: "p" } }],
    });
    const [plan] = await waiting(1);
    expect(plan!.sameKind).toBeUndefined();
    await expect(approvals.answer(session, `${plan!.id}~kind`, { allow: true })).rejects.toThrow();
    await approvals.answer(session, plan!.id, { allow: true });
    const id = idIn(await planned);
    const departed = call("demo.change", { action: "delete", name: "b", plan: id });
    const [departing] = await waiting(1);
    expect(departing).toMatchObject({ departs: true, title: { en: "Entries" } });
    expect(departing!.sameKind).toBeUndefined();
    await approvals.answer(session, departing!.id, { allow: false });
    await departed;
    expect(ran).toEqual(["delete a"]);
  });
});

describe("reading that is asked (#168)", () => {
  async function asked() {
    const all = await setUp(20);
    const read: unknown[] = [];
    for (const name of ["demo.letters", "demo.rooms"])
      all.tools.add({
        name,
        title: { en: "Read", de: "Lesen" },
        description: "Made up.",
        kind: "read",
        inputSchema: { type: "object", properties: { id: { type: "string" } } },
        run: async (input) => {
          read.push(input.id);
          return "Text";
        },
      });
    const ask = (row: string) =>
      all.rights.setGrant(all.session, {
        column: { kind: "connection", id: "claude" },
        row,
        rights: ["R"],
        grant: "ask",
      });
    await ask("demo.letters");
    return { ...all, read, ask };
  }

  it("asks for each call, offers no release, and lets other reading be", async () => {
    const { approvals, session, call, read } = await asked();
    expect((await call("demo.rooms", { id: "r" })).status).toBe("done");
    expect((await call("demo.letters", { id: "1" })).status).toBe("waiting");
    expect(read).toEqual(["r"]);
    const [one] = await approvals.waiting(session);
    expect(one).toMatchObject({ reads: true, deletes: false });
    expect(one).not.toHaveProperty("sameKind");
    await expect(
      approvals.answer(session, one!.id, { allow: true, releaseMinutes: 15 }),
    ).rejects.toThrow();
    await approvals.answer(session, one!.id, { allow: true });
    expect((await call("demo.letters", { id: "1" })).status).toBe("done");
    expect((await call("demo.letters", { id: "2" })).status).toBe("waiting");
    expect(read).toEqual(["r", "1"]);
  });

  it("is covered by a plan only where the plan names it", async () => {
    const { approvals, session, call, read, ask } = await asked();
    const text = (r: unknown) => JSON.stringify(r);
    expect(text(await call(PROPOSE, { steps: [{ tool: "demo_letters" }] }))).toContain(
      "needs its input",
    );
    const steps = [{ tool: "demo_rooms" }, { tool: "demo_letters", input: { id: "1" } }];
    const plan = idIn(await call(PROPOSE, { steps }));
    const [waits] = await approvals.waiting(session);
    expect(waits!.preview).toContain("• Lesen: lesen");
    expect(waits!.preview).toContain('Liest: Lesen: {"id":"1"}');
    await approvals.answer(session, waits!.id, { allow: true });
    expect(text(await call("custoshome.plan.status", { plan }))).toContain("runs now");
    expect((await approvals.releases(session))[0]!.scopeTitle.de).toBe("Lesen");
    for (const id of ["1", "2"])
      expect((await call("demo.letters", { id, plan })).status).toBe("done");
    expect((await call("demo.rooms", { id: "a", plan })).status).toBe("done");
    expect(read).toEqual(["1", "2", "a"]);
    // Set to ask and not named: outside the plan, though in the same system.
    await ask("demo.rooms");
    expect((await call("demo.rooms", { id: "b", plan })).status).toBe("waiting");
    const [outside] = await approvals.waiting(session);
    expect(outside).toMatchObject({ departs: true, title: { de: "Lesen" } });
  });

  it("does not stand in the way of the plan tools themselves", async () => {
    const { approvals, session, call, ask } = await asked();
    await ask("custoshome");
    expect(JSON.stringify(await call("custoshome.plan.status", { plan: "x" }))).toContain(
      "No such plan is open",
    );
    expect(await approvals.waiting(session)).toEqual([]);
  });
});

describe("what is done (#173)", () => {
  const DAY = 24 * 60 * 60_000;
  const setUpDone = async () => {
    let ahead = 0;
    const all = await setUp(20, () => Date.now() + ahead);
    const { tools, rights, session, approvals, store } = all;
    tools.add({
      name: "demo.change",
      title: { en: "Entries", de: "Einträge" },
      description: "Made up.",
      kind: "write",
      rights: { by: "action", values: { rename: ["U"], delete: ["D"] } },
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["rename", "delete"] },
          name: { type: "string" },
        },
        required: ["action", "name"],
      },
      preview: async (i) => `${String(i.action)} ${String(i.name)}`,
      run: async () => "Done.",
    });
    await rights.setMany(session, [
      { column: { kind: "connection", id: "claude" }, row: "demo.change", level: "confirm" },
    ]);
    store.sessions.get = async () =>
      ({ userAgent: "Made-up browser" }) as Awaited<ReturnType<typeof store.sessions.get>>;
    /** Asks until the request waits, whatever the assistant is told about plans. */
    const ask = async (action: string, name: string, chat?: string) => {
      const input = { action, name, ...(chat ? { origin: { chat } } : {}) };
      for (let i = 0; i < 2; i++) {
        await all.call("demo.change", input);
        const found = (await approvals.waiting(session)).find((w) => w.input.includes(`"${name}"`));
        if (found) return found;
      }
      throw new Error("It does not wait");
    };
    const answer = (id: string, allow: boolean) => approvals.answer(session, id, { allow });
    const later = (ms: number) => {
      ahead += ms;
    };
    return { ...all, ask, answer, later };
  };

  it("lists answers with their device, and what has run out", async () => {
    const { approvals, session, ask, answer, later } = await setUpDone();
    const yes = await ask("rename", "a", "Garden");
    await answer(yes.id, true);
    later(1000);
    const no = await ask("delete", "b", "Garden");
    await answer(no.id, false);
    later(1000);
    const late = await ask("rename", "c");
    expect(await approvals.done(session)).toHaveLength(2);
    later(11 * 60_000);
    const done = await approvals.done(session);
    expect(done).toMatchObject([
      { id: late.id, outcome: "expired" },
      { id: no.id, outcome: "denied", device: "Made-up browser", chat: "Garden", deletes: true },
      { id: yes.id, outcome: "allowed", device: "Made-up browser", chat: "Garden" },
    ]);
    expect(JSON.stringify(done)).not.toContain("claude");
    // Only the person themselves, and only for some days.
    await expect(approvals.done({ ...session, via: "connection" } as Actor)).rejects.toThrow();
    later(4 * DAY);
    expect(await approvals.done(session)).toEqual([]);
  });

  it("marks a request by what happened in its chat within a day", async () => {
    const { ask, answer, later } = await setUpDone();
    expect((await ask("rename", "a")).hint).toMatchObject({ why: "no-chat" });
    for (const [name, why] of [
      ["b", "first"],
      ["c", "some"],
      ["d", "some"],
      ["e", "known"],
    ] as const) {
      const asked = await ask("rename", name, "Garden");
      expect(asked.hint).toMatchObject({ why });
      await answer(asked.id, true);
    }
    // What deletes gets no green light, however well known the chat is.
    const deletes = await ask("delete", "f", "Garden");
    expect(deletes.hint).toMatchObject({ why: "some", allowed: 4, denied: 0 });
    await answer(deletes.id, false);
    const after = (await ask("rename", "g", "Garden")).hint!;
    expect(after).toMatchObject({ why: "denied", allowed: 4, denied: 1 });
    expect(after.latest[0]).toMatchObject({ id: deletes.id, outcome: "denied" });
    // The same action from a chat with another name.
    expect((await ask("delete", "h", "Other")).hint).toMatchObject({ why: "same-denied" });
    later(DAY + 15 * 60_000);
    expect((await ask("rename", "i", "Garden")).hint).toMatchObject({ why: "first" });
  });

  it("locks an assistant with everything it has, and lets it go on later (#174)", async () => {
    const { approvals, session, call, ask, answer, store } = await setUpDone();
    store.oauth.getGrant = async (id) =>
      ({ id }) as Awaited<ReturnType<typeof store.oauth.getGrant>>;
    const proposed = await call(PROPOSE, {
      chat: "Garden",
      steps: [{ tool: "demo_change", input: { action: "delete", name: "a" } }],
    });
    const plan = idIn(proposed);
    await answer((await approvals.waiting(session))[0]!.id, true);
    await call("custoshome.plan.status", { plan });
    const no = await ask("rename", "b", "Other");
    const other = await ask("rename", "c", "Garden");
    await answer(no.id, false);
    await expect(approvals.lockAccess(session, "unknown")).rejects.toThrow();
    await approvals.lockAccess(session, no.id);
    expect(await approvals.waiting(session)).toEqual([]);
    expect(await approvals.releases(session)).toEqual([]);
    const locks = await approvals.lockedAccess(session);
    expect(locks).toMatchObject([{ app: "Claude" }]);
    expect(JSON.stringify(locks)).not.toContain('"claude"');
    for (const input of [
      { action: "rename", name: "d" },
      { action: "delete", name: "a", plan },
    ])
      expect(JSON.stringify(await call("demo.change", input))).toContain("locked your access");
    expect(JSON.stringify(await call("custoshome.plan.status", {}))).toContain(
      "locked your access",
    );
    expect(await approvals.done(session)).toContainEqual(
      expect.objectContaining({ id: other.id, outcome: "denied", how: { locked: true } }),
    );
    await approvals.unlockAccess(session, locks[0]!.id);
    expect(await approvals.lockedAccess(session)).toEqual([]);
    // The plan stays over; the no of the lock does not mark its chat.
    expect(
      JSON.stringify(await call("demo.change", { action: "delete", name: "a", plan })),
    ).toContain("No such plan is open");
    expect((await ask("rename", "e", "Garden")).hint).toMatchObject({ denied: 0 });
  });

  it("lists what ran in a plan, and marks what was not one of its steps", async () => {
    const { approvals, session, call, answer } = await setUpDone();
    const step = (name: string) => ({ action: "delete", name });
    const first = await call(PROPOSE, {
      purpose: "Tidy up",
      chat: "Garden",
      steps: [{ tool: "demo_change", input: step("a") }],
    });
    const plan = idIn(first);
    const [asked] = await approvals.waiting(session);
    await answer(asked!.id, true);
    await call("custoshome.plan.status", { plan });
    for (const name of ["a", "b"]) await call("demo.change", { ...step(name), plan });
    const [running] = await approvals.done(session);
    expect(running).toMatchObject({ purpose: "Tidy up", chat: "Garden", open: true });
    await call("custoshome.plan.done", { plan });
    const [done] = await approvals.done(session);
    expect(done).not.toHaveProperty("open");
    expect(done!.runs).toMatchObject({ count: 2, failed: 0 });
    const runs = done!.runs!.latest.map((r) => [r.input, r.rights, r.extra]);
    expect(runs).toContainEqual(["action: delete · name: a", ["D"], undefined]);
    expect(runs).toContainEqual(["action: delete · name: b", ["D"], true]);
  });
});

it("tells a program over REST that its plan waits, and starts it after the yes (#224)", async () => {
  const { log, rights, approvals, confirmations, tools, session } = await setUp(20);
  let ran = 0;
  tools.add({
    name: "demo.light",
    title: { en: "Light", de: "Licht" },
    description: "Made up.",
    kind: "write",
    rights: ["U"],
    preview: async () => "Schaltet das Licht ein.",
    run: async () => {
      ran++;
      return "Done.";
    },
  });
  await rights.setMany(session, [
    { column: { kind: "key", id: "vigil" }, row: "demo.light", level: "confirm" },
  ]);
  const rest = withPlans(
    restRoutes({
      tools: toolsForRest(tools),
      rights,
      confirmations,
      log,
      writes: true,
      info: { title: "Demo", version: "0" },
      account: async () => null,
      authenticate: async () => ({
        account: session.account!,
        actor: { ...session, via: "api", viaId: "vigil" } as Actor,
        through: { scopes: [], cap: "write", app: "key:vigil" },
        app: "API key DomusVigil",
      }),
    }),
  );
  const send = async (path: string, body?: unknown, plan?: string) => {
    const res = (await rest(
      new Request(`https://home.example.org/rest/v1/${path}`, {
        ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
        headers: plan ? { Plan: plan } : {},
      }),
      {} as Parameters<typeof rest>[1],
    ))!;
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const proposal = { steps: [{ tool: "demo.light", input: {} }] };
  const first = await send("custoshome/plan/propose", proposal);
  expect(first).toMatchObject({
    status: 202,
    body: { status: "waiting", data: { state: "waiting" } },
  });
  const { plan } = first.body.data as { plan: string };
  // Handed in again it is the same question, and a call has to wait for the answer.
  expect(await send("custoshome/plan/propose", proposal)).toMatchObject({
    body: { data: { plan } },
  });
  expect(await send("demo/light", {}, plan)).toMatchObject({
    status: 409,
    body: { code: "plan-waiting" },
  });
  expect((await send(`custoshome/plan/status?plan=${plan}`)).status).toBe(202);
  const [asked, ...more] = await approvals.waiting(session);
  expect(more).toEqual([]);
  await approvals.answer(session, asked!.id, { allow: true });
  expect(await send(`custoshome/plan/status?plan=${plan}`)).toMatchObject({
    status: 200,
    body: { data: { plan, state: "open" } },
  });
  expect((await send("demo/light", {}, plan)).status).toBe(200);
  expect(ran).toBe(1);
});

describe("a preview that refuses the change", () => {
  const setUpRefused = async (level: "write" | "confirm", via: "connection" | "api") => {
    const { rights, approvals, confirmations, tools, session, actor, call } = await setUp(20);
    const ran: string[] = [];
    const refuse = async (): Promise<string> => {
      throw new PreviewRefused("Pull the image first.");
    };
    for (const name of ["demo.light", "demo.move"])
      tools.add({
        name,
        title: { en: name, de: name },
        description: "Made up.",
        kind: "write",
        rights: ["U"],
        preview: name === "demo.move" ? refuse : async () => "Schaltet das Licht ein.",
        run: async () => {
          ran.push(name);
          return "Done.";
        },
      });
    await rights.setMany(
      session,
      ["demo.light", "demo.move"].map((row) => ({
        column: { kind: "connection" as const, id: "claude" },
        row,
        level: row === "demo.move" ? level : "confirm",
      })),
    );
    const move = (given: Record<string, unknown> = {}) =>
      confirmations.run<string, unknown>({
        actor: { ...actor, via } as Actor,
        tool: "demo.move",
        through: { scopes: ["mcp:read", "mcp:write"], connection: "claude" },
        args: given,
        kind: "write",
        preview: refuse,
        run: async () => ran.push("demo.move"),
      });
    return { approvals, session, call, move, ran };
  };
  const refused = { status: "done", result: { text: "Pull the image first.", failed: true } };

  it.each(["connection", "api"] as const)(
    "ends the call before anybody is asked: %s",
    async (via) => {
      const { approvals, session, move, ran } = await setUpRefused("confirm", via);
      expect(await move()).toEqual(refused);
      expect(await approvals.waiting(session)).toEqual([]);
      expect(ran).toEqual([]);
    },
  );

  it("shows the reason in a plan, and ends a call beside one", async () => {
    const { approvals, session, call, move } = await setUpRefused("write", "connection");
    const first = await call(PROPOSE, {
      steps: [
        { tool: "demo_light", input: {} },
        { tool: "demo_move", input: {} },
      ],
    });
    const [plan] = await approvals.waiting(session);
    expect(plan!.preview).toContain("Pull the image first.");
    await approvals.answer(session, plan!.id, { allow: false });
    await call("custoshome.plan.status", { plan: idIn(first) });

    const second = await call(PROPOSE, { steps: [{ tool: "demo_light", input: {} }] });
    const [light] = await approvals.waiting(session);
    await approvals.answer(session, light!.id, { allow: true });
    await call("custoshome.plan.status", { plan: idIn(second) });
    expect(await move({ plan: idIn(second) })).toEqual(refused);
    expect(await approvals.waiting(session)).toEqual([]);
  });
});
