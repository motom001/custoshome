import { resolve } from "node:path";
import type { Catalogues, PackageManager, PackageRunner, Store } from "@basis-app/packages";
import {
  type AccountRoutesOptions,
  type Actor,
  AdminAreas,
  type AuditLog,
  type Handler,
  type OAuthServer,
  type RequestInfo,
  type ApiKeys,
  type Rights,
  type ServiceAccounts,
  type Sessions,
  type Store as ServerStore,
  type WebPush,
  type RequestLog,
  Forbidden,
  Refused,
  accountRoutes,
  approvalRoutes,
  assistantsRoutes,
  rightsRoutes,
  serviceAccountRoutes,
  sessionOf,
  backupRoutes,
  encryptionRoutes,
  offsiteRoutes,
  signInRedirect,
} from "@basis-app/server";
import {
  createAreaList,
  createBackupServer,
  createCallsServer,
  createErrorsServer,
  createLogServer,
  createReportsServer,
  createSystemHealth,
  type ErrorStore,
  manualIndex,
  type ReportStore,
  type Log,
  type CallsRequestLog,
  createPackagesServer,
  createVersionsServer,
  createWorkbenchServer,
  componentsFromFile,
  installedVersion,
  newerVersionCounter,
  registryLatestVersion,
  rule,
} from "@basis-app/workbench/server";
import type { CustosMaintenance } from "./maintenance.ts";
import { myCalls } from "./my-calls.ts";
import type { PlanApprovals } from "./plans.ts";
import { SAME_MINUTES } from "./same-kind.ts";
import {
  APPROVALS_BASE,
  AREAS,
  GROUPS,
  isAccountPage,
  MANUAL_URL,
  REPOSITORY,
  START_LEVEL,
  OVERVIEW_COUNT,
  MY_CALLS_BASE,
  SUPPORT_URL,
  WORKBENCH_BASE,
} from "./areas.ts";
import type { Safekeeping } from "./backup.ts";
import { type ConnectionCalls, withConnectionCalls } from "./connection-calls.ts";
import type { Discovery } from "./discovery.ts";
import { LOGO_SVG } from "./logo.ts";
import { siteFiles } from "./site.ts";
import { UploadRefused } from "./uploads.ts";
import type { FileStorages } from "./file-storage.ts";
import type { Upstreams } from "./upstream.ts";
import { COMMIT, IMAGE, NAME, VERSION } from "./version.ts";

/**
 * The Workbench of CustosHome in the browser: install packages and set who may use which tool. The JSON routes
 * (`/api/workbench/...`, `/api/rights`) need a signed-in admin; the page itself is the built client in `site`.
 */
