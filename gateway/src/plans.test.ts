import { randomBytes } from "node:crypto";
import {
  type Actor,
  AuditLog,
  McpTools,
  RequestLog,
  Rights,
  WebPush,
  memoryStore,
} from "@basis-app/server";
import { expect, it } from "vitest";
import { PROPOSE, PlanApprovals, PlanConfirmations, Plans, planTools } from "./plans.ts";

/** What takes longer than a test over HTTP should: an answer after the assistant stopped waiting. Made-up data only. */
async function setUp(holdMs: number) {
  const store = memoryStore();
  const clock = Date.now;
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
  const call = (name: string, args: Record<string, unknown>) =>
    confirmations.run<string, unknown>({
      actor,
      tool: name,
      through,
      args,
      app: "Claude",
      kind: tools.get(name)!.kind,
      preview: async () => "",
      run: async () => tools.get(name)!.run(args, { actor, scopes: through.scopes }),
    });
  return { store, rights, plans, approvals, tools, session, actor, call };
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
  expect(asked!.preview).toBe("1. Ändert: Licht: Schaltet das Licht ein. 2. Liest: nichts");
  expect(asked!.title.de).toBe("Plan mit 1 Schritt");
  expect(text(await call("custoshome.plan.status", {}))).toContain("waits for the person");
  await approvals.answer(session, asked!.id, { allow: true });
  expect(text(await call("custoshome.plan.status", {}))).toContain("runs now");
  expect((await plans.open(actor))?.steps).toHaveLength(1);
  expect(text(await call("custoshome.plan.status", {}))).toContain("still to do");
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
