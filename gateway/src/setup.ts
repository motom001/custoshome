import {
  PAGE_CSP,
  type Handler,
  type Safe,
  type SetupCode,
  button,
  html,
  layout,
  notice,
  page as basisPage,
  pageAssets,
} from "@basis-app/server";
import { LOGO_SVG } from "./logo.ts";
import { NAME } from "./version.ts";

/**
 * The setup page of the first start (#37, #50). As long as CustosHome has no account, every address shows this page:
 * it asks for the setup code, the admin's e-mail address and the public address. The code stands in the log and in
 * the file `SETUP_CODE` in the data folder (`SetupCode` of basis-app), so the admin opens the usual address, behind
 * the reverse proxy too, and copies no link. Then CustosHome starts and sends the browser on to the usual page that
 * sets the password.
 *
 * Whoever can read the log or the data folder holds the code; that is the same trust as for the emergency access
 * (`RESCUE` file). The public address is not taken from the Host header of each request, because it goes into the OAuth answers for
 * claude.ai: the admin confirms it once here, and `CUSTOSHOME_PUBLIC_URL` can still override it.
 */
export interface SetupOptions {
  /** The setup code; removed once the setup is done. */
  code: Pick<SetupCode, "check" | "remove">;
  /** Prefilled values, for example from the environment. */
  email?: string;
  publicUrl?: string;
  /** The data folder, named on the page as the place of the code file. */
  dataDir?: string;
  /** Starts CustosHome with these values and returns the link that sets the admin's password. */
  finish(input: { email: string; publicUrl: string; locale: Locale }): Promise<string>;
}

type Locale = "en" | "de";

const TEXT = {
  en: {
    title: "Set up CustosHome",
    intro:
      "CustosHome starts for the first time. Enter the setup code, the admin's e-mail address and the address CustosHome is reached at; the password follows on the next page.",
    code: "Setup code",
    codeHelp:
      "It stands in the log (docker compose logs custoshome) and in the file SETUP_CODE in the data folder{dir}.",
    badCode: "The setup code is not right. Look in the log or in the file SETUP_CODE.",
    noCode: "Please enter the setup code.",
    locked: "Too many wrong setup codes. Please wait ten minutes.",
    email: "E-mail address of the admin",
    url: "Public address",
    urlHelp:
      "The https address of your reverse proxy, for example https://custoshome.example.org. claude.ai needs https.",
    submit: "Set up",
    used: "CustosHome is already set up. Sign in at /signin.",
    badEmail: "Please enter a valid e-mail address.",
    badUrl: "Please enter an address like https://custoshome.example.org (no path).",
    failed: "The setup did not work. The log of CustosHome tells why.",
  },
  de: {
    title: "CustosHome einrichten",
    intro:
      "CustosHome startet zum ersten Mal. Gib den Einrichtungscode, die E-Mail-Adresse des Admins und die Adresse ein, unter der CustosHome erreichbar ist; das Passwort folgt auf der nächsten Seite.",
    code: "Einrichtungscode",
    codeHelp:
      "Er steht im Protokoll (docker compose logs custoshome) und in der Datei SETUP_CODE im Datenordner{dir}.",
    badCode: "Der Einrichtungscode stimmt nicht. Schau ins Protokoll oder in die Datei SETUP_CODE.",
    noCode: "Bitte gib den Einrichtungscode ein.",
    locked: "Zu viele falsche Einrichtungscodes. Bitte warte zehn Minuten.",
    email: "E-Mail-Adresse des Admins",
    url: "Öffentliche Adresse",
    urlHelp:
      "Die https-Adresse deines Reverse Proxys, zum Beispiel https://custoshome.example.org. claude.ai braucht https.",
    submit: "Einrichten",
    used: "CustosHome ist schon eingerichtet. Melde dich unter /signin an.",
    badEmail: "Bitte gib eine gültige E-Mail-Adresse ein.",
    badUrl: "Bitte gib eine Adresse wie https://custoshome.example.org ein (ohne Pfad).",
    failed: "Die Einrichtung hat nicht geklappt. Das Protokoll von CustosHome sagt, warum.",
  },
} as const;

