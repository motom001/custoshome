import { readFileSync } from "node:fs";
import { join } from "node:path";
import { suggestionsTool } from "./suggestions.ts";
import {
  type Actor,
  Accounts,
  AdminAreas,
  ApiKeys,
  AuditLog,
  type RequestLog,
  McpTools,
  type Handler,
  OAuthServer,
  Oidc,
  Passkeys,
  PasswordLinks,
  PasswordSignIn,
  Rescue,
  Rights,
  SecondFactor,
  type RequestInfo,
  type ServerKey,
  Sessions,
  SignInFlow,
  SignInGuard,
  type Store,
  WebPush,
  apiKeyRoutes,
  chain,
  mcpRoutes,
  oauthRoutes,
  oidcRoutes,
  pageRoutes,
  passkeyRoutes,
  restCallers,
  restRoutes,
  serverKeySecrets,
  sessionOf,
  webAppRoutes,
} from "@basis-app/server";
import { type Blobs, memoryBlobs } from "@basis-app/packages";
import {
  type DataFolders,
  PACKAGE_SECRETS,
  PROVIDER_SECRET,
  openedOrNull,
  type Safekeeping,
  createEncryption,
  createSafekeeping,
} from "./backup.ts";
import { APPROVALS_BASE, WORKBENCH_BASE } from "./areas.ts";
import { createPackages, type LocalServices } from "./packages.ts";
import { LOGO_SVG } from "./logo.ts";
import { toolsWithOrigin, withProgram } from "./origin.ts";
import { inOwnWindow } from "./own-window.ts";
import {
  type ErrorStore,
  type Log,
  type ReportStore,
  auditToLog,
  logRequests,
} from "@basis-app/workbench/server";
import { createGatewayLog } from "./log.ts";
import { createMaintenance } from "./maintenance.ts";
import { toolsForRest, withPlans } from "./rest-plans.ts";
import { PlanApprovals, PlanConfirmations, Plans, planTools } from "./plans.ts";
import { withInstructions } from "./together.ts";
import { setupClosed } from "./setup.ts";
import { TextEdits } from "./text-edits.ts";
import { UploadRequestLog, Uploads, uploadTool } from "./uploads.ts";
import { NAME, VERSION } from "./version.ts";
import { workbenchRoutes } from "./workbench.ts";

/**
 * The gateway (ADR 0001): one MCP endpoint for every system of the home. Everything it needs comes from
 * `@basis-app/server`: accounts, sign-in pages, OAuth for connectors, rights per tool and connection,
 * confirmation of writes and the audit log. This file only puts them together and adds the tools.
 *
 * Tools are named `<system>.<group>.<tool>`; the assistant sees them with `_` instead of `.`.
 * A new AI assistant or API key may do nothing until an admin allows it in the table of rights, and a package added
 * later is closed for all of them. What is set to "ask" waits for a person under "Approvals".
 */

export { NAME, VERSION };

export interface Gateway {
  handler: Handler;
  /** The areas of the Workbench and which route belongs to which: a test checks that none is forgotten. */
  workbench: Pick<ReturnType<typeof workbenchRoutes>, "rules" | "areas">;
  accounts: Accounts;
  password: PasswordSignIn;
  links: PasswordLinks;
  oauth: OAuthServer;
  rights: Rights;
  tools: McpTools;
  log: AuditLog;
  /** Personal API keys for the REST API (ADR 0005 of basis-app), made under "My account". */
  apiKeys: ApiKeys;
  /** Only with `rescueFile`. */
  /** Moves the read rules and levels of before into the one table of rights; returns the systems with rules. */
  moveRights(): Promise<string[]>;
  rescue: Rescue | undefined;
  /** Installs packages and runs their code; call `packages.manager.loadRunner()` once at the start. */
  packages: ReturnType<typeof createPackages>;
  /** What the call log keeps (basis-app #338); call `requests.start()` once to trim it now and then. */
  requests: RequestLog;
  /** Backup, restore and the key (#142); only with `data`. Call `load()` before anything else, then `start()`. */
  safekeeping: Safekeeping | undefined;
}

