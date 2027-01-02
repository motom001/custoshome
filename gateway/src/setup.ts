import {
  type Accounts,
  FirstSetup,
  type Handler,
  type PasswordSignIn,
  type Sessions,
  type Store,
  firstSetupRoutes,
  pageAssets,
} from "@basis-app/server";
import { SETUP_API, SETUP_PAGE } from "./areas.ts";
import { LOGO_SVG } from "./logo.ts";
import { inOwnWindow } from "./own-window.ts";
import type { siteFiles } from "./site.ts";

/**
 * The first start: as long as CustosHome has no account, every page leads to the setup assistant (`web/src/Setup.tsx`).
 * It asks for the language, the person's own account and the public address, and signs them in at the end. Whoever
 * opens the fresh CustosHome first sets it up, as in every app of the family; one account closes the assistant for good.
 *
 * The public address is not taken from the Host header of each request, because it goes into the OAuth answers for
 * claude.ai: the person confirms it once here, and `CUSTOSHOME_PUBLIC_URL` overrides it.
 */
export interface SetupOptions {
  store: Store;
  accounts: Accounts;
  passwords: PasswordSignIn;
  sessions: Sessions;
  /** The built page; without it only the routes answer. */
  site?: ReturnType<typeof siteFiles> | undefined;
  /** Already set (`CUSTOSHOME_PUBLIC_URL`): the assistant does not ask for it. */
  publicUrl?: string | undefined;
  /** Keeps the address, before the account is made. */
  save(publicUrl: string): Promise<void>;
  /** Starts CustosHome, once the account is made. */
  start(publicUrl: string): Promise<void>;
}

/** The origin of an http(s) address without path, query or fragment; null otherwise. */
export function publicOrigin(s: string): string | null {
  try {
    const u = new URL(s.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== ""))
      return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** What the assistant sends holds a name, an address and a password; more is none of ours. */
const MAX_BODY = 16_384;

/** The handler while CustosHome waits for its setup. */
export function setupHandler(o: SetupOptions): Handler {
  const setup = new FirstSetup(o);
  const routes = firstSetupRoutes({
    setup,
    sessions: o.sessions,
    page: SETUP_PAGE,
    api: SETUP_API,
  });
  const assets = pageAssets({ logo: LOGO_SVG });
  /** One after the other, so that only the address of whoever becomes admin is kept. */
  let last: Promise<unknown> = Promise.resolve();

  const create: Handler = async (request, info) => {
    const text = await request.text();
    const again = () =>
      new Request(request.url, { method: "POST", headers: request.headers, body: text });
    // Refused by the routes: too long, or somebody was first.
    if (text.length > MAX_BODY || !(await setup.open())) return routes(again(), info);
    let asked: unknown;
    try {
      asked = (JSON.parse(text) as { publicUrl?: unknown } | null)?.publicUrl;
    } catch {
      // no JSON: the routes refuse it
    }
    const publicUrl = o.publicUrl ?? publicOrigin(typeof asked === "string" ? asked : "");
    if (!publicUrl) return Response.json({ error: "address" }, { status: 422 });
    if (!o.publicUrl) await o.save(publicUrl);
    const answer = await routes(again(), info);
    if (answer?.status !== 201) return answer;
    await o.start(publicUrl);
    return answer;
  };

  return inOwnWindow(async (request, info) => {
    const { pathname } = new URL(request.url);
    if (pathname === SETUP_API && request.method === "POST") {
      const done = last.then(() => create(request, info));
      last = done.catch(() => {});
      return done;
    }
    const reading = request.method === "GET" || request.method === "HEAD";
    if (pathname === SETUP_API && reading) {
      const state = (await (await routes(request, info))!.json()) as Record<string, unknown>;
      return Response.json(
        { ...state, askAddress: !o.publicUrl },
        { headers: { "cache-control": "no-store" } },
      );
    }
    const found =
      (await assets(request, info)) ??
      (reading ? o.site?.asset(pathname) : null) ??
      (await routes(request, info));
    if (found) return found;
    if (reading && pathname === SETUP_PAGE && o.site) return o.site.page();
    // Also for who does not ask for a page by name: the health check of the container and monitors call /signin.
    if (reading && !/^\/(?:api|rest|mcp)(?:\/|$)/u.test(pathname) && pathname !== SETUP_PAGE)
      return new Response(null, { status: 303, headers: { Location: SETUP_PAGE } });
    return new Response("CustosHome waits for its setup.", { status: 503 });
  });
}

/** Afterwards: a page of the assistant that is still open learns that somebody was first. */
export const setupClosed: Handler = async (request) => {
  const { pathname } = new URL(request.url);
  if (pathname === SETUP_PAGE)
    return new Response(null, { status: 303, headers: { Location: "/" } });
  if (pathname !== SETUP_API) return null;
  return request.method === "GET" || request.method === "HEAD"
    ? Response.json({ open: false }, { headers: { "cache-control": "no-store" } })
    : Response.json({ error: "done" }, { status: 409 });
};