const locale = (req: Request): Locale =>
  /^\s*de\b/iu.test(req.headers.get("accept-language") ?? "") ? "de" : "en";

/** The page in the look of the server's own pages (password, sign-in): `layout` and the `/_basis` styles. */
function page(l: Locale, body: Safe, status = 200): Response {
  return basisPage(
    status,
    layout(
      l,
      TEXT[l].title,
      NAME,
      html`<h1>${TEXT[l].title}</h1>
        ${body}`,
      { logo: true },
    ),
    {
      "Content-Security-Policy": `${PAGE_CSP}; form-action 'self'`,
      "Referrer-Policy": "no-referrer",
    },
  );
}

interface Values {
  code: string;
  email: string;
  url: string;
}

function form(
  l: Locale,
  dataDir: string | undefined,
  v: Values,
  error?: string,
  status = 422,
): Response {
  const t = TEXT[l];
  return page(
    l,
    html`<p class="bas-muted">${t.intro}</p>
      ${error ? notice("bad", error) : ""}
      <form method="post" action="${SETUP_PATH}">
        <label class="bas-field"
          >${t.code}<input
            name="code"
            required
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            autofocus
            value="${v.code}"
          />
          <span class="bas-muted"
            >${t.codeHelp.replace("{dir}", dataDir ? ` (${dataDir})` : "")}</span
          ></label
        >
        <label class="bas-field"
          >${t.email}<input
            name="email"
            type="email"
            required
            autocomplete="email"
            value="${v.email}"
        /></label>
        <label class="bas-field"
          >${t.url}<input name="url" type="url" required value="${v.url}" />
          <span class="bas-muted">${t.urlHelp}</span></label
        >
        <div class="ba-button-row">${button(t.submit, "primary")}</div>
      </form>`,
    error ? status : 200,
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

/** Where the form goes; every other address shows the form. */
export const SETUP_PATH = "/setup";

/** The handler while CustosHome waits for its setup. */
export function setupHandler(o: SetupOptions): Handler {
  let state: "open" | "busy" | "used" = "open";
  // The styles under /_basis: the gateway that serves them otherwise does not run yet.
  const assets = pageAssets({ logo: LOGO_SVG });
  return async (req, info) => {
    const style = await assets(req, info);
    if (style) return style;
    const l = locale(req);
    if (state !== "open") return page(l, notice("warn", TEXT[l].used), 410);
    if (req.method === "GET" || req.method === "HEAD")
      return form(l, o.dataDir, {
        code: "",
        email: o.email ?? "",
        url: o.publicUrl ?? info.origin,
      });
    if (req.method !== "POST" || new URL(req.url).pathname !== SETUP_PATH)
      return new Response("CustosHome waits for its setup.", { status: 503 });

    const data = new URLSearchParams(await req.text());
    const v: Values = {
      code: (data.get("code") ?? "").trim(),
      email: (data.get("email") ?? "").trim(),
      url: data.get("url") ?? "",
    };
    const checked = o.code.check(v.code);
    if (checked === "locked") return form(l, o.dataDir, v, TEXT[l].locked, 429);
    if (checked === "done") return page(l, notice("warn", TEXT[l].used), 410);
    if (checked !== "ok")
      return form(l, o.dataDir, v, checked === "missing" ? TEXT[l].noCode : TEXT[l].badCode, 403);
    if (!validEmail(v.email)) return form(l, o.dataDir, v, TEXT[l].badEmail);
    const origin = publicOrigin(v.url);
    if (!origin) return form(l, o.dataDir, v, TEXT[l].badUrl);
    state = "busy";
    try {
      const link = await o.finish({ email: v.email, publicUrl: origin, locale: l });
      state = "used";
      await o.code.remove();
      return new Response(null, {
        status: 303,
        headers: { location: link, "cache-control": "no-store" },
      });
    } catch (e) {
      state = "open";
      console.error("Setup failed:", e);
      return form(l, o.dataDir, v, TEXT[l].failed, 500);
    }
  };
}
