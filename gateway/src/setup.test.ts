import { describe, expect, it } from "vitest";
import { publicOrigin, setupHandler } from "./setup.ts";

const CODE = "ABCD-EFGH-JKMN";
const info = { address: "127.0.0.1", origin: "http://localhost:3000", https: false };

function make() {
  const calls: { email: string; publicUrl: string; locale: string }[] = [];
  let removed = false;
  const code = {
    check: (input: unknown) =>
      removed
        ? ("done" as const)
        : !input
          ? ("missing" as const)
          : input === CODE
            ? ("ok" as const)
            : ("wrong" as const),
    remove: async () => {
      removed = true;
    },
  };
  const handler = setupHandler({
    code,
    dataDir: "/data",
    finish: async (input) => {
      calls.push(input);
      return `${input.publicUrl}/password/once`;
    },
  });
  const post = (body: string, path = "/setup") =>
    handler(
      new Request(`http://localhost:3000${path}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      }),
      info,
    );
  return { handler, calls, post, removed: () => removed };
}

const good = `code=${CODE}&email=admin%40example.org&url=https%3A%2F%2Fcustoshome.example.org%2F`;

describe("setup page of the first start (#37, #50)", () => {
  it("shows the form at every address, prefilled with the address in use, and asks for the code", async () => {
    const { handler } = make();
    for (const path of ["/", "/workbench", "/setup"]) {
      const page = await handler(new Request(`http://localhost:3000${path}`), info);
      expect(page!.status).toBe(200);
      const body = await page!.text();
      expect(body).toContain('value="http://localhost:3000"');
      expect(body).toContain('name="code"');
      expect(body).toContain("SETUP_CODE");
    }
    const german = await handler(
      new Request("http://localhost:3000/", { headers: { "accept-language": "de-DE,de;q=0.9" } }),
      info,
    );
    expect(await german!.text()).toContain("Einrichtungscode");
  });

  it("starts with the right code and valid values, then the code is gone", async () => {
    const { calls, post, removed } = make();
    const r = await post(good);
    expect(r!.status).toBe(303);
    expect(r!.headers.get("location")).toBe("https://custoshome.example.org/password/once");
    expect(calls).toEqual([
      { email: "admin@example.org", publicUrl: "https://custoshome.example.org", locale: "en" },
    ]);
    expect(removed()).toBe(true);
    expect((await post(good))!.status).toBe(410);
  });

  it("refuses a missing or wrong code, wrong values and another address", async () => {
    const { calls, post } = make();
    expect((await post(good.replace(CODE, "")))!.status).toBe(403);
    expect((await post(good.replace(CODE, "AAAA-AAAA-AAAA")))!.status).toBe(403);
    expect((await post(good.replace("admin%40example.org", "nobody")))!.status).toBe(422);
    expect((await post(`${good}mcp`))!.status).toBe(422);
    expect((await post(good, "/elsewhere"))!.status).toBe(503);
    expect(calls).toEqual([]);
  });

  it("keeps what was typed when it refuses", async () => {
    const { post } = make();
    const body = await (await post(good.replace(CODE, "AAAA-AAAA-AAAA")))!.text();
    expect(body).toContain('value="AAAA-AAAA-AAAA"');
    expect(body).toContain('value="admin@example.org"');
  });

  it("looks like the server's own pages and serves their styles itself", async () => {
    const { handler } = make();
    const page = await handler(new Request("http://localhost:3000/"), info);
    const body = await page!.text();
    expect(body).toContain('class="bas-page"');
    for (const sheet of ["/_basis/ui/tokens.css", "/_basis/ui/parts.css", "/_basis/pages.css"]) {
      expect(body).toContain(`href="${sheet}"`);
      const css = await handler(new Request(`http://localhost:3000${sheet}`), info);
      expect(css!.status).toBe(200);
      expect(css!.headers.get("content-type")).toContain("text/css");
    }
  });

  it("keeps only the origin of an http(s) address", () => {
    expect(publicOrigin("https://custoshome.example.org")).toBe("https://custoshome.example.org");
    expect(publicOrigin("http://192.168.1.10:3000/")).toBe("http://192.168.1.10:3000");
    expect(publicOrigin("javascript:alert(1)")).toBeNull();
    expect(publicOrigin("https://user:pw@custoshome.example.org")).toBeNull();
  });
});
