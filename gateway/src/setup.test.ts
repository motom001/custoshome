import { describe, expect, it } from "vitest";
import { publicOrigin, setupHandler } from "./setup.ts";

const TOKEN = "Abcdefghijklmnopqrstuvwx";
const info = { address: "127.0.0.1", origin: "http://localhost:3000", https: false };

function make() {
  const calls: { email: string; publicUrl: string }[] = [];
  const handler = setupHandler({
    token: TOKEN,
    finish: async (input) => {
      calls.push(input);
      return `${input.publicUrl}/password/once`;
    },
  });
  const post = (body: string, path = `/setup/${TOKEN}`) =>
    handler(
      new Request(`http://localhost:3000${path}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      }),
      info,
    );
  return { handler, calls, post };
}

describe("setup page of the first start (#37)", () => {
  it("shows the form only with the token, prefilled with the address in use", async () => {
    const { handler } = make();
    const page = await handler(new Request(`http://localhost:3000/setup/${TOKEN}`), info);
    expect(page!.status).toBe(200);
    expect(await page!.text()).toContain('value="http://localhost:3000"');
    const other = await handler(
      new Request("http://localhost:3000/setup/wrongwrongwrongwrongwrong"),
      info,
    );
    expect(await other!.text()).not.toContain("<form");
    const german = await handler(
      new Request("http://localhost:3000/", { headers: { "accept-language": "de-DE,de;q=0.9" } }),
      info,
    );
    expect(await german!.text()).toContain("wartet auf die Einrichtung");
  });

  it("starts with valid values, then the link is used up", async () => {
    const { calls, post } = make();
    const r = await post("email=admin%40example.org&url=https%3A%2F%2Fcustoshome.example.org%2F");
    expect(r!.status).toBe(303);
    expect(r!.headers.get("location")).toBe("https://custoshome.example.org/password/once");
    expect(calls).toEqual([
      { email: "admin@example.org", publicUrl: "https://custoshome.example.org" },
    ]);
    expect((await post("email=x%40example.org&url=https%3A%2F%2Fother.example.org"))!.status).toBe(
      410,
    );
  });

  it("refuses wrong values and a wrong token", async () => {
    const { calls, post } = make();
    expect((await post("email=nobody&url=https%3A%2F%2Fcustoshome.example.org"))!.status).toBe(422);
    expect(
      (await post("email=admin%40example.org&url=https%3A%2F%2Fcustoshome.example.org%2Fmcp"))!
        .status,
    ).toBe(422);
    expect(
      (await post(
        "email=admin%40example.org&url=https%3A%2F%2Fcustoshome.example.org",
        "/setup/wrongwrongwrongwrongwrong",
      ))!.status,
    ).toBe(503);
    expect(calls).toEqual([]);
  });

  it("keeps only the origin of an http(s) address", () => {
    expect(publicOrigin("https://custoshome.example.org")).toBe("https://custoshome.example.org");
    expect(publicOrigin("http://192.168.1.10:3000/")).toBe("http://192.168.1.10:3000");
    expect(publicOrigin("javascript:alert(1)")).toBeNull();
    expect(publicOrigin("https://user:pw@custoshome.example.org")).toBeNull();
  });
});
