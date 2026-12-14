import {
  Accounts,
  AuditLog,
  Confirmations,
  McpTools,
  type Handler,
  OAuthServer,
  PasswordLinks,
  PasswordSignIn,
  Rescue,
  Rights,
  SecondFactor,
  type ServerKey,
  Sessions,
  SignInFlow,
  SignInGuard,
  type Store,
  WebAccess,
  chain,
  mcpRoutes,
  oauthRoutes,
  pageRoutes,
  sessionOf,
  webAccessGuard,
} from "@basis-app/server";
import { type Blobs, type Logger, memoryBlobs } from "@basis-app/packages";
import { createPackages, type LocalServices } from "./packages.ts";
import { LOGO_SVG } from "./logo.ts";
import { NAME, VERSION } from "./version.ts";
import { workbenchRoutes } from "./workbench.ts";

/**
 * The gateway (ADR 0001): one MCP endpoint for every system of the home. Everything it needs comes from
 * `@basis-app/server`: accounts, sign-in pages, OAuth for connectors, rights per tool and connection,
 * confirmation of writes and the audit log. This file only puts them together and adds the tools.
 *
 * Tools are named `<system>.<group>.<tool>`; the assistant sees them with `_` instead of `.`.
 * A new connection starts read-only (`connectionDefault: "read"`): writes need the admin to allow them in the
 * rights matrix, and then still a confirmation per call.
 */

export { NAME, VERSION };

export interface Gateway {
  handler: Handler;
  accounts: Accounts;
  password: PasswordSignIn;
  links: PasswordLinks;
  oauth: OAuthServer;
  rights: Rights;
  tools: McpTools;
  log: AuditLog;
  /** Only with `rescueFile`. */
  rescue: Rescue | undefined;
  /** Installs packages and runs their code; call `packages.manager.loadRunner()` once at the start. */
  packages: ReturnType<typeof createPackages>;
}

export function createGateway(options: {
  store: Store;
  key: ServerKey;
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
  logger?: Logger;
  /** For tests: the fetch of the MCP client towards upstream servers (Home Assistant …). */
  fetch?: typeof fetch;
  clock?: () => number;
}): Gateway {
  const { store, key, issuer } = options;
  const clock = options.clock ?? Date.now;
  const log = new AuditLog(store, clock);
  const accounts = new Accounts(store, log, clock);
  const password = new PasswordSignIn(store, log, clock);
  const sessions = new Sessions(store, log, clock);
  const secondFactor = new SecondFactor(store, log, clock, key, NAME);
  const flow = new SignInFlow(
    store,
    log,
    clock,
    password,
    secondFactor,
    sessions,
    new SignInGuard(store, log, clock),
  );
  const oauth = new OAuthServer(store, log, { issuer, resourceName: NAME, clock });
  accounts.onAccessEnded((id) => sessions.endAccount(id));
  accounts.onAccessEnded((id) => oauth.endAccount(id));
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
  const links = new PasswordLinks({ store, log, clock, passwords: password, publicUrl: issuer });

  const rights = new Rights(store, log, clock, {
    connectionDefault: "read",
    // Read rules alone hide tools from AI assistants (basis-app ADR 0003, section 6).
    hideByRules: true,
    groups: [
      { name: "custoshome", title: { en: "CustosHome", de: "CustosHome" } },
      { name: "custoshome.gateway", title: { en: "Gateway", de: "Gateway" } },
    ],
  });
  const confirmations = new Confirmations(store, log, clock, rights);

  const tools = new McpTools(rights, [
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
  ]);

  // Each package brings the tools of one system; they join the list above while the server runs.
  const packages = createPackages({
    store,
    log,
    key,
    tools,
    blobs: options.blobs ?? memoryBlobs(),
    ...(options.local ? { local: options.local } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  // "Web interface from the local network only" (basis-app #301): the admin switches it on the users page; AI
  // assistants keep reaching /mcp and OAuth from outside.
  const webAccess = new WebAccess(store.settings, log);
  const workbench = workbenchRoutes({
    store,
    log,
    clock,
    sessions,
    oauth,
    rights,
    packages,
    issuer,
    account: { accounts, passwords: password, secondFactor, links },
    webAccess,
    ...(options.site ? { site: options.site } : {}),
    ...(options.latestVersion ? { latestVersion: options.latestVersion } : {}),
    ...(options.componentsFile ? { componentsFile: options.componentsFile } : {}),
  });

  const mcp = mcpRoutes({
    oauth,
    rights,
    confirmations,
    log,
    tools,
    server: { name: "custoshome", version: VERSION },
  });

  const home: Handler = async (req, info) => {
    if (new URL(req.url).pathname !== "/") return null;
    const me = await sessionOf(sessions, req, info);
    return new Response(null, {
      status: 303,
      headers: { Location: me ? "/workbench" : "/signin" },
    });
  };

  return {
    handler: chain(
      webAccessGuard(webAccess),
      oauthRoutes(oauth),
      mcp,
      workbench,
      pageRoutes({
        site: NAME,
        flow,
        sessions,
        oauth,
        links,
        home: "/workbench",
        brand: { logo: LOGO_SVG },
        account: { accounts, passwords: password, secondFactor },
        ...(rescue ? { rescue } : {}),
      }),
      home,
    ),
    accounts,
    password,
    links,
    oauth,
    rights,
    tools,
    log,
    rescue,
    packages,
  };
}
