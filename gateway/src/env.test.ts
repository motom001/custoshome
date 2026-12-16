import { describe, expect, it } from "vitest";
import { envSetting } from "./env.ts";

describe("environment variables (#37)", () => {
  it("reads the prefixed name first", () => {
    const warned: string[] = [];
    const env = { CUSTOSHOME_PORT: "4000", PORT: "5000" };
    expect(envSetting("PORT", env, (m) => warned.push(m))).toBe("4000");
    expect(warned).toEqual([]);
  });

  it("still takes the old name, with a warning", () => {
    const warned: string[] = [];
    expect(
      envSetting("PUBLIC_URL", { PUBLIC_URL: "https://custoshome.example.org" }, (m) =>
        warned.push(m),
      ),
    ).toBe("https://custoshome.example.org");
    expect(warned[0]).toContain("CUSTOSHOME_PUBLIC_URL");
  });

  it("never takes a plain HOST, which many systems set for something else", () => {
    expect(envSetting("HOST", { HOST: "nas" }, () => {})).toBeUndefined();
    expect(envSetting("HOST", { CUSTOSHOME_HOST: "127.0.0.1" }, () => {})).toBe("127.0.0.1");
  });

  it("counts empty as not set", () => {
    expect(envSetting("ADMIN_EMAIL", { CUSTOSHOME_ADMIN_EMAIL: "  " }, () => {})).toBeUndefined();
  });
});
