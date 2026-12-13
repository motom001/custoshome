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
  chain,
  mcpRoutes,
  oauthRoutes,
  pageRoutes,
  sessionOf,
} from "@basis-app/server";

/**
 * The gateway (ADR 0001): one MCP endpoint for every system of the home. Everything it needs comes from
 * `@basis-app/server`: accounts, sign-in pages, OAuth for connectors, rights per tool and connection,
 * confirmation of writes and the audit log. This file only puts them together and adds the tools.
 *
 * Tools are named `<system>.<group>.<tool>`; the assistant sees them with `_` instead of `.`.
 * A new connection starts read-only (`connectionDefault: "read"`): writes need the admin to allow them in the
 * rights matrix, and then still a confirmation per call.
 */

export const NAME = "CustosHome";
export const VERSION = "0.0.0";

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
}

export function createGateway(options: {
  store: Store;
  key: ServerKey;
  /** The public https address, for example the reverse proxy's. */
  issuer: string;
  /** Path of the `RESCUE` file for the emergency access; without it there is none. */
  rescueFile?: string;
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
      run: async () =>
        [
          `${NAME} ${VERSION}`,
          // Packages for Docker, the network, the NAS, Home Assistant and Homey follow (custoshome #5 to #10).
          "Connected systems: none yet.",
        ].join("\n"),
    },
  ]);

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
    return new Response(null, { status: 303, headers: { Location: me ? "/account" : "/signin" } });
  };

  return {
    handler: chain(
      oauthRoutes(oauth),
      mcp,
      pageRoutes({
        site: NAME,
        flow,
        sessions,
        oauth,
        links,
        home: "/account",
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
  };
}