export function workbenchRoutes(options: {
  store: ServerStore;
  log: AuditLog;
  clock: () => number;
  sessions: Sessions;
  oauth: OAuthServer;
  rights: Rights;
  packages: {
    manager: PackageManager;
    catalogues: Catalogues;
    runner: PackageRunner;
    store: Store;
    discovery?: Discovery;
    /** Pass-through packages: "Test connection" connects to their MCP server, they have no code to call. */
    upstreams?: Pick<Upstreams, "check">;
    fileStorages?: Pick<FileStorages, "check">;
    /** How the calls of those two went, for the mark of their connections (#195). */
    calls?: ConnectionCalls;
    /** The system accounts the packages run under, shown in the users area. */
    serviceAccounts?: ServiceAccounts;
  };
  /** The public address; requests that change something must come from it. */
  issuer: string;
  /** "My account" (`/api/account`) for everyone signed in; the page is `MyAccount` of basis-app at `/account`. */
  account?: Omit<AccountRoutesOptions, "authenticate" | "store" | "sessions" | "oauth">;
  /** What waits for a person's yes, and the notifications that tell them (#149). */
  approvals: PlanApprovals;
  push: WebPush;
  /** What the call log keeps (basis-app #338); its settings are under Calls. */
  requests?: RequestLog;
  /** API keys: each is an app of the read rules beside the AI assistants (basis-app #321). */
  apiKeys?: ApiKeys;
  /** Backup, restore, the key and the emergency code (#142). */
  safekeeping?: Safekeeping;
  /** The log of what CustosHome did, and how it is kept. */
  technicalLog: Log;
  logLevel?: string;
  /** Hears the time zone of the area "Region", at the start and after each change. */
  onTimeZone?: (zone: string) => void;
  /** Errors and what people report; default in memory. */
  errorStore?: ErrorStore;
  reportStore?: ReportStore;
  /** Folders whose free space System health shows. */
  folders?: readonly { readonly id: string; readonly path: string }[];
  /** Maintenance mode (#174). */
  maintenance: CustosMaintenance;
  /** Folder of the built page (`gateway/web/dist`); without it only the JSON routes answer. */
  site?: string;
  /** For tests: where the newest version comes from; by default the image registry, only in the image. */
  latestVersion?: () => Promise<string | null>;
  /** For tests: the component list of the build; by default /app/components.csv of the image. */
  componentsFile?: string;
}) {
  const { store, log, clock, sessions } = options;
  const adminAreas = new AdminAreas(store, log, clock);
  const areas = createAreaList({
    base: WORKBENCH_BASE,
    groups: GROUPS,
    areas: AREAS,
    overviewCount: OVERVIEW_COUNT,
  });

  // The JSON routes of the Workbench get only the request; the session also needs to know about https.
  const infos = new WeakMap<Request, RequestInfo>();
  const actorOf = async (request: Request): Promise<Actor | null> => {
    const info = infos.get(request);
    return info ? ((await sessionOf(sessions, request, info))?.actor ?? null) : null;
  };

  /** Whether the Workbench has an area for this person; without one they only have the work area. */
  const manages = async (actor: Actor | null): Promise<boolean> => {
    if (!actor?.account) return false;
    const managed = await adminAreas.managedAreas(actor);
    return managed === null || (managed !== false && managed.some((area) => areas.get(area)));
  };

  /** The language of My account, else that of the installation. */
  const languageFor = async (request: Request): Promise<string> =>
    (await actorOf(request))?.account?.locale ?? workbench.language(request);

  const runner = options.packages.runner;
  const { upstreams, fileStorages } = options.packages;
  const packages = createPackagesServer({
    manager: options.packages.manager,
    catalogues: options.packages.catalogues,
    runner: {
      ...withConnectionCalls(runner, options.packages.calls),
      action: (...a) => runner.action(...a),
      tryOut: (...a) => runner.tryOut(...a),
      lookUp: (...a) => runner.lookUp(...a),
      switchedOff: (...a) => runner.switchedOff(...a),
      switchOn: (...a) => runner.switchOn(...a),
      // A pass-through package (DomusVox, Home Assistant …) is tested at its MCP server, not by its code.
      checkConnection: async (id, instance) =>
        (await upstreams?.check(id)) ??
        (await fileStorages?.check(id, instance)) ??
        runner.checkConnection(id, instance),
    },
    store: options.packages.store,
    actor: async (request) => {
      const actor = await actorOf(request);
      return actor?.account
        ? { id: actor.account.id, name: actor.account.email }
        : { id: "unknown" };
    },
    // Previews and problems of the package manager in the language the person chose (basis-app#261).
    language: (request) => languageFor(request),
  });
  // Whether a newer image is out on the channel this one runs (next, beta or latest), from the registry; the
  // answer is kept for 6 hours, so the overview does not ask on every visit. Only an image knows its version
  // (and tests ask no registry).
  const latestVersion =
    options.latestVersion ??
    (COMMIT ? registryLatestVersion({ image: IMAGE, version: VERSION }) : undefined);
  // gateway/node_modules first, then the workspace root (in the image /app/gateway and /app).
  const libraryRoots = [resolve(import.meta.dirname, ".."), resolve(import.meta.dirname, "../..")];
  const versions = createVersionsServer({
    build: {
      name: NAME,
      version: VERSION,
      commit: COMMIT,
      image: IMAGE,
      repository: "motom001/custoshome",
    },
    libraries: Object.fromEntries(
      [
        "@basis-app/server",
        "@basis-app/packages",
        "@basis-app/workbench",
        "@basis-app/ui",
        "@modelcontextprotocol/client",
      ].map((name) => [name, installedVersion(name, libraryRoots)]),
    ),
    packages: async () =>
      (await options.packages.manager.installed()).map((p) => ({
        id: p.id,
        name: p.name,
        version: p.version,
      })),
    // Made while the image is built (Dockerfile, basis-components); an own build without it shows no list.
    components: componentsFromFile(
      options.componentsFile ?? resolve(import.meta.dirname, "../../components.csv"),
    ),
    ...(latestVersion ? { latestVersion } : {}),
  });
  const person = async (accountId: string) => (await store.accounts.get(accountId))?.name ?? null;
  const keyName = async (id: string) => (await store.apiKeys.get(id))?.name ?? null;
  // Calls of tools like the network panel of a browser (basis-app #322), read from the log for the asking admin.
  const calls = createCallsServer({
    read: async (request, q) => {
      const account = (await actorOf(request))?.account;
      if (!account) return [];
      const lines = await log.read(account, {
        action: "tool.call",
        limit: q.limit,
        ...(q.before ? { before: q.before } : {}),
      });
      // Steps, raw input and answer the call log kept beside the lines (basis-app #338); the card of the overview
      // only counts, so it does without them.
      return options.requests && !q.plain ? options.requests.join(lines) : lines;
    },
    ...(options.requests && { requests: requestLogPort(options.requests, actorOf) }),
    nameOf: async (kind, id, line) => {
      if (kind === "person") return person(id);
      if (kind === "key") return keyName(id);
      if (kind === "assistant") {
        const grant = await store.oauth.getGrant(id);
        const app = typeof line.details?.app === "string" ? line.details.app : null;
        const who = grant ? await person(grant.accountId) : null;
        return app && who ? `${app} · ${who}` : app;
      }
      return null;
    },
  });
  // What came in the name of the person signed in. The assistant goes by its own name: whose it is, they know.
  const ownCalls = myCalls({
    store,
    rights: options.rights,
    actorOf,
    nameOf: (kind, id) => (kind === "person" ? person(id) : kind === "key" ? keyName(id) : null),
  });
  const keep = options.safekeeping ? safekeepingRoutes(options.safekeeping, actorOf) : null;
  const logServer = createLogServer({
    log: options.technicalLog,
    store: store.settings,
    actor: async (request) => (await actorOf(request))?.account?.email ?? "unknown",
    ...(options.logLevel ? { logLevel: options.logLevel } : {}),
  });
  const logger = options.technicalLog.module("workbench");
  const actorName = async (request: Request) =>
    (await actorOf(request))?.account?.email ?? "unknown";
  const errors = createErrorsServer({
    version: VERSION,
    actor: actorName,
    logger,
    ...(options.errorStore ? { store: options.errorStore } : {}),
  });
  // What people send with "Report an error"; it arrives in the same area.
  const reports = createReportsServer({
    account: async (request) => (await actorOf(request))?.account?.id ?? null,
    actor: actorName,
    logger,
    ...(options.reportStore ? { store: options.reportStore } : {}),
  });
  const health = createSystemHealth({
    store: store.settings,
    folders: options.folders ?? [],
    logger,
  });
  const rules = [
    ...packages.rules,
    ...versions.rules,
    ...calls.rules,
    ...logServer.rules,
    ...errors.rules,
    ...reports.rules,
    ...health.rules,
    ...(keep?.rules ?? []),
    rule("*", "/api/rights*", "rights"),
    rule("*", "/api/accounts*", "users"),
    rule("*", "/api/service-accounts*", "users"),
    rule("*", "/api/account/second-factor/requirement", "sign-in-protection", "users"),
    rule("*", "/api/assistants*", "ai-assistants"),
    rule("*", "/api/discovery*", "packages"),
    rule("*", "/api/maintenance*", "maintenance-mode"),
  ];
  const workbench = createWorkbenchServer({
    areas,
    store: store.settings,
    logger,
    counters: {
      errors: async () => (await errors.counter()) + (await reports.counter()),
      packages: () => packages.installedCounter(),
      connections: () => packages.connectionsCounter(),
      "ai-assistants": () => options.oauth.connectionCount(),
      // User accounts that may sign in; locked ones are hidden in the list until "Show locked".
      users: async () => (await store.accounts.list()).filter((a) => !a.locked).length,
      ...(latestVersion ? { versions: newerVersionCounter(VERSION, latestVersion) } : {}),
      // Only from the last search: the navigation never starts one (the overview does).
      found: async () => ({ todo: options.packages.discovery?.open() ?? 0 }),
    },
    // Connections in trouble and the failed calls of the last day, each leading right there (#211).
    overview: [
      packages.connectionsOverview,
      calls.overview,
      ...(keep?.overview ?? []),
      errors.overview,
      reports.overview,
      health.overview,
    ],
    // Besides the areas and their settings the search finds people, and the manual on the website: its index is fetched
    // when somebody searches, at most once a day.
    search: {
      entries: [
        {
          area: "users",
          entries: async () =>
            (await store.accounts.list()).map(({ id, name, email }) => ({
              id,
              title: name,
              text: email,
            })),
        },
      ],
      manual: manualIndex({ href: MANUAL_URL }),
    },
    app: {
      name: NAME,
      version: VERSION,
      repository: `https://github.com/${REPOSITORY}`,
      manualUrl: MANUAL_URL,
      sponsorUrl: SUPPORT_URL,
      ...(latestVersion ? { latestVersion } : {}),
    },
    rights: {
      async managedAreas(request) {
        const actor = await actorOf(request);
        if (!actor?.account) return false;
        return adminAreas.managedAreas(actor);
      },
      actor: async (request) => (await actorOf(request))?.account?.email ?? "unknown",
      person: async (request) => (await actorOf(request))?.account?.id ?? null,
    },
    rules,
    defaultLevel: START_LEVEL,
    brand: { primary: "#1f4e79", logo: LOGO_SVG },
    languages: { texts: {} },
  });
  const tellTimeZone = async () => options.onTimeZone?.((await workbench.region()).timeZone);
  void tellTimeZone().catch((e: unknown) =>
    logger.warn("The time zone could not be read", { error: String(e) }),
  );

  const accountApi = options.account
    ? accountRoutes({
        ...options.account,
        store,
        sessions,
        oauth: options.oauth,
        adminAreas,
        clock,
        authenticate: actorOf,
      })
    : null;
  // System accounts (#85): one per installed package; an admin may pause one, then its tools refuse every call.
  const serviceAccounts = options.packages.serviceAccounts;
  const serviceAccountsApi = serviceAccounts
    ? serviceAccountRoutes({
        accounts: serviceAccounts,
        authenticate: actorOf,
        log,
      })
    : null;
  const rightsApi = rightsRoutes({
    rights: options.rights,
    oauth: options.oauth,
    store,
    authenticate: actorOf,
    // No role columns: CustosHome sets nothing per role there (#321); people's rights live under Users.
    roles: [],
    ...(options.apiKeys ? { apiKeys: options.apiKeys } : {}),
  });
  // AI assistants (#74): the address to connect and every approved one, to disconnect.
  const assistantsApi = assistantsRoutes({ oauth: options.oauth, store, authenticate: actorOf });

  // What waits for my yes and my notifications (#149): for everyone signed in, each only their own.
  const approvalsApi = approvalRoutes({
    approvals: options.approvals,
    push: options.push,
    authenticate: actorOf,
  });

  // What the finders found and which package fits (ADR 0002), shown at the bottom of the overview.
  const discoveryApi = async (request: Request): Promise<Response | null> => {
    const { discovery } = options.packages;
    const url = new URL(request.url);
    if (!discovery || !url.pathname.startsWith("/api/discovery")) return null;
    if (url.pathname === "/api/discovery" && request.method === "GET")
      return Response.json(await discovery.view(url.searchParams.get("again") === "1"));
    if (url.pathname === "/api/discovery/hidden" && request.method === "POST") {
      const b = (await request.json().catch(() => null)) as {
        key?: unknown;
        hidden?: unknown;
      } | null;
      if (!b || typeof b.key !== "string" || typeof b.hidden !== "boolean")
        return Response.json({ error: "invalid" }, { status: 400 });
      return Response.json(await discovery.hide(b.key, b.hidden));
    }
    return Response.json({ error: "not-found" }, { status: 404 });
  };

  const origin = new URL(options.issuer).origin;
  const api: Handler = async (request, info) => {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/api/")) return null;
    infos.set(request, info);
    // Against requests from other sites: what changes something must come from the page of this server.
    const sent = request.headers.get("origin");
    const changes = !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
    if (changes && sent !== null && sent !== origin && sent !== new URL(request.url).origin)
      return Response.json({ error: "other-origin" }, { status: 403 });
    // For the connection bar of an open page: CustosHome answers again, and in which version. Without a session it
    // answers too, or a page whose session ended would call it unreachable; the version is only for people signed in.
    if (path === "/api/status" && request.method === "GET")
      return Response.json(
        {
          // For the bar of maintenance mode (#174); the version only below.
          ...options.maintenance.maintenance.status(),
          version: undefined,
          ...((await sessionOf(sessions, request, info)) ? { version: VERSION } : {}),
        },
        { headers: { "cache-control": "no-store" } },
      );
    // The person signed in, for the account menu of the AppBar.
    if (path === "/api/me" && request.method === "GET") {
      const actor = await actorOf(request);
      const account = actor?.account;
      return account
        ? Response.json({
            id: account.id,
            name: account.name,
            email: account.email,
            locale: account.locale,
            admin: options.maintenance.maintenance.isAdmin(account),
            manages: await manages(actor),
          })
        : Response.json({ error: "signed-out" }, { status: 401 });
    }
    // My own account (`/api/account`): every person signed in, not only admins of an area. Everyone's accounts
    // (`/api/accounts`) go through the guard below: only who manages the users area.
    // The sign-in protection for everyone (`/api/account/second-factor/requirement`) belongs to its own area.
    const mine =
      (path === "/api/account" || path.startsWith("/api/account/")) &&
      path !== "/api/account/second-factor/requirement";
    const own = accountApi && mine ? await accountApi(request) : undefined;
    if (own) return own;
    const kept = await options.maintenance.api(request, info);
    if (kept) return kept;
    // Stops the assistant a request came from, or lets it go on (#174).
    const [, denied] = /^\/api\/approvals\/([^/]+)\/lock$/u.exec(path) ?? [];
    const [, lock] = /^\/api\/approvals\/locks\/([^/]+)$/u.exec(path) ?? [];
    if ((denied && request.method === "POST") || (lock && request.method === "DELETE")) {
      const actor = await actorOf(request);
      if (!actor?.account || actor.via !== "session")
        return Response.json({ error: "signed-out" }, { status: 401 });
      try {
        await (denied
          ? options.approvals.lockAccess(actor, denied)
          : options.approvals.unlockAccess(actor, lock!));
        return new Response(null, { status: 204 });
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        const status = { forbidden: 403, "not-found": 404 }[error.code as string] ?? 400;
        return Response.json({ code: error.code }, { status });
      }
    }
    // Allows a request and ends the questions for its tool in the table of rights.
    const [, always] = /^\/api\/approvals\/([^/]+)\/always$/u.exec(path) ?? [];
    if (always && request.method === "POST") {
      const actor = await actorOf(request);
      if (!actor?.account || actor.via !== "session")
        return Response.json({ error: "signed-out" }, { status: 401 });
      try {
        await options.approvals.allowAlways(actor, always);
        return new Response(null, { status: 204 });
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        const status =
          { forbidden: 403, "not-fresh": 403, "not-found": 404 }[error.code as string] ?? 400;
        return Response.json({ code: error.code }, { status });
      }
    }
    // What was answered or has run out (#173); who may not ask gets the refusal of the approvals below.
    if (path === "/api/approvals/done" && request.method === "GET") {
      const actor = await actorOf(request);
      if (actor?.account && actor.via === "session" && !actor.signedInBy)
        return Response.json(
          { done: await options.approvals.done(actor) },
          { headers: { "cache-control": "no-store" } },
        );
    }
    // The person drops a file into a request that waits for one (#162).
    const [, waiting] = /^\/api\/approvals\/([^/]+)\/file$/u.exec(path) ?? [];
    if (waiting && request.method === "PUT") {
      const actor = await actorOf(request);
      if (!actor?.account || actor.via !== "session")
        return Response.json({ error: "signed-out" }, { status: 401 });
      try {
        const name = new URL(request.url).searchParams.get("name") ?? "";
        const file = await options.approvals.addFile(actor, waiting, name, request);
        return Response.json({ name: file.name, bytes: file.bytes }, { status: 201 });
      } catch (error) {
        if (error instanceof UploadRefused)
          return Response.json({ code: "file" }, { status: error.status });
        if (!(error instanceof Refused)) throw error;
        const status = { forbidden: 403, "not-found": 404 }[error.code as string] ?? 400;
        return Response.json({ code: error.code }, { status });
      }
    }
    const asked = await approvalsApi(request);
    if (asked) {
      // While a plan waits or runs, the page offers no release for minutes (#156), also none by kind (#158).
      if (path !== "/api/approvals" || request.method !== "GET" || !asked.ok) return asked;
      const actor = await actorOf(request);
      if (!actor?.account) return asked;
      const single = await options.approvals.single(actor);
      const body = (await asked.json()) as Record<string, unknown>;
      return Response.json(
        {
          ...body,
          sameMinutes: single ? 0 : SAME_MINUTES,
          ...(single ? { releaseMinutes: [] } : {}),
          locks: await options.approvals.lockedAccess(actor),
          maintenance: {
            on: options.maintenance.maintenance.active,
            // Only an admin may stop everything.
            may: options.maintenance.maintenance.isAdmin(actor.account),
          },
        },
        { headers: asked.headers },
      );
    }
    // Everyone signed in may report an error and see what became of it; so does the page by itself.
    if (path === "/api/client-errors" || /^\/api\/reports(?:\/|$)/u.test(path)) {
      if (!(await actorOf(request))?.account)
        return Response.json({ error: "signed-out" }, { status: 401 });
      return (await errors.handle(request)) ?? (await reports.handle(request));
    }
    const done = await ownCalls(request);
    if (done) return done;
    const look = path.startsWith("/api/look") ? await workbench.handle(request) : null;
    if (look) return look;
    const refused = await workbench.guard(request);
    if (refused) return refused;
    if (path === "/api/workbench/region" && changes) {
      const saved = await workbench.handle(request);
      if (saved?.ok) await tellTimeZone();
      return saved;
    }
    return (
      (await workbench.handle(request)) ??
      (await packages.handle(request)) ??
      (await versions.handle(request)) ??
      (await calls.handle(request)) ??
      (await logServer.handle(request)) ??
      (await errors.handle(request)) ??
      (await reports.handle(request)) ??
      (await health.handle(request)) ??
      (await keep?.api(request, info)) ??
      (accountApi && !mine ? await accountApi(request) : undefined) ??
      (serviceAccountsApi ? await serviceAccountsApi(request) : undefined) ??
      (await rightsApi(request)) ??
      (await assistantsApi(request)) ??
      (await discoveryApi(request)) ??
      null
    );
  };

  const site = options.site ? siteFiles(options.site) : null;
  const page: Handler = async (request, info) => {
    if (!site || (request.method !== "GET" && request.method !== "HEAD")) return null;
    const path = decodeURIComponent(new URL(request.url).pathname);
    const inside = (base: string) => path === base || path.startsWith(`${base}/`);
    const account = options.account !== undefined && isAccountPage(path);
    const alone = account || inside(APPROVALS_BASE) || inside(MY_CALLS_BASE);
    if (!inside(WORKBENCH_BASE) && !alone) return null;
    // The built files hold no data; every page needs a session.
    const asset = site.asset(path);
    if (asset) return asset;
    const rest = alone ? "" : path.slice(WORKBENCH_BASE.length);
    const session = await sessionOf(sessions, request, info);
    if (!session) return signInRedirect(request);
    // A notification or a link may still lead to the approvals in the Workbench.
    const approval = /^\/approvals(?:\/[^/]+)?$/u.exec(rest)?.[0];
    // Who manages nothing has no Workbench: after the sign-in they land in the work area.
    const elsewhere = approval ?? (alone || (await manages(session.actor)) ? null : APPROVALS_BASE);
    if (elsewhere)
      return new Response(null, {
        status: 303,
        headers: {
          location: elsewhere.split("/").map(encodeURIComponent).join("/"),
          "cache-control": "no-store",
        },
      });
    return site.page();
  };

  const handler: Handler = async (request, info) => {
    try {
      return (
        (await keep?.emergency(request, info)) ??
        (await api(request, info)) ??
        (await page(request, info))
      );
    } catch (error) {
      await errors.capture(error);
      throw error;
    }
  };
  return Object.assign(handler, { rules, areas });
}

