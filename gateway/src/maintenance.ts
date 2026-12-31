import {
  type AuditLog,
  type Handler,
  Maintenance,
  type RequestInfo,
  type Sessions,
  type Store,
  maintenanceRoutes,
  maintenanceSessions,
  sessionOf,
} from "@basis-app/server";
import { NAME, VERSION } from "./version.ts";
import { DOWNLOAD_BASE, UPLOAD_BASE } from "./uploads.ts";

/**
 * Maintenance mode of basis-app for CustosHome (#174): while it is on, no AI assistant and no API key gets through, and
 * only admins may use the web interface. It survives a restart and ends only by hand.
 */
export function createMaintenance(options: {
  store: Store;
  log: AuditLog;
  clock: () => number;
  sessions: Sessions;
}) {
  const { store, log, clock, sessions } = options;
  const all = maintenanceSessions(store);
  const maintenance = new Maintenance({
    settings: store.settings,
    endOtherSessions: (except) => all.endOtherSessions(except),
    clock,
    appName: NAME,
    version: VERSION,
    apiPrefixes: ["/mcp", "/rest", UPLOAD_BASE, DOWNLOAD_BASE],
    log: {
      record: async ({ action, actor, details }) => {
        await log.record({
          actor: actor ?? null,
          via: actor ? "session" : "system",
          viaId: null,
          action,
          target: null,
          result: "ok",
          details: details ?? {},
        });
      },
    },
  });
  const infos = new WeakMap<Request, RequestInfo>();
  const actorOf = async (request: Request) => {
    const info = infos.get(request);
    return info ? ((await sessionOf(sessions, request, info))?.actor ?? null) : null;
  };
  /** Only the person themselves, never an admin signed in as them. */
  const personOf = async (request: Request) => {
    const actor = await actorOf(request);
    return actor?.account && actor.via === "session" && !actor.signedInBy ? actor.account : null;
  };
  const routes = maintenanceRoutes(maintenance, {
    authenticate: personOf,
    sessionId: async (request) => (await actorOf(request))?.viaId ?? null,
    sessions: (current) => all.sessions(current),
  });

  return {
    maintenance,
    /** Called behind the check against requests from other sites; `/api/status` stays with the Workbench. */
    api: async (request: Request, info: RequestInfo): Promise<Response | null> => {
      if (!new URL(request.url).pathname.startsWith("/api/maintenance")) return null;
      infos.set(request, info);
      return (await routes(request)) ?? null;
    },
    /** Before everything else: 503 for what is locked out. */
    gate: (async (request, info) => {
      // Read from the store, so that a restart or a second process never opens it.
      await maintenance.check();
      if (!maintenance.active) return null;
      const actor = (await sessionOf(sessions, request, info))?.actor.account ?? null;
      const refused = maintenance.checkRequest(request, actor);
      if (!refused || !request.headers.get("accept")?.includes("text/html")) return refused ?? null;
      // A person in the browser reads a sentence, not JSON.
      const locale = actor?.locale?.startsWith("de") ? "de" : "en";
      const text = maintenance.message(locale).replace(/[&<>]/gu, (c) => `&#${c.charCodeAt(0)};`);
      return new Response(
        `<!doctype html><html lang="${locale}"><meta charset="utf-8">` +
          `<meta name="viewport" content="width=device-width"><title>${NAME}</title><p>${text}</p></html>`,
        {
          status: 503,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "retry-after": String(maintenance.retryAfter()),
            "cache-control": "no-store",
          },
        },
      );
    }) satisfies Handler,
  };
}
export type CustosMaintenance = ReturnType<typeof createMaintenance>;