export function createGateway(options: {
  store: Store;
  /** The key of what is sealed, for a gateway without `data` (tests); with `data` it is `server.key` there. */
  key?: ServerKey;
  /** The data folder on the disk: with it come backup, restore and the emergency sheet (#142). */
  data?: DataFolders;
  /** The public https address, for example the reverse proxy's. */
  issuer: string;
  /** Path of the `RESCUE` file for the emergency access; without it there is none. */
  rescueFile?: string;
  /** Where package archives and modules are kept; default in memory (lost on restart). */
  blobs?: Blobs;
  /** Folder of the built Workbench page; without it only its JSON routes answer. */
  site?: string;
  /** For tests: the newest version of CustosHome on its channel, instead of the image registry. */
  latestVersion?: () => Promise<string | null>;
  /** For tests: the component list of the build; by default /app/components.csv of the image. */
  componentsFile?: string;
  /** Services inside this container that packages reach without an address in their settings (#32). */
  local?: LocalServices;
  /** The log of what CustosHome does (area "Log"); default one in memory that writes nothing to the console. */
  technicalLog?: Log;
  /** `CUSTOSHOME_LOG_LEVEL`, until an admin chooses a level under "Logging". */
  logLevel?: string;
  /** Hears the time zone of the area "Region", at the start and after each change. */
  onTimeZone?: (zone: string) => void;
  /** Errors and what people report (area "Reported errors"); default in memory. */
  errorStore?: ErrorStore;
  reportStore?: ReportStore;
  /** For tests: the fetch of the MCP client towards upstream servers (Home Assistant …). */
  fetch?: typeof fetch;
  clock?: () => number;
}): Gateway {
  const { store, issuer, data } = options;
  const clock = options.clock ?? Date.now;
  const log = new AuditLog(store, clock);
  const technicalLog = options.technicalLog ?? createGatewayLog({ out: () => {} });
  // Sign-ins, changes and tool calls stand there too: who, what and how it ended, without the details.
  log.observe(auditToLog(technicalLog));
  const encryption = data
    ? createEncryption({ store, log, clock, dir: data.dir, issuer })
    : undefined;
  // The key of `encryption` is one Buffer that keeps its identity: a changed or restored key reaches every part.
  const key = encryption?.key ?? options.key;
  if (!key) throw new Error("The gateway needs a key or a data folder.");
  const accounts = new Accounts(store, log, clock);
  const password = new PasswordSignIn(store, log, clock);
  const sessions = new Sessions(store, log, clock);
  const secondFactor = new SecondFactor(store, log, clock, key, NAME);
  const guard = new SignInGuard(store, log, clock);
  const flow = new SignInFlow(store, log, clock, password, secondFactor, sessions, guard);
  // Passkeys belong to the public https address; at any other one "My account" says so.
  const passkeys = new Passkeys({
    store,
    log,
    clock,
    name: NAME,
    publicUrl: () => issuer,
    secondFactor,
    guard,
    sessions,
  }).attach(flow);
  const oauth = new OAuthServer(store, log, { issuer, resourceName: NAME, clock });
  accounts.onAccessEnded((id) => sessions.endAccount(id));
  accounts.onAccessEnded((id) => oauth.endAccount(id));
  // API keys for scripts and other programs. They belong to CustosHome, not to a person: only their own column of the
  // rights counts, one person is responsible, and the people named there answer their questions. Admins manage them in
  // the browser; the log line names the key.
  const apiKeys = new ApiKeys({
    store,
    clock,
    standalone: true,
    log: {
      record: async (e) => {
        const { via, viaId, key, ...details } = e.details ?? {};
        await log.record({
          actor: e.actor ?? null,
          via: via === "api" || via === "connection" ? via : "session",
          viaId: typeof viaId === "string" ? viaId : null,
          action: e.action,
          target: typeof key === "string" ? key : null,
          result: "ok",
          details,
        });
      },
    },
  });
  accounts.onAccessEnded(async (id, by) => {
    await apiKeys.endAccount(id, by);
  });
  // Sign-in through a provider (OpenID Connect): off until an admin sets it up under Sign-in protection.
  const provider = new Oidc({
    settings: store.settings,
    short: store.short,
    secrets: encryption ? openedOrNull(encryption.secrets(PROVIDER_SECRET)) : serverKeySecrets(key),
    accounts,
    findAccount: (email) => store.accounts.findByEmail(email),
    sessions,
    log,
    clock,
    app: NAME,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  const sessionsOf = new WeakMap<Request, ReturnType<typeof sessionOf>>();
  const providerRoutes = oidcRoutes(provider, {
    site: NAME,
    baseUrl: issuer,
    adminAreas: new AdminAreas(store, log, clock),
    authenticate: async (request) => (await sessionsOf.get(request))?.actor ?? null,
    session: async (request) => (await sessionsOf.get(request))?.session ?? null,
    signOut: (ended) => sessions.signOut(ended),
  });
  const providerPages: Handler = async (request, info) => {
    sessionsOf.set(request, sessionOf(sessions, request, info));
    return (await providerRoutes(request, info)) ?? null;
  };
  const rescue = options.rescueFile
    ? new Rescue({
        store,
        log,
        clock,
        accounts,
        passwords: password,
        secondFactor,
        file: options.rescueFile,
        publicUrl: issuer,
      })
    : undefined;
  // No mail yet: the admin passes invitation and password links on by hand.
  const links = new PasswordLinks({
    store,
    log,
    clock,
    passwords: password,
    publicUrl: issuer,
    passwordAllowed: (account) => provider.passwordAllowed(account),
  });

  const rights = new Rights(store, log, clock, {
    connectionDefault: "read",
    // What locks itself, such as updating a container, is closed until a row above or its own allows it, for AI
    // assistants and for API keys.
    lockKeys: true,
    groupsOpenLocked: true,
    // A new AI assistant or API key may do nothing until an admin allows it. These two reach nothing by themselves: a
    // plan is what the person allows, and an address takes files only for tools it may use.
    startRows: { "custoshome.plan": "read", "custoshome.upload": "read" },
    groups: [
      { name: "custoshome", title: { en: "CustosHome", de: "CustosHome" } },
      { name: "custoshome.gateway", title: { en: "Gateway", de: "Gateway" } },
      { name: "custoshome.plan", title: { en: "Plans", de: "Pläne" } },
      { name: "custoshome.upload", title: { en: "Files", de: "Dateien" } },
    ],
  });
  // What the call log keeps besides the line of who called what (basis-app #338): set under Workbench → Calls.
  const requests = new UploadRequestLog(store, log, clock);
  // Files an AI assistant hands over: an address of CustosHome, and the file waits here for the yes (#162).
  const uploads = new Uploads({
    log,
    clock,
    ...(data ? { dir: join(data.dir, "incoming") } : {}),
  });
  accounts.onAccessEnded(async (id) => uploads.endAccount(id));
  // Changes of text files: the person sees the lines, no log does (#192).
  const edits = new TextEdits(clock);
  requests.contentOf = (tool) => edits.reads(tool);
  // CustosHome itself asks the person before an AI assistant changes something (#149): the call waits until they
  // answered in the browser, told by a notification on their devices. The assistant gets no code to confirm with.
  const push = new WebPush({ settings: store.settings, key, subject: issuer, clock });
  // An assistant or a program may hand in all its steps first; the person allows them once (#156).
  const plans = new Plans(store, log, clock);
  const approvals = new PlanApprovals(
    { store, log, clock, push, url: `${new URL(issuer).origin}${APPROVALS_BASE}`, keys: apiKeys },
    plans,
    uploads,
    edits,
  );
  accounts.onAccessEnded((id) => approvals.endAccount(id));
  apiKeys.onEnded(async (callerId, _key, why) => {
    uploads.endAccount(callerId);
    await (why === "paused" ? approvals.pause(callerId) : approvals.endAccount(callerId));
  });
  accounts.onAccessEnded((id) => push.endAccount(id));
  const confirmations = new PlanConfirmations({
    store,
    log,
    clock,
    rights,
    requests,
    approvals,
    plans,
    uploads,
    edits,
  });

  // The net below every package and every passed-through server: no password, token or key of a system in an answer, a
  // preview or the log, also under a name the package does not know.
  const tools = new McpTools(
    rights,
    [
      {
        name: "custoshome.gateway.status",
        title: { en: "Gateway status", de: "Zustand des Gateways" },
        description:
          "Tells which version of CustosHome answers and which systems of the home are connected to it.",
        kind: "read",
        run: async () => {
          const installed = await packages.manager.installed();
          const upstream = new Map(packages.upstreams.list().map((u) => [u.id, u.state]));
          const line = (p: { id: string; name: string; version: string }) => {
            const u = upstream.get(p.id);
            const state = !u
              ? ""
              : u.state === "connected"
                ? ` (connected, ${u.tools} tools)`
                : u.state === "not-set-up"
                  ? " (not set up yet: address and token missing)"
                  : u.state === "disabled"
                    ? " (disabled by the admin)"
                    : " (not reachable, trying again every minute)";
            return `${p.name} ${p.version}${state}`;
          };
          return [
            `${NAME} ${VERSION}`,
            installed.length === 0
              ? "Connected systems: none yet. The admin installs a package per system in the Workbench."
              : `Connected systems: ${installed.map(line).join(", ")}.`,
          ].join("\n");
        },
      },
    ],
    { hideSecrets: true },
  );

  confirmations.tools = tools;
  for (const tool of planTools(plans)) tools.add(tool);
  // Whether the connection a call came through still stands.
  const connected = async (actor: Actor) =>
    (await store.accounts.get(actor.account!.id))?.locked === false &&
    (await store.oauth.getGrant(actor.viaId ?? "")) !== null;
  tools.add(
    uploadTool(uploads, {
      issuer: new URL(issuer).origin,
      approvalsUrl: approvals.url,
      tools: () => tools,
      connected,
    }),
  );

  // Each package brings the tools of one system; they join the list above while the server runs.
  const packages = createPackages({
    store,
    log,
    key,
    ...(encryption ? { secrets: encryption.secrets(PACKAGE_SECRETS) } : {}),
    tools,
    rights,
    uploads,
    edits,
    issuer: new URL(issuer).origin,
    connected,
    blobs: options.blobs ?? memoryBlobs(),
    ...(options.local ? { local: options.local } : {}),
    logger: technicalLog.module("packages"),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  // The page "Found" for the assistant (#107): it recommends packages, the admin installs them.
  tools.add(suggestionsTool(packages.discovery));
  const safekeeping =
    data && encryption
      ? createSafekeeping({
          store,
          log,
          clock,
          data,
          encryption,
          passwords: password,
          secondFactor,
          manager: packages.manager,
          ...(options.fetch ? { fetch: options.fetch } : {}),
        })
      : undefined;
  // Stops every AI assistant and every key at once (#174).
  const maintenance = createMaintenance({ store, log, clock, sessions });
  const workbench = workbenchRoutes({
    maintenance,
    store,
    log,
    clock,
    sessions,
    oauth,
    rights,
    packages,
    issuer,
    requests,
    account: { accounts, passwords: password, secondFactor, links, guard },
    approvals,
    push,
    apiKeys,
    technicalLog,
    ...(options.errorStore ? { errorStore: options.errorStore } : {}),
    ...(options.reportStore ? { reportStore: options.reportStore } : {}),
    ...(data
      ? {
          folders: [
            { id: "data", path: data.dir },
            { id: "backups", path: data.backups },
          ],
        }
      : {}),
    ...(options.logLevel ? { logLevel: options.logLevel } : {}),
    ...(options.onTimeZone ? { onTimeZone: options.onTimeZone } : {}),
    ...(safekeeping ? { safekeeping } : {}),
    ...(options.site ? { site: options.site } : {}),
    ...(options.latestVersion ? { latestVersion: options.latestVersion } : {}),
    ...(options.componentsFile ? { componentsFile: options.componentsFile } : {}),
  });

  // An assistant may say from which chat a change comes and why (#160).
  const mcp = withProgram(
    withInstructions(
      mcpRoutes({
        oauth,
        rights,
        confirmations,
        log,
        tools: toolsWithOrigin(tools),
        server: { name: "custoshome", version: VERSION },
      }),
    ),
  );

  // The tools as a REST API with an OpenAPI description (basis-app ADR 0005), filtered by the caller's rights. What
  // is set to "ask" waits for the person under Approvals, for a key as for an assistant. An API key, an AI
  // assistant's token, or the session of the Workbench.
  const callers = restCallers({ apiKeys, oauth, sessions });
  const rest = withPlans(
    restRoutes({
      tools: toolsForRest(tools),
      rights,
      confirmations,
      log,
      writes: true,
      info: { title: NAME, version: VERSION },
      publicUrl: issuer,
      account: (id) => store.accounts.get(id),
      viewers: async (actor) => ({
        people: (await store.accounts.list())
          .filter((a) => !a.locked)
          .map((a) => ({ id: a.id, name: a.name })),
        assistants: await oauth.connections(actor, { all: true }),
      }),
      authenticate: callers,
    }),
  );
  // Workbench → API keys for the admins; "My account" shows the ones a person is responsible for.
  const keysApi = apiKeyRoutes({
    keys: apiKeys,
    authenticate: async (request) => {
      const info = keyInfos.get(request);
      return info ? ((await sessionOf(sessions, request, info))?.actor ?? null) : null;
    },
  });
  const keyInfos = new WeakMap<Request, RequestInfo>();
  const keys: Handler = async (request, info) => {
    const path = new URL(request.url).pathname;
    if (path !== "/api/keys" && !path.startsWith("/api/keys/")) return null;
    // Against requests from other sites, as for the Workbench's own routes.
    const sent = request.headers.get("origin");
    const own = [new URL(issuer).origin, new URL(request.url).origin];
    if (request.method !== "GET" && sent !== null && !own.includes(sent))
      return Response.json({ error: "other-origin" }, { status: 403 });
    keyInfos.set(request, info);
    return (await keysApi.handle(request)) ?? null;
  };

  // For the Home Screen of a phone (#149): manifest, icons and the worker that shows notifications.
  const icon = (size: number) => readFileSync(new URL(`./icons/app-${size}.png`, import.meta.url));
  const webApp = webAppRoutes({
    name: NAME,
    start: WORKBENCH_BASE,
    icons: { 192: icon(192), 512: icon(512) },
    background: "#1f4e79",
  });

  const home: Handler = async (req, info) => {
    if (new URL(req.url).pathname !== "/") return null;
    const me = await sessionOf(sessions, req, info);
    return new Response(null, {
      status: 303,
      headers: { Location: me ? "/workbench" : "/signin" },
    });
  };

  // Every request stands in the log with who was signed in: changes as info, reading in debug mode.
  const askedBy = new WeakMap<Request, RequestInfo>();
  const routes = chain(
    ...(safekeeping ? [safekeeping.gate] : []),
    maintenance.gate,
    setupClosed,
    uploads.handler,
    webApp,
    oauthRoutes(oauth),
    mcp,
    rest,
    keys,
    passkeyRoutes({ passkeys, flow, sessions, site: NAME, home: "/workbench" }),
    providerPages,
    workbench,
    pageRoutes({
      site: NAME,
      flow,
      sessions,
      oauth,
      links,
      home: "/workbench",
      passkeys: true,
      provider,
      brand: { logo: LOGO_SVG },
      account: { accounts, passwords: password, secondFactor },
      ...(rescue ? { rescue } : {}),
    }),
    home,
  );
  const logged = logRequests(
    technicalLog,
    async (request: Request, info: RequestInfo) => (await routes(request, info)) ?? null,
    {
      account: async (request) => {
        const info = askedBy.get(request);
        return info ? (await sessionOf(sessions, request, info))?.actor.account?.id : null;
      },
      // The page asks for what waits again and again.
      quiet: ["/api/approvals"],
    },
  );
  const answer: Handler = (request, info) => {
    askedBy.set(request, info);
    return logged(request, info);
  };

  return {
    workbench: { rules: workbench.rules, areas: workbench.areas },
    handler: inOwnWindow((safekeeping?.whileSwapping ?? ((handler: Handler) => handler))(answer)),
    accounts,
    password,
    links,
    oauth,
    rights,
    tools,
    log,
    apiKeys,
    /**
     * Read rules and levels of before become the one table of rights, new AI assistants and API keys start with nothing,
     * and keys of a person become keys of CustosHome, each once; nobody may do more than before (basis-app ADR 0006). Run
     * it when the packages are loaded, so that every tool is compared before and after.
     */
    async moveRights() {
      const connections = (await store.oauth.listGrants()).map((g) => g.id);
      const keys = (await store.apiKeys.list()).map((k) => k.id);
      const moved = await rights.moveToTable({ connections, keys });
      const installed = (await packages.manager.installed()).map((p) => p.id);
      await rights.startWithNothing({ connections, keys, installed });
      await approvals.keepLocksOfKeys(() => apiKeys.standAlone(rights));
      return moved;
    },
    rescue,
    packages,
    requests,
    safekeeping,
  };
}
