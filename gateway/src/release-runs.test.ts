import { type Actor, memoryStore } from "@basis-app/server";
import { expect, it } from "vitest";
import { ReleaseRuns } from "./release-runs.ts";

it("names what a call was about, and says when there was nothing to change", async () => {
  const runs = new ReleaseRuns(memoryStore(), () => Date.now());
  const actor = { account: { id: "sam" } } as Actor;
  const title = { en: "Change", de: "Ändern" };
  const one = async (args: Record<string, unknown>, answer: string, failed = false) => {
    await runs.during(async () => {
      runs.byItself(answer);
      await runs.noted({ actor, title, kind: null, args }, async () => answer, {
        result: (r) => r,
        failed: () => failed,
      });
    });
    return (await runs.of("sam", answer)).latest[0]!;
  };
  expect(await one({ repo: "someone/garden", name: "x" }, "Done.")).toMatchObject({
    target: "garden",
    targetBy: "repo",
  });
  expect(await one({ items: [{ name: "Hall" }, { name: "Attic" }] }, "Two.")).toMatchObject({
    target: "Hall, Attic",
  });
  const same = await one({ name: "home.example" }, "It is that already. Nothing to change.");
  expect(same).toMatchObject({ target: "home.example", unchanged: true });
  expect(await one({ token: "abc" }, "Nothing to change?", true)).not.toHaveProperty("unchanged");
  expect(await one({ token: "abc" }, "Ok.")).not.toHaveProperty("target");
});
