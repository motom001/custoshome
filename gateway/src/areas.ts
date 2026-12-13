/**
 * The Workbench areas of CustosHome, read by the server (rights per area) and the page in the browser alike. Plain
 * data, so the browser build does not pull in server code: each side passes it to `createAreaList`.
 *
 * - `found`: what CustosHome found in the home and which package fits it (ADR 0002).
 * - `packages`: install and set up a package per system (Docker, the network, the NAS …), ADR 0001 section 2.
 * - `connections`: one per device or host of a package, each with its own name, address and sign-in (basis-app ADR
 *   0004); the routes are those of `packages`, so the same right covers both.
 * - `rights`: the rights matrix, connections in the columns, systems with their groups and tools in the rows (#6).
 * - `ai-assistants`: the address and the steps to connect Claude or another AI assistant, and every approved one with
 *   "Disconnect" (#74).
 * - `versions`: the running version, whether a newer one is on its channel, basis-app, libraries and packages.
 */
export const WORKBENCH_BASE = "/workbench";
/** "My account": `MyAccount` of basis-app in the same page, `/account/<group>/<item>`. */
export const ACCOUNT_BASE = "/account";
export const GROUPS = ["build", "accounts", "data", "settings", "maintenance"] as const;
export const AREAS = [
  { path: "found", group: "build", middle: true },
  { path: "packages", group: "build", middle: true, onTheGo: 1, sensitive: true },
  { path: "connections", group: "build", middle: true, sensitive: true },
  { path: "rights", group: "settings", onTheGo: 2 },
  { path: "ai-assistants", group: "settings" },
  { path: "versions", group: "maintenance" },
] as const;
