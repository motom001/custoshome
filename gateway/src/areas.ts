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
 * - `sign-in-protection`: how many failed tries are allowed, what is never locked, whom a second factor or a passkey is
 *   required of, sign-in through a provider, and the locked sign-ins. The Workbench brings the page by itself.
 * - `rights`: one table of who may do what (#6, basis-app ADR 0006): packages with their connections, groups and tools
 *   in the rows, AI assistants and API keys in the columns, each with create, read, update, delete and execute.
 * - `ai-assistants`: in three columns like `users` (basis-app #324): the help to connect Claude or another AI
 *   assistant and every approved one in the middle, each opening like a user with its rights and "Disconnect" (#74).
 * - `api-keys`: the API keys of CustosHome, for admins only: what each is for and may do, who is responsible and who is
 *   asked, renew, pause and revoke. "My account" shows a person the ones they are responsible for.
 *
 * Users, AI assistants, API keys and rights stand together under "Accounts and security" (#89): who may do what.
 * - `backup`: back up now, schedule, trial restore, restore and the copy off site (#142). For admins only: whoever
 *   restores a backup replaces every account and right.
 * - `encryption`: the key's state, the emergency sheet with key and emergency code, and what is sealed (#142).
 * - `calls`: every call of everyone, like the network panel of a browser (basis-app #322): who called which tool on which
 *   connection, how it ended, how long it took, and the package's requests to the device, summed per host and status.
 * - `call-log`: what is kept of each call beside its line, where and how long, and the debug mode that keeps everything
 *   for a while. For admins only: raw requests hold data of the devices.
 * - `logging`: how much the log of CustosHome tells, where and how long it is kept, and whether it goes to a log server.
 * - `log`: what CustosHome itself did: start and stop, requests, sign-ins, changes, tool calls and troubles.
 * - `errors`: what people sent with "Report an error", and the errors of the page and the server.
 * - `health`: CPU, memory and network of the container, the processes, and how full the folders are.
 * - `maintenance-mode`: stops every AI assistant and API key and signs everyone else out (#174); only for admins.
 * - `versions`: the running version, whether a newer one is on its channel, basis-app, libraries and packages.
 *
 * What waits for a person's yes stands in the work area, not here: the Workbench is where CustosHome is set up.
 *
 * `help` is the page of the manual (motom001/custoshome-website, `MANUAL_URL`) that the "?" after the area's title opens.
 *
 * What CustosHome found in the home (ADR 0002) stands at the bottom of the overview, not in an area of its own; its
 * routes need the right of `packages`, since setting up a finding installs a package and adds a connection.
 *
 * Counts in the navigation: installed packages, connections, user accounts that are not locked and connected AI
 * assistants as amounts, a dot beside Versions while a newer version is out on the channel, and beside the overview
 * the findings still to set up (bold, hidden at 0; only with the right of `packages`). The rights have no count.
 */
/** The manual on the website; `{lang}` becomes the language of the interface ("de", "en"). */
export const MANUAL_URL = "https://motom001.github.io/custoshome-website/{lang}/manual/";
/** The page of a package on the website of custoshome-registry: German at the root, English under `en/`. */
export const cataloguePage = (id: string, language: string) =>
  `https://motom001.github.io/custoshome-registry/${language.startsWith("de") ? "" : "en/"}package/${encodeURIComponent(id)}/index.html`;
export const WORKBENCH_BASE = "/workbench";
/** "My account": a window over the page the person was on, `/account/<group>/<item>`. */
export const ACCOUNT_BASE = "/account";
/** The server has pages of its own below `/account`: setting up the second factor, and passkeys without this page. */
export const isAccountPage = (pathname: string) =>
  /^\/account(?:\/(?:account|security|interfaces|display|notifications|about)(?:\/[^/]+)?)?$/u.test(
    pathname,
  );
/**
 * "My area", the work area beside the Workbench, for everyone signed in: what waits for my yes (a notification opens
 * it), and what my AI assistants and API keys did. Each person sees only their own.
 */
export const APPROVALS_BASE = "/approvals";
export const MY_CALLS_BASE = "/my-calls";
/** The setup assistant of the first start, and its routes. */
export const SETUP_PAGE = "/setup";
export const SETUP_API = "/api/setup";
/** The source code, for "About CustosHome". */
export const REPOSITORY = "motom001/custoshome";
/** Where the quiet link "Support the project" leads. */
export const SUPPORT_URL = "https://github.com/sponsors/motom001";
export const GROUPS = ["build", "accounts", "data", "settings", "maintenance"] as const;
/** What the navigation shows until somebody chooses otherwise; only the last level, "all", shows the hidden areas. */
export const START_LEVEL = "household";
export const AREAS = [
  {
    path: "packages",
    group: "build",
    middle: true,
    onTheGo: 0,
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
    path: "sign-in-protection",
    group: "accounts",
    alsoWith: ["users"],
    sensitive: true,
    help: "sign-in-protection/",
  },
  {
    path: "ai-assistants",
    group: "accounts",
    middle: true,
    counter: "ai-assistants",
    help: "ai-assistants/",
  },
  { path: "api-keys", group: "accounts", middle: true, sensitive: true, help: "api-keys/" },
  { path: "rights", group: "accounts", onTheGo: 1, help: "rights/" },
  { path: "backup", group: "data", sensitive: true, help: "backup/" },
  { path: "encryption", group: "data", sensitive: true, help: "backup/#emergency-sheet" },
  { path: "call-log", group: "settings", sensitive: true },
  // Few people need these three: the search finds them, and an admin shows them under "Customise Workbench".
  { path: "region", group: "settings", from: "all", help: "look/#region" },
  { path: "languages", group: "settings", from: "all", help: "look/#languages" },
  { path: "designs", group: "settings", middle: true, from: "all", help: "look/#designs" },
  { path: "logging", group: "settings", sensitive: true, help: "log/" },
  { path: "calls", group: "maintenance", middle: true },
  { path: "log", group: "maintenance", middle: true, sensitive: true, help: "log/" },
  { path: "errors", group: "maintenance", middle: true, counter: "errors", help: "log/#errors" },
  { path: "health", group: "maintenance", sensitive: true, help: "health/" },
  { path: "maintenance-mode", group: "maintenance", sensitive: true },
  { path: "versions", group: "maintenance", counter: "versions", help: "versions/" },
] as const;
/** Beside the overview: findings still to set up (counter `found`), for those who may manage packages. */
export const OVERVIEW_COUNT = { counter: "found", area: "packages" } as const;
