import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoryStore } from "@basis-app/server";
import { unboundRoutes, unknownAreasInRules } from "@basis-app/workbench/server";
import { expect, it } from "vitest";
import { createGateway } from "./app.ts";

/**
 * Every route of the Workbench belongs to an area, so that only who manages the area reaches it. The routes are the
 * addresses named in the code of the server and of the page; a new one without a rule fails here.
 */

/** For everyone signed in, each only their own, or before anyone is: no area, so no rule. */
const WITHOUT_AREA = [
  "/api/account",
  "/api/approvals",
  "/api/client-errors",
  "/api/keys",
  "/api/look",
  "/api/me",
  "/api/my",
  "/api/push",
  "/api/reports",
  "/api/setup",
  "/api/status",
  // Bound by `@basis-app/workbench` itself.
  "/api/workbench",
];
const ITS_OWN = new Set(["/api/account/second-factor/requirement"]);

function namedRoutes(): string[] {
  const found = new Set<string>();
  for (const folder of ["../src/", "../web/src/"]) {
    const dir = new URL(folder, import.meta.url);
    for (const file of readdirSync(dir)) {
      if (!/\.tsx?$/u.test(file) || file.includes(".test.")) continue;
      const code = readFileSync(new URL(file, dir), "utf8").replaceAll(
        /^\s*(?:\/\/|\/?\*).*$/gmu,
        "",
      );
      for (const [, path] of code.matchAll(/["`](\/api\/[a-z][a-z/-]*)/gu))
        found.add(path!.replace(/\/$/u, ""));
    }
  }
  return [...found].toSorted();
}

it("binds every route of the Workbench to an area", () => {
  const dir = mkdtempSync(join(tmpdir(), "custoshome-routes-"));
  try {
    const { workbench } = createGateway({
      store: memoryStore(),
      data: {
        dir,
        backups: join(dir, "backups"),
        hold: async () => {},
        reopen: () => {},
        onRestored: () => {},
      },
      issuer: "http://localhost:3000",
    });
    const routes = namedRoutes();
    expect(routes).toContain("/api/rights");
    const managed = routes.filter(
      (path) =>
        ITS_OWN.has(path) || !WITHOUT_AREA.some((p) => path === p || path.startsWith(`${p}/`)),
    );
    expect(
      unboundRoutes(
        workbench.rules,
        managed.map((path) => ({ method: "GET", path })),
      ),
    ).toEqual([]);
    expect(unknownAreasInRules(workbench.areas, workbench.rules)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