/**
 * The routes, rules and overview notices of the areas Backup and Encryption (#142). The parts of basis-app check for
 * an admin themselves; downloading and restoring a backup and the emergency sheet need a fresh sign-in.
 */
function safekeepingRoutes(
  safekeeping: Safekeeping,
  actorOf: (request: Request) => Promise<Actor | null>,
) {
  const { backups, offsite, encryption } = safekeeping;
  const own = createBackupServer({
    state: async () => ({ status: await backups.status(), storage: await backups.storage() }),
    offsite: () => offsite.status(),
    emergencySheetHref: `${WORKBENCH_BASE}/encryption`,
  });
  const backup = backupRoutes({
    backups,
    async authenticate(request) {
      const actor = await actorOf(request);
      const a = actor?.account;
      return a && actor.via === "session" && !a.locked
        ? { id: a.id, email: a.email, role: a.role }
        : null;
    },
    fresh: async (request) => {
      const actor = await actorOf(request);
      return !!actor?.account && actor.fresh === true && !actor.signedInBy;
    },
    offsite: offsiteRoutes({ offsite, authenticate: actorOf }),
  });
  const encryptionApi = encryptionRoutes(encryption, {
    authenticate: actorOf,
    emergency: safekeeping.emergency,
    app: NAME,
  });
  return {
    rules: [
      ...own.rules,
      rule("*", "/api/encryption", "encryption"),
      rule("*", "/api/encryption/*", "encryption"),
    ],
    overview: [
      own.overview,
      {
        area: "encryption",
        async notices() {
          const { sheet, issues } = await encryption.status("en");
          const action = {
            label: { key: "custoshome.encryption.open" },
            href: `${WORKBENCH_BASE}/encryption`,
          };
          const notice = (key: string, values?: Record<string, number>) => ({
            key: `encryption.${key}`,
            level: "warn" as const,
            area: "encryption",
            text: { key: `custoshome.encryption.notice.${key}`, ...(values ? { values } : {}) },
            action,
          });
          const unreadable = issues.filter((i) => i.problem === "unreadable").length;
          return [
            ...(sheet.codeUsedAt === null ? [] : [notice("code-used")]),
            ...(unreadable ? [notice("unreadable", { count: unreadable })] : []),
          ];
        },
      },
    ],
    /** `/api/backup` and `/api/encryption`, behind the guard of the Workbench. */
    async api(request: Request, info: RequestInfo): Promise<Response | undefined> {
      const answer = (await backup.handle(request)) ?? (await encryptionApi(request, info));
      // The first emergency sheet: from now on the nightly backup runs, and the first one is made right away.
      if (answer?.status === 200 && new URL(request.url).pathname === "/api/encryption/sheet") {
        const actor = await actorOf(request);
        if (actor) await safekeeping.sheetDownloaded(actor);
      }
      return answer;
    },
    /** `/emergency`: a new password with the code of the emergency sheet, without a session. */
    async emergency(request: Request, info: RequestInfo): Promise<Response | undefined> {
      return new URL(request.url).pathname === "/emergency"
        ? encryptionApi(request, info)
        : undefined;
    },
  };
}

/** The settings of the call log for the Workbench (basis-app #338): admins only; keeping more needs a fresh sign-in. */
function requestLogPort(
  requests: RequestLog,
  actorOf: (request: Request) => Promise<Actor | null>,
): CallsRequestLog {
  // RequestLog itself refuses anyone but an active admin in the browser; reading is held to the same.
  const admin = async (request: Request): Promise<Actor> => {
    const actor = await actorOf(request);
    const a = actor?.account;
    if (!actor || !a || a.role !== "admin" || a.locked || actor.via !== "session")
      throw new Forbidden();
    return actor;
  };
  return {
    async read(request) {
      if (!(await admin(request).catch(() => null))) return null;
      return { settings: await requests.settings(), usage: await requests.usage() };
    },
    async save(request, patch) {
      return requests.save(await admin(request), patch);
    },
    async empty(request) {
      return requests.empty(await admin(request));
    },
  };
}
