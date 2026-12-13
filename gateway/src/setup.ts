import { timingSafeEqual } from "node:crypto";
import type { Handler } from "@basis-app/server";

/**
 * The setup page of the first start (#37). As long as CustosHome has no account, it answers only here: the log shows
 * a one-time link `/setup/<token>`, and the page asks for the admin's e-mail address and the public address. Then
 * CustosHome starts and sends the browser on to the usual page that sets the password.
 *
 * Whoever can read the log holds the link; that is the same trust as for the emergency access (`RESCUE` file). The
 * public address is not taken from the Host header of each request, because it goes into the OAuth answers for
 * claude.ai: the admin confirms it once here, and `CUSTOSHOME_PUBLIC_URL` can still override it.
 */
export interface SetupOptions {
  token: string;
  /** Prefilled values, for example from the environment. */
  email?: string;
  publicUrl?: string;
  /** Starts CustosHome with these values and returns the link that sets the admin's password. */
  finish(input: { email: string; publicUrl: string }): Promise<string>;
}

type Locale = "en" | "de";

const TEXT = {
  en: {
    title: "Set up CustosHome",
    intro:
      "CustosHome starts for the first time. Enter the admin's e-mail address and the address CustosHome is reached at; the password follows on the next page.",
    email: "E-mail address of the admin",
    url: "Public address",
    urlHelp:
      "The https address of your reverse proxy, for example https://custoshome.example.org. claude.ai needs https.",
    submit: "Set up",
    waiting:
      "CustosHome waits for its setup. Open the setup link from the log: docker compose logs custoshome",
    used: "This setup link was already used.",
    badEmail: "Please enter a valid e-mail address.",
    badUrl: "Please enter an address like https://custoshome.example.org (no path).",
    failed: "The setup did not work. The log of CustosHome tells why.",
  },
  de: {
    title: "CustosHome einrichten",
    intro:
      "CustosHome startet zum ersten Mal. Gib die E-Mail-Adresse des Admins und die Adresse ein, unter der CustosHome erreichbar ist; das Passwort folgt auf der nächsten Seite.",
    email: "E-Mail-Adresse des Admins",
    url: "Öffentliche Adresse",
    urlHelp:
      "Die https-Adresse deines Reverse Proxys, zum Beispiel https://custoshome.example.org. claude.ai braucht https.",
    submit: "Einrichten",
    waiting:
      "CustosHome wartet auf die Einrichtung. Öffne den Einrichtungslink aus dem Protokoll: docker compose logs custoshome",
    used: "Dieser Einrichtungslink wurde schon benutzt.",
    badEmail: "Bitte gib eine gültige E-Mail-Adresse ein.",
    badUrl: "Bitte gib eine Adresse wie https://custoshome.example.org ein (ohne Pfad).",
    failed: "Die Einrichtung hat nicht geklappt. Das Protokoll von CustosHome sagt, warum.",
  },
} as const;

const locale = (req: Request): Locale =>
  /^\s*de\b/iu.test(req.headers.get("accept-language") ?? "") ? "de" : "en";

const escape = (s: string) => s.replace(/[&<>"']/gu, (c) => `&#${c.charCodeAt(0)};`);

function page(l: Locale, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${TEXT[l].title}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#1d2433}label{display:block;margin-top:1rem;font-weight:600}input{width:100%;box-sizing:border-box;padding:.5rem;font:inherit}small{color:#5b6475}button{margin-top:1.5rem;padding:.6rem 1.2rem;font:inherit}p.error{color:#a4262c}</style></head><body><h1>${TEXT[l].title}</h1>${body}</body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    },
  });
}

function form(l: Locale, email: string, url: string, error?: string): Response {
  const t = TEXT[l];
  return page(
    l,
    `<p>${t.intro}</p>${error ? `<p class="error">${error}</p>` : ""}<form method="post"><label for="email">${t.email}</label><input id="email" name="email" type="email" required autocomplete="email" value="${escape(email)}"><label for="url">${t.url}</label><input id="url" name="url" type="url" required value="${escape(url)}"><small>${t.urlHelp}</small><br><button type="submit">${t.submit}</button></form>`,
    error ? 422 : 200,
  );
}

/** A valid e-mail address, roughly; the account module checks again. */
export const validEmail = (s: string) => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(s);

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

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The handler while CustosHome waits for its setup. */
export function setupHandler(o: SetupOptions): Handler {
  let state: "open" | "busy" | "used" = "open";
  return async (req, info) => {
    const l = locale(req);
    const path = new URL(req.url).pathname;
    const m = /^\/setup\/([A-Za-z0-9_-]{16,128})$/u.exec(path);
    if (!m || !sameToken(m[1]!, o.token)) {
      if (req.method === "GET" || req.method === "HEAD")
        return page(l, `<p>${TEXT[l].waiting}</p>`);
      return new Response("CustosHome waits for its setup.", { status: 503 });
    }
    if (state !== "open") return page(l, `<p>${TEXT[l].used}</p>`, 410);
    if (req.method === "GET" || req.method === "HEAD")
      return form(l, o.email ?? "", o.publicUrl ?? info.origin);
    if (req.method !== "POST")
      return new Response(null, { status: 405, headers: { allow: "GET, POST" } });

    const data = new URLSearchParams(await req.text());
    const email = (data.get("email") ?? "").trim();
    const url = data.get("url") ?? "";
    if (!validEmail(email)) return form(l, email, url, TEXT[l].badEmail);
    const origin = publicOrigin(url);
    if (!origin) return form(l, email, url, TEXT[l].badUrl);
    state = "busy";
    try {
      const link = await o.finish({ email, publicUrl: origin });
      state = "used";
      return new Response(null, {
        status: 303,
        headers: { location: link, "cache-control": "no-store" },
      });
    } catch (e) {
      state = "open";
      console.error("Setup failed:", e);
      return form(l, email, url, TEXT[l].failed);
    }
  };
}
