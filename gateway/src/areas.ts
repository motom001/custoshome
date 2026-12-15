/**
 * The Workbench areas of CustosHome, read by the server (rights per area) and the page in the browser alike. Plain
 * data, so the browser build does not pull in server code: each side passes it to `createAreaList`.
 *
 * - `packages`: install and set up a package per system (Docker, the network, the NAS …), ADR 0001 section 2.
 * - `connections`: one per device or host of a package, each with its own name, address and sign-in (basis-app ADR
 *   0004); the routes are those of `packages`, so the same right covers both.
 * - `tools`: every tool of every package and connection, as the REST API (`/rest/v1`, basis-app ADR 0005) describes
 *   it for the person signed in, to look through and call; an admin may "View as" a person or an approved AI
 *   assistant. Its data comes from `/rest`, which checks the rights of each call itself.
 * - `users`: user accounts (invite, rights to manage areas, password link, second factor, passkeys, devices, lock)
 *   and the system accounts the installed packages run under (#85, basis-app #174). No absence: CustosHome has no
 *   tasks to hand on.
 * - `read-rules`: which AI assistant may read which package, as rules with an overview and a test run (basis-app
 *   ADR 0003); "None" of the matrix moved there at the first start with them.
 * - `rights`: the rights matrix, connections in the columns, systems with their groups and tools in the rows (#6);
 *   it still decides what an assistant may change.
 * - `ai-assistants`: in three columns like `users` (basis-app #324): the help to connect Claude or another AI
 *   assistant and every approved one in the middle, each opening like a user with its rights and "Disconnect" (#74).
 * - `api-keys`: every API key of every account, for admins (basis-app #319): whose it is, what it may, when it was
 *   last used and when it ends, and "Revoke". People make their own keys in "My account".
 *
 * Users, AI assistants, API keys, read rules and rights stand together under "Accounts and security" (#89): who may do what.
 * - `calls`: every call of a tool, like the network panel of a browser (basis-app #322): who called which tool on which
 *   connection, how it ended, how long it took, and the package's requests to the device, summed per host and status.
 * - `versions`: the running version, whether a newer one is on its channel, basis-app, libraries and packages.
 *
 * `help` is the page of the manual (motom001/custoshome-website, `MANUAL_URL`) that the "?" after the area's title opens.
 *
 * What CustosHome found in the home (ADR 0002) stands at the bottom of the overview, not in an area of its own; its
 * routes need the right of `packages`, since setting up a finding installs a package and adds a connection.
 *
 * Counts in the navigation: installed packages, connections, user accounts that are not locked and connected AI
 * assistants as amounts, a dot beside Versions while a newer version is out on the channel, and beside the overview
 * the findings still to set up (bold, hidden at 0; only with the right of `packages`). Rules and the rights matrix have no count.
 */
/** The manual on the website; `{lang}` becomes the language of the interface ("de", "en"). */
export const MANUAL_URL = "https://motom001.github.io/custoshome-website/{lang}/manual/";
export const WORKBENCH_BASE = "/workbench";
/** "My account": `MyAccount` of basis-app in the same page, `/account/<group>/<item>`. */
export const ACCOUNT_BASE = "/account";
export const GROUPS = ["build", "accounts", "data", "settings", "maintenance"] as const;
export const AREAS = [
  {
    path: "packages",
    group: "build",
    middle: true,
    onTheGo: 1,
    sensitive: true,
    counter: "packages",
    help: "packages/",
  },
  {
    path: "connections",
    group: "build",
    middle: true,
    sensitive: true,
    counter: "connections",
    help: "connections/",
  },
  { path: "tools", group: "build", middle: true },
  { path: "users", group: "accounts", middle: true, sensitive: true, counter: "users" },
  {
    path: "ai-assistants",
    group: "accounts",
    middle: true,
    counter: "ai-assistants",
    help: "ai-assistants/",
  },
  { path: "api-keys", group: "accounts", middle: true, sensitive: true },
  { path: "read-rules", group: "accounts", onTheGo: 2, help: "rights/" },
  { path: "rights", group: "accounts", help: "rights/" },
  { path: "calls", group: "maintenance", middle: true },
  { path: "versions", group: "maintenance", counter: "versions", help: "versions/" },
] as const;
/** Beside the overview: findings still to set up (counter `found`), for those who may manage packages. */
export const OVERVIEW_COUNT = { counter: "found", area: "packages" } as const;
