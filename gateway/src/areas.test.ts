import { expect, it } from "vitest";
import { cataloguePage } from "./areas.ts";
import { CATALOGUE_URL } from "./packages.ts";

it("finds the page of a package beside the catalogue, German at the root and English under en/", () => {
  const root = new URL(".", CATALOGUE_URL).href;
  expect(cataloguePage("fritzbox", "de")).toBe(`${root}package/fritzbox/index.html`);
  expect(cataloguePage("fritzbox", "en")).toBe(`${root}en/package/fritzbox/index.html`);
});
