/**
 * The look check (#50): starts CustosHome as on the first start and walks setup page, password page, sign-in,
 * Workbench and "My account" (#58) in a real browser, light and dark. Fails when a page lacks its styles:
 *
 *   - a style sheet does not load,
 *   - the text does not use the font of the basis-app tokens (`--ba-font`), so the browser's serif fallback shows,
 *   - heading, text or an input is hard to read on its background (contrast below 4.5:1),
 *   - the Workbench or "My account" has no AppBar of basis-app,
 *   - the page "AI assistants" (#74) shows no address to copy,
 *   - the users area (#85) shows no person or no page for the one chosen,
 *   - an admin cannot make an API key, or does not see its secret once,
 *   - the area Tools (basis-app ADR 0005) cannot call the gateway status over the REST API,
 *   - a package just installed is missing under "New connection" until the page is reloaded (#132),
 *   - the emergency sheet (#142) does not download, or the first backup does not follow it by itself,
 *   - a restore in the Workbench does not bring the data back after CustosHome started again,
 *   - signing in again leaves the table of rights, loses the change that asked for it, or happens outside a window,
 *   - an open page does not show a new approval in the app bar, the menu and the tab title (#154),
 *   - the page "Approvals" (#149) or "My calls" is missing in the work area, or the old address of the first does not lead there,
 *   - on a phone, a waiting plan does not fit the screen (#172), something on it sticks out or overlaps, or "all of this kind" does not reach the server (#158),
 *   - "always allow without asking" is missing on a request, or does not reach the server,
 *   - a release (#164) does not list what ran through it,
 *   - on "Approvals" (#194) a filter hides what waits or lists the wrong ones, or the list jumps when one is chosen,
 *   - a request that waits for a file (#162) can be allowed without it,
 *   - a request whose changed lines (#192) are lost can be allowed,
 *   - an open page does not say that CustosHome is away, or that a newer version runs after it is back,
 *   - the call log is missing under "Settings", or its old address in "Calls" does not lead there,
 *   - "My account" is no window over the page the person was on, or does not stand in the three columns (groups, items, the chosen item),
 *   - Enter in a field does not send its form (setup, password, sign-in).
 *
 * Run: npm run build, then npm run look --workspace gateway. Screenshots go to gateway/e2e/out/ (not committed).
 * CUSTOSHOME_LOOK_CHROMIUM uses another Chromium binary.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { writeZip } from "@basis-app/packages";
import { DATABASE_FILE } from "../src/backup.ts";
import { chromium, type Browser, type Page, type Route } from "playwright";

const PORT = 39_000 + Math.floor(Math.random() * 1000);
const BASE = `http://localhost:${PORT}`;
const EMAIL = "admin@example.org";
const PASSWORD = "Lange-Passphrase-nur-zum-Testen-2026";
const OUT = new URL("./out/", import.meta.url).pathname;
const SCHEMES = ["light", "dark"] as const;
/** The filters of "Approvals", in their order. */
const FILTERS = ["all", "open", "runs", "allowed", "denied", "failed", "expired"];

const problems: string[] = [];
const data = mkdtempSync(join(tmpdir(), "custoshome-look-"));
mkdirSync(OUT, { recursive: true });

let log = "";
function start(version?: string) {
  const child = spawn(process.execPath, ["src/main.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      CUSTOSHOME_DATA_DIR: data,
      CUSTOSHOME_PORT: String(PORT),
      ...(version ? { CUSTOSHOME_VERSION: version } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (b: Buffer) => (log += b.toString()));
  child.stderr.on("data", (b: Buffer) => (log += b.toString()));
  return child;
}
let server = start();

/** The assistant of the first start answers. */
async function readyForSetup(): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (log.includes("starts for the first time")) return;
    if (server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`CustosHome does not wait for its setup:\n${log}`);
}

/** What the browser computes for the page: font, token, contrast of the text that matters. */
async function measure(page: Page) {
  return page.evaluate(() => {
    const rgba = (c: string) => {
      const m = /rgba?\(([^)]+)\)/u.exec(c);
      const [r = 0, g = 0, b = 0, a = 1] = (m?.[1] ?? "0,0,0,0")
        .split(/[\s,/]+/u)
        .filter(Boolean)
        .map(Number);
      return { r, g, b, a: m ? a : 0 };
    };
    const background = (el: Element | null): ReturnType<typeof rgba> => {
      for (let e = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c.a > 0.5) return c;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const contrast = (el: Element) => {
      const a = lum(rgba(getComputedStyle(el).color));
      const b = lum(background(el));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };
    const targets = [
      ...document.querySelectorAll("h1, h2, p, label, input:not([type=hidden]), button"),
    ].filter((el) => (el as HTMLElement).offsetParent !== null);
    return {
      font: getComputedStyle(document.body).fontFamily,
      token: getComputedStyle(document.documentElement).getPropertyValue("--ba-font").trim(),
      sheets: document.styleSheets.length,
      appBar: document.querySelector(".ba-appbar") !== null,
      low: targets
        .map((el) => ({
          what: `${el.tagName.toLowerCase()} "${(el.textContent || (el as HTMLInputElement).name || "").trim().slice(0, 30)}"`,
          ratio: contrast(el),
        }))
        .filter((t) => t.ratio < 4.5)
        .map((t) => `${t.what} ${t.ratio.toFixed(1)}:1`),
    };
  });
}

async function check(page: Page, name: string, options: { appBar?: boolean } = {}) {
  await page.waitForLoadState("networkidle");
  // A button fades to its new colours; in between its text can have the colour of its background.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished),
    ).then(() => undefined),
  );
  const m = await measure(page);
  const where = `${name} (${await page.evaluate(() => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"))})`;
  if (m.sheets === 0) problems.push(`${where}: no style sheet`);
  if (!m.token) problems.push(`${where}: --ba-font is not defined, tokens.css is missing`);
  else if (m.font.replace(/\s/gu, "") !== m.token.replace(/\s/gu, ""))
    problems.push(`${where}: font is ${m.font}, not --ba-font`);
  if (/times|^serif$/iu.test(m.font)) problems.push(`${where}: serif fallback font ${m.font}`);
  for (const low of m.low) problems.push(`${where}: hard to read: ${low}`);
  if (options.appBar && !m.appBar) problems.push(`${where}: no AppBar`);
  await page.screenshot({
    path: join(OUT, `${name}-${where.includes("dark") ? "dark" : "light"}.png`),
  });
}

function watch(page: Page) {
  page.on("response", (r) => {
    const type = r.request().resourceType();
    if ((type === "stylesheet" || type === "font") && r.status() >= 400)
      problems.push(`${r.url()}: ${type} answers ${r.status()}`);
  });
  page.on("requestfailed", (r) => {
    const type = r.resourceType();
    if (type === "stylesheet" || type === "font") problems.push(`${r.url()}: ${type} failed`);
  });
}

/** A step that needs a fresh sign-in and a sign-in that has run out both ask over the page, and the change goes through. */
async function signInAgain(page: Page) {
  await page.goto(`${BASE}/workbench/rights`);
  await page.locator(".ba-rights__tools button").first().click();
  const tool = page.locator(".ba-rights__row--tool .ba-rights__press").first();
  const press = async (allowed: boolean) => {
    await tool.click();
    if (allowed) await page.click("dialog[open] button[data-button=primary]");
  };
  const shows = async (state: "on" | "off", when: string) => {
    await tool
      .locator(`.ba-rights__mark--${state}`)
      .waitFor({ timeout: 10_000 })
      .catch(() => problems.push(`sign in again: the change is lost ${when}`));
    if (!(await page.evaluate(() => "stays" in window)))
      problems.push(`sign in again: the page was left ${when}`);
  };
  await page.evaluate(() => Object.assign(window, { stays: true }));
  // The new API key may do nothing yet.
  await press(true);
  await shows("on", "before anything was asked");
  await press(false);
  await shows("off", "before anything was asked");

  const database = new DatabaseSync(join(data, DATABASE_FILE));
  database.exec("UPDATE sessions SET fresh_until = 1");
  database.close();
  await press(true);
  await page.waitForSelector(".ba-identity input[type=password]", { timeout: 10_000 });
  await check(page, "confirm-identity", { appBar: true });
  await page.fill(".ba-identity input[type=password]", PASSWORD);
  await page.press(".ba-identity input[type=password]", "Enter");
  await shows("on", "after confirming");

  await page.context().clearCookies();
  await press(false);
  await page.waitForSelector(".ba-identity", { timeout: 10_000 });
  await check(page, "signed-out", { appBar: true });
  const [small] = await Promise.all([
    page.waitForEvent("popup", { timeout: 10_000 }),
    page.click(".ba-identity button[data-button=primary]"),
  ]);
  await small.fill("input[name=email]", EMAIL);
  await small.fill("input[name=password]", PASSWORD);
  await small.press("input[name=password]", "Enter");
  await shows("off", "after signing in");
}

/** An open page shows a new approval by itself, in the menu and in the title of the tab (#154). */
async function approvalsFollow(page: Page) {
  let waiting = 0;
  await page.route("**/api/approvals", (route) =>
    route.fulfill({
      json: {
        waiting: Array.from({ length: waiting }, (_, i) => ({ id: String(i) })),
        releases: [],
        releaseMinutes: [15, 60],
      },
    }),
  );
  await page.goto(`${BASE}/workbench`);
  const area = page.locator('.ba-appbar__areas a[href="/approvals"]');
  await area.waitFor({ timeout: 15_000 });
  const quiet = await page.title();
  if (quiet.startsWith("(")) problems.push(`approvals: nothing waits, but the title is "${quiet}"`);
  waiting = 2;
  await page
    .waitForFunction(() => document.title.startsWith("(2) "), undefined, { timeout: 10_000 })
    .catch(() => problems.push("approvals: the title of an open page does not show what waits"));
  if (!/\(2\)/u.test((await area.textContent()) ?? ""))
    problems.push("approvals: the app bar of the Workbench does not show what waits");
  // The list itself wants more of each request than this count.
  waiting = 0;
  await page.goto(`${BASE}/my-calls`);
  const item = page.locator('.ba-sidenav a[href="/approvals"]');
  await item.waitFor({ timeout: 15_000 });
  waiting = 2;
  await page
    .waitForFunction(() => document.title.startsWith("(2) "), undefined, { timeout: 10_000 })
    .catch(() => problems.push("approvals: the title of My calls does not show what waits"));
  if (!/2/u.test((await item.textContent()) ?? ""))
    problems.push("approvals: the menu of My area does not show what waits");
  await page.unroute("**/api/approvals");
}

/** Approvals on a phone (#158): short cards, nothing sticks out, and a release by kind reaches the server. */
async function approvalsOnPhone(from: Page) {
  const dark = await from.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const context = await from
    .context()
    .browser()!
    .newContext({
      storageState: await from.context().storageState(),
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
      locale: dark ? "de-DE" : "en-GB",
      colorScheme: dark ? "dark" : "light",
    });
  // This browser has notifications on; headless Chromium itself has none.
  await context.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    navigator.serviceWorker.getRegistration = async () =>
      ({
        pushManager: { getSubscription: async () => ({ endpoint: "https://push.example.org/1" }) },
      }) as unknown as ServiceWorkerRegistration;
  });
  const page = await context.newPage();
  const now = Date.now();
  const entries = { en: "Set up many entries at once", de: "Viele Einträge auf einmal einrichten" };
  const system = { en: "Home Assistant", de: "Home Assistant" };
  const deletes = (id: string, room: string) => ({
    id,
    app: "Claude",
    tool: "home_assistant.setup.change",
    title: entries,
    scope: "home_assistant",
    scopeTitle: system,
    preview: dark ? `Löscht den Bereich „${room}“.` : `Deletes the area “${room}”.`,
    input: JSON.stringify({ action: "delete", what: "area", items: [{ id: room }] }, null, 2),
    deletes: true,
    askedAt: now,
    until: now + 9 * 60_000,
    sameKind: { id: "k", choices: ["delete", "area"] },
    table: [{ system, rows: [{ title: entries, choices: ["area"], rights: ["D"] }] }],
    hint: {
      why: "denied",
      allowed: 4,
      denied: 1,
      latest: [
        {
          id: "h1",
          tool: "home_assistant.setup.change",
          title: entries,
          preview: dark ? "Löscht den Bereich „Flur“." : "Deletes the area “Hall”.",
          outcome: "denied",
          at: now - 80 * 60_000,
        },
      ],
    },
    origin: {
      chat: dark ? "Wohnung umräumen" : "Rearrange the flat",
      why: dark
        ? "Du möchtest leere Bereiche in Home Assistant loswerden."
        : "You want to get rid of empty areas in Home Assistant.",
      program: "Claude-User",
    },
  });
  const planFrame = (
    dark
      ? [
          "Dein Ja erlaubt diese Aktionen, egal wie oft, in welcher Reihenfolge und für welche Einträge:",
          "• Viele Einträge auf einmal einrichten (area): löschen, ändern",
          "• Integrationen einrichten: anlegen, ändern",
          "Lesen in Home Assistant gehört dazu.",
        ]
      : [
          "Your yes allows these actions, however often, in any order and for any entry:",
          "• Set up many entries at once (area): delete, change",
          "• Set up integrations: create, change",
          "Reading in Home Assistant is part of it.",
        ]
  ).join("\n");
  const step = (right: string, title: { en: string; de: string }, en: string, de: string) => ({
    title,
    system,
    rights: [right],
    text: dark ? de : en,
  });
  const planSteps = [
    step(
      "R",
      { en: "List devices", de: "Geräte auflisten" },
      "with any input",
      "mit beliebiger Eingabe",
    ),
    step("C", entries, "Creates the area “Bath upstairs”.", "Legt den Bereich „Bad oben“ an."),
    step("U", entries, "Moves the ceiling lamp there.", "Verschiebt die Deckenlampe dorthin."),
    step("U", entries, "Moves the radiator there.", "Verschiebt den Heizkörper dorthin."),
    step("D", entries, "Deletes the area “Old bath”.", "Löscht den Bereich „Bad alt“."),
    step("U", entries, "Moves the reading lamp.", "Verschiebt die Leselampe."),
    {
      ...step(
        "X",
        { en: "Switch a device", de: "Gerät schalten" },
        "Turns the reading lamp on.",
        "Schaltet die Leselampe ein.",
      ),
      system: { en: "Homey", de: "Homey" },
    },
  ];
  const docker = { en: "Docker", de: "Docker" };
  const updateSteps = (
    [
      ["C", "Pull an image", "Image laden", "container: pantry · tag: 2.1"],
      [
        "U",
        "Move a container to another image",
        "Container auf anderes Image umstellen",
        "container: pantry · tag: 2.1",
      ],
      [
        "U",
        "Bring back the old container",
        "Alten Container zurückholen",
        "container: pantry",
        "only if the new version does not run",
        "nur wenn die neue Version nicht läuft",
      ],
      [
        "D",
        "Remove the kept old container",
        "Aufgehobenen alten Container entfernen",
        "container: pantry",
        "only if the new version runs",
        "nur wenn die neue Version läuft",
      ],
    ] as const
  ).map(([right, en, de, text, whenEn, whenDe]) => ({
    title: { en, de },
    system: docker,
    rights: [right],
    text,
    ...(whenEn ? { when: dark ? whenDe : whenEn } : {}),
  }));
  /** A program with an API key hands in the plan of an update (#224): exactly these calls. */
  const updatePlan = {
    ...deletes("update", ""),
    app: "API key DomusVigil",
    tool: "custoshome.plan.propose",
    title: { en: "Plan with 4 steps", de: "Plan mit 4 Schritten" },
    scope: "custoshome",
    sameKind: undefined,
    origin: undefined,
    hint: undefined,
    exact: true,
    purpose: dark ? "Vorratsliste auf 2.1 aktualisieren" : "Update Pantry list to 2.1",
    table: [
      {
        system: docker,
        rows: updateSteps.map((s) => ({
          title: s.title,
          choices: s.text.split(" · "),
          rights: s.rights,
        })),
      },
    ],
    reading: [docker],
    steps: updateSteps,
  };
  const kindRuns = {
    count: 3,
    failed: 1,
    latest: (dark
      ? ["Wintergarten", "Waschküche", "Hobbyraum"]
      : ["Conservatory", "Laundry", "Hobby room"]
    ).map((room, i) => ({
      id: `run${String(i)}`,
      at: now - i * 60_000,
      title: entries,
      choices: ["create", "area"],
      input: `items: [{"name":"${room}"}]`,
      target: room,
      answer:
        i === 1
          ? dark
            ? "Diesen Bereich gibt es schon."
            : "This area exists already."
          : dark
            ? `Bereich „${room}“ angelegt.`
            : `Created the area “${room}”.`,
      failed: i === 1,
    })),
  };
  let locks: { id: string; app: string; since: number }[] = [];
  const card = (id: string) => page.locator(`[id="${id}"].ch-ap__card`);
  /** Turns the pages to a request; where the list stands beside it, picks it there. */
  const turnTo = async (id: string) => {
    const line = page.locator(`.ch-ap-list a[href$="/approvals/${id}"]`);
    if (await line.isVisible()) {
      await line.click();
      await card(id).waitFor({ timeout: 5000 });
      return;
    }
    const [before, next] = [0, 1].map((i) => page.locator(".ch-ap__arrow").nth(i));
    while (await before!.isEnabled()) await before!.click();
    while (!(await card(id).count()) && (await next!.isEnabled())) await next!.click();
    await card(id).waitFor({ timeout: 5000 });
  };
  await page.route("**/api/approvals", (route) =>
    route.fulfill({
      json: {
        waiting: [
          {
            ...deletes("plan", ""),
            tool: "custoshome.plan.propose",
            title: { en: "Plan with 7 steps", de: "Plan mit 7 Schritten" },
            scope: "custoshome",
            overview: planFrame,
            preview: planFrame,
            sameKind: undefined,
            purpose: dark ? "Bad und Schlafzimmer neu ordnen" : "Rearrange bathroom and bedroom",
            table: [
              {
                system,
                rows: [
                  { title: entries, choices: ["area"], rights: ["C", "D"] },
                  { title: entries, choices: ["device"], rights: ["U"] },
                ],
              },
              {
                system: { en: "Homey", de: "Homey" },
                rows: [
                  {
                    title: { en: "Switch a device", de: "Gerät schalten" },
                    choices: [],
                    rights: ["X"],
                  },
                ],
              },
            ],
            reading: [system, { en: "Homey", de: "Homey" }],
            steps: planSteps,
          },
          updatePlan,
          deletes("a", dark ? "Gästezimmer" : "Guest room"),
          {
            ...deletes("departs", ""),
            preview: dark ? "Löscht das Etikett „Bad“." : "Deletes the label “Bath”.",
            sameKind: undefined,
            departs: true,
            reading: [system],
            table: [
              {
                system,
                rows: [
                  { title: entries, choices: ["label"], rights: ["D"] },
                  { title: entries, choices: ["area"], rights: ["C", "D"], allowed: true },
                  { title: entries, choices: ["device"], rights: ["U"], allowed: true },
                ],
              },
            ],
          },
          {
            ...deletes("b", ""),
            tool: "docker.containers.restart",
            title: { en: "Restart a container", de: "Container neu starten" },
            scope: "docker",
            scopeTitle: { en: "Docker", de: "Docker" },
            preview: Array.from(
              { length: 14 },
              (_, i) => `demo-container-${String(i)}: restart`,
            ).join("\n"),
            deletes: false,
            sameKind: { id: "r", choices: [] },
            table: [
              {
                system: { en: "Docker", de: "Docker" },
                rows: [
                  {
                    title: { en: "Restart a container", de: "Container neu starten" },
                    choices: [],
                    rights: ["X"],
                  },
                ],
              },
            ],
            hint: { why: "no-chat", allowed: 0, denied: 0, latest: [] },
            // Only the program: this assistant said nothing about itself. As long as it may get.
            origin: { program: "demo-client/1.0-".padEnd(120, "x") },
          },
          deletes("c", dark ? "Abstellraum" : "Storage room"),
          ...[undefined, { name: "pantry.zip", bytes: 1_250_000 }].map((given, i) => ({
            ...deletes(`file${String(i)}`, ""),
            tool: "domuspagina.sites.upload_link",
            title: { en: "DomusPagina: Hand over a file", de: "DomusPagina: Datei übergeben" },
            scope: "domuspagina",
            scopeTitle: { en: "DomusPagina", de: "DomusPagina" },
            preview: dark
              ? "Gibt eine Datei an DomusPagina weiter, die du selbst dazulegst.\nsite: pantry\nnote: Neue Übersicht"
              : "Passes a file on to DomusPagina that you add yourself.\nsite: pantry\nnote: New overview",
            input: JSON.stringify({ site: "pantry", note: "Demo" }, null, 2),
            deletes: false,
            sameKind: undefined,
            table: [
              {
                system: { en: "DomusPagina", de: "DomusPagina" },
                rows: [
                  {
                    title: { en: "Hand over a file", de: "Datei übergeben" },
                    choices: [],
                    rights: ["U"],
                  },
                ],
              },
            ],
            always: true,
            file: { maxBytes: 50 * 1024 * 1024, endings: ["zip"], ...(given ? { given } : {}) },
            hint: { why: i ? "known" : "first", allowed: i ? 4 : 0, denied: 0, latest: [] },
            origin: {
              chat: (dark ? ["Vorratsliste", "Garten"] : ["Pantry list", "Garden"])[i],
              program: "Claude-User",
            },
          })),
          ...["lines", "lost"].map((id) => ({
            ...deletes(id, ""),
            app: "API key DomusVigil",
            tool: "sftp.@nas.files.edit",
            title: { en: "SFTP: Change a text file", de: "SFTP: Textdatei ändern" },
            scope: "sftp.@nas",
            scopeTitle: { en: "SFTP: Compose files", de: "SFTP: Compose-Dateien" },
            preview: dark
              ? 'Ändert eine Stelle in "photos/compose.yaml" (SFTP, Compose-Dateien).\nAchtung: Eine Compose-Datei bestimmt, was auf dem Server läuft und worauf es zugreift.'
              : 'Changes one place in "photos/compose.yaml" (SFTP, Compose files).\nCareful: a compose file decides what runs on the server and what it can reach.',
            input: JSON.stringify({ path: "photos/compose.yaml", edits: "1 (0f3a)" }, null, 2),
            deletes: false,
            sameKind: undefined,
            table: [
              {
                system: { en: "SFTP: Compose files", de: "SFTP: Compose-Dateien" },
                rows: [
                  {
                    title: { en: "Change a text file", de: "Textdatei ändern" },
                    choices: [],
                    rights: ["U"],
                  },
                ],
              },
            ],
            always: true,
            changes:
              id === "lost"
                ? null
                : [
                    { kind: "same", line: 2, text: "  photos:" },
                    { kind: "same", line: 3, text: "    container_name: demo-photos" },
                    { kind: "removed", line: 4, text: "    image: ghcr.io/demo/photos:1.4.0" },
                    { kind: "added", line: 4, text: "    image: ghcr.io/demo/photos:1.5.0" },
                    { kind: "same", line: 5, text: "    restart: unless-stopped" },
                  ],
            hint: { why: "no-chat", allowed: 0, denied: 0, latest: [] },
            origin: undefined,
          })),
          ...[0, 3].map((times) => ({
            ...deletes(`always${String(times)}`, ""),
            app: "API key DynDNS",
            tool: "netcup.dns.change",
            title: { en: "netcup: Change a DNS record", de: "netcup: DNS-Eintrag ändern" },
            scope: "netcup",
            scopeTitle: { en: "netcup", de: "netcup" },
            preview: dark
              ? "Setzt A home.example.org auf 192.0.2.7."
              : "Sets A home.example.org to 192.0.2.7.",
            input: JSON.stringify({ name: "home.example.org", value: "192.0.2.7" }, null, 2),
            deletes: false,
            sameKind: { id: `n${String(times)}`, choices: ["A"] },
            lasting: { times },
            table: [
              {
                system: { en: "netcup", de: "netcup" },
                rows: [
                  {
                    title: { en: "Change a DNS record", de: "DNS-Eintrag ändern" },
                    choices: ["A"],
                    rights: ["U"],
                  },
                ],
              },
            ],
            hint: { why: "no-chat", allowed: times, denied: 0, latest: [] },
            origin: undefined,
          })),
        ],
        releases: [
          {
            id: "plan_1",
            app: "Claude",
            scope: "custoshome.plan",
            scopeTitle: {
              en: "Set up many entries at once (area), Set up integrations",
              de: "Viele Einträge auf einmal einrichten (area), Integrationen einrichten",
            },
            chat: dark ? "Wohnung umräumen" : "Rearrange the flat",
            since: now,
            until: now + 14 * 60_000,
          },
          {
            id: "kind_1",
            app: "Claude",
            scope: "home_assistant",
            scopeTitle: system,
            since: now,
            until: now + 12 * 60_000,
            sameKind: { title: entries, choices: ["create", "area"] },
            runs: kindRuns,
          },
          {
            id: "r2",
            app: "Claude",
            scope: "docker",
            scopeTitle: { en: "Docker", de: "Docker" },
            since: now,
            until: now + 50 * 60_000,
            runs: { count: 0, failed: 0, latest: [] },
          },
        ],
        releaseMinutes: [15, 60],
        sameMinutes: 15,
        locks,
        maintenance: { on: false, may: true },
      },
    }),
  );
  const device = (id: string, userAgent: string) => ({ id, userAgent, createdAt: now });
  await page.route("**/api/push", (route) =>
    route.fulfill({
      json: {
        publicKey: "",
        devices: [
          // The SHA-256 of the address above: this device.
          device("Vy7T27PJN_Q0To7s3-1qEiyH0c-NA-byEYEpZq8_9Tk", ""),
          device(
            "other",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36",
          ),
        ],
      },
    }),
  );
  const asked: string[] = [];
  await page.route("**/api/approvals/*", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 204 });
  });
  const iPhone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1";
  const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36";
  const flat = dark ? "Wohnung umräumen" : "Rearrange the flat";
  const past = (id: string, minutesAgo: number, more: Record<string, unknown>) => {
    const {
      input: _input,
      askedAt: _askedAt,
      sameKind: _kind,
      origin: _origin,
      hint: _hint,
      ...base
    } = deletes(id, "");
    return { ...base, chat: flat, outcome: "allowed", at: now - minutesAgo * 60_000, ...more };
  };
  const ran = (i: number, right: string, room: string, more = {}) => ({
    id: `ran${String(i)}`,
    at: now - (30 + i) * 60_000,
    title: entries,
    choices: [right === "U" ? "device" : "area"],
    rights: [right],
    input: `items: [{"name":"${room}"}]`,
    target: room,
    answer: "",
    failed: false,
    ...more,
  });
  await page.route("**/api/approvals/done", (route) =>
    route.fulfill({
      json: {
        done: [
          past("d1", 29, {
            tool: "custoshome.plan.propose",
            title: { en: "Plan with 3 steps", de: "Plan mit 3 Schritten" },
            purpose: dark ? "Flur aufräumen" : "Tidy up the hall",
            device: iPhone,
            plan: "plan_0",
            table: [
              {
                system,
                rows: [
                  { title: entries, choices: ["area"], rights: ["D"] },
                  { title: entries, choices: ["device"], rights: ["U"] },
                ],
              },
            ],
            runs: {
              count: 3,
              failed: 0,
              latest: [
                ran(0, "D", dark ? "Abstellraum alt" : "Old storage", { extra: true }),
                ran(1, "D", dark ? "Flur alt" : "Old hall"),
                ran(2, "U", dark ? "Flurlampe" : "Hall lamp"),
              ],
            },
          }),
          past("d2", 80, {
            preview: dark ? "Löscht den Bereich „Flur“." : "Deletes the area “Hall”.",
            outcome: "denied",
            device: windows,
          }),
          past("d3", 100, {
            deletes: false,
            preview: dark ? "Legt den Bereich „Diele“ an." : "Creates the area “Entrance”.",
            device: iPhone,
            how: { minutes: 15, kind: true, release: "kind_1" },
            open: true,
            own: ran(70, "C", dark ? "Diele" : "Entrance", {
              answer: dark ? "Bereich „Diele“ angelegt." : "Created the area “Entrance”.",
            }),
            runs: kindRuns,
          }),
          past("d5", 200, {
            preview: dark ? "Löscht den Bereich „Keller“." : "Deletes the area “Cellar”.",
            device: windows,
            own: ran(170, "D", dark ? "Keller" : "Cellar", {
              answer: dark
                ? "Diesen Bereich gibt es nicht mehr."
                : "This area does not exist any more.",
              failed: true,
            }),
          }),
          past("d4", 60 * 26, {
            tool: "docker.containers.restart",
            preview: "demo-photos: restart",
            deletes: false,
            outcome: "expired",
            at: undefined,
            until: now - 26 * 60 * 60_000,
            chat: undefined,
          }),
        ],
      },
    }),
  );
  const theme = dark ? "dark" : "light";
  // Several wait: the list comes first, with the open ones on top; then one request after the other (#173, #194).
  await page.goto(`${BASE}/approvals`);
  await page.waitForSelector(".ch-ap-list__open a", { timeout: 15_000 });
  await check(page, "approvals-list", { appBar: true });
  const open = await page.locator(".ch-ap-list__open a").count();
  const lines = page.locator(".ch-ap-list [href*='/approvals/']");
  const chip = (filter: string) =>
    page.locator(".ch-ap-list .ba-pk-chip").nth(FILTERS.indexOf(filter));
  /** The list shows only what waits, as it does whenever somebody comes to it. */
  const onlyOpen = async (when: string) => {
    if (
      (await chip("open").getAttribute("aria-pressed")) !== "true" ||
      (await lines.count()) !== open
    )
      problems.push(`approvals: the list does not start with what is open, ${when}`);
  };
  await onlyOpen("on the first visit");
  // Who looks for a word looks in everything.
  await page.locator('.ch-ap-list input[type="search"]').fill("demo-photos");
  if (!(await page.locator('.ch-ap-list a[href$="/approvals/d4"]').isVisible()))
    problems.push("approvals: the search does not find what is done");
  await page.reload();
  await page.waitForSelector(".ch-ap-list__open a", { timeout: 15_000 });
  await onlyOpen("after loading again");
  for (const [filter, ids] of [
    ["allowed", ["d1"]],
    ["denied", ["d2"]],
    ["failed", ["d5", "d3"]],
    ["expired", ["d4"]],
  ] as const) {
    await chip(filter).click();
    const shown = (await lines.evaluateAll((all) =>
      all.map((a) => (a as HTMLAnchorElement).pathname.split("/").at(-1)),
    )) as string[];
    if (shown.slice(open).sort().join() !== [...ids].sort().join())
      problems.push(`approvals: the filter "${filter}" lists ${shown.slice(open).join()} (#194)`);
    if ((await page.locator(".ch-ap-list__open a").count()) !== open)
      problems.push("approvals: a filter hides what waits (#194)");
  }
  await page.locator(".ch-ap-list__day").first().scrollIntoViewIfNeeded();
  await check(page, "approvals-done", { appBar: true });
  await chip("allowed").click();
  await page.locator('.ch-ap-list a[href$="/approvals/d1"]').click();
  await page.waitForSelector(".ch-ap__did", { timeout: 5000 });
  await check(page, "approvals-done-plan", { appBar: true });
  // On a phone the way back leads to the same list.
  await page.goBack();
  await page.waitForSelector(".ch-ap-list__open a", { timeout: 5000 });
  if ((await chip("allowed").getAttribute("aria-pressed")) !== "true")
    problems.push("approvals: the way back from a request forgets the filter");
  // The notification of a request that was answered elsewhere leads to it.
  await page.goto(`${BASE}/approvals#d2`);
  await page.reload();
  await page
    .waitForSelector(".ch-ap__card--done", { timeout: 5000 })
    .catch(() => problems.push("approvals: a notification does not lead to an answered request"));
  await page.goto(`${BASE}/approvals#plan`);
  await page.reload();
  await page.waitForSelector(".ch-ap__card", { timeout: 15_000 });
  for (const [id, width] of ["plan", "update", "a", "departs", "b", "file0", "lines"].flatMap(
    (id) => [375, 320].map((width) => [id, width] as const),
  )) {
    await page.setViewportSize({ width, height: 812 });
    await turnTo(id);
    const wrong = await page.evaluate(() => {
      const out: string[] = [];
      const name = (el: Element) => (el.textContent ?? "").trim().slice(0, 40);
      const boxes = [...document.querySelectorAll(".ch-ap .ba-button, .ch-ap .ba-tag")].filter(
        (el) => (el as HTMLElement).offsetParent !== null,
      );
      for (const el of boxes) {
        const box = el.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(el);
        const inner = text.getBoundingClientRect();
        if (
          inner.right > box.right + 1 ||
          inner.left < box.left - 1 ||
          inner.bottom > box.bottom + 1
        )
          out.push(`the label "${name(el)}" sticks out`);
        if (box.height > 72) out.push(`"${name(el)}" is ${String(Math.round(box.height))} px high`);
        for (const other of boxes) {
          if (other === el || el.contains(other) || other.contains(el)) continue;
          // The answers stay in view above the rest of the card.
          const sticky = ".ch-ap__answers--main";
          if ((el.closest(sticky) === null) !== (other.closest(sticky) === null)) continue;
          const o = other.getBoundingClientRect();
          if (
            o.left < box.right - 1 &&
            box.left < o.right - 1 &&
            o.top < box.bottom - 1 &&
            box.top < o.bottom - 1
          )
            out.push(`"${name(el)}" overlaps "${name(other)}"`);
        }
      }
      if (document.documentElement.scrollWidth > innerWidth)
        out.push("the page is wider than the screen");
      return out;
    });
    for (const w of wrong) problems.push(`approvals on a phone, ${id}, ${String(width)} px: ${w}`);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await check(page, "approvals-phone", { appBar: true });
  const look = async (id: string, name: string) => {
    await turnTo(id);
    await page.screenshot({ path: join(OUT, `approvals-${name}-${dark ? "dark" : "light"}.png`) });
  };
  await look("plan", "plan");
  const fits = await page.evaluate(() => {
    // All that the yes is about; what unfolds may stand below, as other fonts need more room.
    const last = document.querySelector(".ch-ap__deletes")!.getBoundingClientRect();
    return (
      last.bottom <= document.querySelector(".ch-ap__answers--main")!.getBoundingClientRect().top
    );
  });
  if (!fits) problems.push("approvals on a phone: a waiting plan does not fit the screen (#172)");
  await card("plan").locator(".ch-ap__folds .ba-disclosure").nth(1).click();
  await card("plan").screenshot({
    path: join(OUT, `approvals-plan-steps-${dark ? "dark" : "light"}.png`),
  });
  await turnTo("update");
  await page.setViewportSize({ width: 375, height: 1100 });
  await card("update").screenshot({
    path: join(OUT, `approvals-plan-key-${dark ? "dark" : "light"}.png`),
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await look("a", "one");
  await look("departs", "departs");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}/approvals`);
  await page.waitForSelector(".ch-ap__card", { timeout: 15_000 });
  await check(page, "approvals-waiting", { appBar: true });
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.screenshot({ path: join(OUT, `approvals-wide-${theme}.png`) });
  // Nothing jumps from one that waits to one that is done (#194).
  const placeOfList = () =>
    page.locator(".ch-ap-list").evaluate((el) => {
      const { left, top, width } = el.getBoundingClientRect();
      let scrolled = 0;
      for (let up = el.parentElement; up; up = up.parentElement) scrolled += up.scrollTop;
      return [left, top + scrolled, width].map(Math.round);
    });
  await onlyOpen("on a computer");
  await chip("all").click();
  const before = await placeOfList();
  await page.locator('.ch-ap-list a[href$="/approvals/d1"]').click();
  await page.waitForSelector(".ch-ap__did", { timeout: 5000 });
  await page.screenshot({ path: join(OUT, `approvals-wide-done-${theme}.png`) });
  const after = await placeOfList();
  if (before.join() !== after.join())
    problems.push(`approvals: the list jumps from ${before.join()} to ${after.join()} (#194)`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.ch-ap-list a[href$="/approvals/d3"]').click();
  await page.waitForSelector(".ch-ap__ran", { timeout: 5000 });
  if ((await page.locator(".ch-ap__ran > li time").count()) !== 4)
    problems.push("approvals: a release does not list what ran through it (#164)");
  // Nothing scrolls within the page, the texts keep to three sizes, and "End now" stands beside the state.
  const calm = await page.evaluate(() => {
    const card = document.querySelector(".ch-ap__card--done")!;
    const texts = [...card.querySelectorAll("p, h3, h4, th, time, strong, blockquote")];
    return {
      sizes: new Set(texts.map((el) => getComputedStyle(el).fontSize)).size,
      boxes: [...card.querySelectorAll("*")].filter((el) =>
        /auto|scroll/u.test(getComputedStyle(el).overflowY),
      ).length,
      end: card.querySelectorAll(".ch-ap__states .ba-button").length,
    };
  });
  if (calm.sizes > 3 || calm.boxes > 0 || calm.end !== 1)
    problems.push(`approvals: a running release is not calm (${JSON.stringify(calm)})`);
  await page.screenshot({ path: join(OUT, `approvals-runs-${theme}.png`) });
  // A plan that runs: the same again and again is one line, its end is out of sight, and the button leads there.
  const many = Array.from({ length: 40 }, (_, i) =>
    ran(i, i % 8 < 3 ? "U" : "D", `${dark ? "Raum" : "Room"} ${String(40 - i)}`),
  );
  const planRuns = past("d1", 29, {
    tool: "custoshome.plan.propose",
    purpose: dark ? "Flur aufräumen" : "Tidy up the hall",
    device: iPhone,
    plan: "plan_1",
    open: true,
    runs: { count: 40, failed: 0, latest: many },
  });
  // A program with an API key that finds nothing to change, again and again.
  const dns = { en: "netcup: Change a DNS record", de: "netcup: DNS-Eintrag ändern" };
  const dnsCheck = (i: number) =>
    ran(0, "U", "", {
      id: `dns${String(i)}`,
      at: now - i * 5 * 60_000,
      title: dns,
      choices: ["A"],
      rights: undefined,
      input: "name: zuhause.example · value: 203.0.113.7",
      target: "zuhause.example",
      answer: "A zuhause.example is 203.0.113.7 already (TTL 30). Nothing to change.",
      unchanged: true,
    });
  const keyRuns = past("k1", 35, {
    app: "API key HomeAssistant DynDNS",
    chat: undefined,
    tool: "netcup.dns.change",
    title: dns,
    preview: "A zuhause.example is 203.0.113.7 already (TTL 30). Nothing to change.",
    scopeTitle: { en: "netcup", de: "netcup" },
    deletes: false,
    device: windows,
    how: { minutes: 60, release: "r2" },
    open: true,
    table: [
      {
        system: { en: "netcup", de: "netcup" },
        rows: [{ title: dns, choices: ["A"], rights: ["U"] }],
      },
    ],
    own: dnsCheck(7),
    runs: { count: 7, failed: 0, latest: [0, 1, 2, 3, 4, 5, 6].map(dnsCheck) },
  });
  // The plan of the draft agreed on for basis-app, with made-up names.
  const github = { en: "GitHub: GitHub", de: "GitHub: GitHub" };
  const ruleset = { en: "GitHub: Create a ruleset", de: "GitHub: Ruleset anlegen" };
  const alerts = { en: "GitHub: List alerts", de: "GitHub: Warnungen auflisten" };
  const repo = (i: number, title: object, name: string, choices: string[], right: string) =>
    ran(i, right, "", {
      title,
      choices,
      target: name,
      targetBy: "repo",
      input: `repo: someone/${name}`,
    });
  const repoPlan = past("g1", 40, {
    tool: "custoshome.plan.propose",
    purpose: dark
      ? "main in sieben Repositories schützen und die Warnungen ansehen."
      : "Protect main in seven repositories and look at the alerts.",
    device: windows,
    plan: "plan_2",
    scopeTitle: github,
    table: [
      { system: github, rows: [{ title: ruleset, choices: ["active", "branch"], rights: ["C"] }] },
    ],
    runs: {
      count: 9,
      failed: 0,
      latest: [
        ...["garden", "kitchen"].map((name, i) => repo(i, alerts, name, [], "R")),
        ...["garden", "kitchen", "attic", "cellar", "hall", "roof", "shed"].map((name, i) =>
          repo(i + 2, ruleset, name, ["active", "branch"], "C"),
        ),
      ],
    },
  });
  const running = (route: Route) =>
    route.fulfill({ json: { done: [planRuns, keyRuns, repoPlan] } });
  await page.route("**/api/approvals/done", running);
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto(`${BASE}/approvals/d1`);
  await page.waitForSelector(".ch-ap__ran", { timeout: 15_000 });
  const rows = page.locator(".ch-ap__ran > li:has(time)");
  if ((await rows.count()) !== 10)
    problems.push(`approvals: the same runs make ${String(await rows.count())} lines, not 10`);
  await page.locator(".ba-follow .ba-button").click();
  await page.waitForSelector(".ba-follow", { state: "detached", timeout: 5000 });
  const end = await rows.last().boundingBox();
  if (!end || end.y + end.height > 600)
    problems.push("approvals: the button does not lead to what a plan does now");
  await rows.last().locator(".ba-disclosure").click();
  await page.screenshot({ path: join(OUT, `approvals-plan-runs-${theme}.png`) });
  await page.goto(`${BASE}/approvals/k1`);
  await page.waitForSelector(".ch-ap__ran", { timeout: 15_000 });
  if ((await rows.count()) !== 1)
    problems.push("approvals: eight times nothing to change is not one line");
  await page.screenshot({ path: join(OUT, `approvals-key-runs-${theme}.png`) });
  await page.goto(`${BASE}/approvals/g1`);
  await page.waitForSelector(".ch-ap__ran", { timeout: 15_000 });
  const about = await page.locator(".ch-ap__line-about").allTextContents();
  if (about[0] !== "GitHub, 7 Repositories" || about[1] !== "kitchen, garden")
    problems.push(`approvals: a plan does not name what it was about (${about.join(" | ")})`);
  await page.screenshot({ path: join(OUT, `approvals-plan-repos-${theme}.png`) });
  await page.unroute("**/api/approvals/done", running);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}/approvals`);
  await page.waitForSelector(".ch-ap-list__open a", { timeout: 15_000 });
  // Another area and back: it starts with what is open again.
  await page.locator('.ba-sidenav a[href="/my-calls"]').click();
  await page.waitForSelector(".ch-ap-list", { state: "detached", timeout: 5000 });
  await page.locator('.ba-sidenav a[href="/approvals"]').click();
  await page.waitForSelector(".ch-ap-list__open a", { timeout: 5000 });
  await onlyOpen("after another area");
  // The devices that are told stand in "My account" (#194).
  for (const [width, name] of [
    [1280, "notifications"],
    [375, "notifications-phone"],
  ] as const) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto(`${BASE}/account/notifications`);
    await page.waitForSelector(".ch-push .ch-ap__rows li:nth-child(2)", { timeout: 15_000 });
    await check(page, name, { appBar: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}/approvals`);
  await page.waitForSelector(".ch-ap__card", { timeout: 15_000 });
  // A file dropped anywhere on the card goes to the server.
  const sent: string[] = [];
  await page.route("**/api/approvals/*/file?*", (route) => {
    sent.push(`${route.request().method()} ${new URL(route.request().url()).search}`);
    return route.fulfill({ status: 201, json: {} });
  });
  await turnTo("file0");
  await page.locator("#file0 h3").evaluate((el) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["zip"], "neue Übersicht.zip"));
    for (const type of ["dragover", "drop"])
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  });
  await page
    .waitForFunction(() => !document.querySelector(".ch-ap__file--over"))
    .then(() => page.waitForTimeout(300));
  if (sent.join() !== `PUT ?name=${encodeURIComponent("neue Übersicht.zip")}`)
    problems.push(`approvals: a dropped file did not reach the server (${sent.join()})`);
  for (const i of [0, 1]) {
    const id = `file${String(i)}`;
    await turnTo(id);
    await card(id).screenshot({
      path: join(OUT, `approvals-file-${String(i)}-${dark ? "dark" : "light"}.png`),
    });
    const allow = card(id).locator(".ch-ap__answers--main .ba-button").nth(1);
    if ((await allow.isDisabled()) !== (i === 0))
      problems.push("approvals: a request can be allowed without its file, or not with it");
  }
  // The changed lines of a text file (#192); nobody allows what the page cannot show.
  for (const id of ["lines", "lost"]) {
    await turnTo(id);
    await check(page, `approvals-${id}`, { appBar: true });
    const allow = card(id).locator(".ch-ap__answers--main .ba-button").nth(1);
    if ((await allow.isDisabled()) !== (id === "lost"))
      problems.push(`approvals: allowing the request "${id}" is wrongly open or closed`);
  }
  // Ending the questions for good: in the fold at first, in sight once the same was allowed three times.
  await page.route("**/api/approvals/*/always", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 204 });
  });
  for (const times of [0, 3]) {
    const id = `always${String(times)}`;
    await turnTo(id);
    const always = card(id).locator('[aria-describedby$="-always"]');
    if ((await always.isVisible()) !== times >= 3)
      problems.push(`approvals: "always" stands in the wrong place after ${String(times)} times`);
    if (times === 0) await card(id).locator(".ch-ap__folds .ba-disclosure").nth(1).click();
    await check(page, `approvals-${id}`, { appBar: true });
    await card(id).screenshot({ path: join(OUT, `approvals-${id}-card-${theme}.png`) });
  }
  await card("always3").locator('[aria-describedby$="-always"]').click();
  await page.waitForSelector(".ch-ap__said", { timeout: 5000 });
  if (!asked.some((url) => url.endsWith("/always3/always")))
    problems.push("approvals: allowing for good did not reach the server");
  // After a no the page asks whether that is enough (#174).
  await page.route("**/api/approvals/*/lock", (route) => {
    asked.push(route.request().url());
    locks = [{ id: "l1", app: "Claude", since: now }];
    return route.fulfill({ status: 204 });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${BASE}/approvals#a`);
  await page.reload();
  await card("a").waitFor({ timeout: 15_000 });
  const deny = async () => {
    await page.locator(".ch-ap__answers--main .ba-button").first().click();
    await page.waitForSelector(".ch-ap__option", { timeout: 5000 });
  };
  await deny();
  await check(page, "approvals-denied", { appBar: true });
  await page.locator(".ch-ap__option--bad").click();
  await check(page, "approvals-stop-all", { appBar: true });
  await page.locator(".ch-ap__answers--main .ba-button").first().click();
  await page.locator(".ch-ap__option--warn").click();
  await page.waitForSelector(".ch-ap__said", { timeout: 5000 });
  await page.goto(`${BASE}/approvals`);
  await page.waitForSelector(".ch-ap__stopped", { timeout: 15_000 });
  await check(page, "approvals-locked", { appBar: true });
  if (!asked.some((url) => url.endsWith("/a/lock")))
    problems.push("approvals: locking the access did not reach the server");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}/approvals`);
  await page.waitForSelector(".ch-ap__card", { timeout: 15_000 });
  await turnTo("a");
  await card("a").locator(".ch-ap__folds .ba-disclosure").nth(1).click();
  await page.locator(".ch-ap__same .ba-button").first().click();
  await page.waitForSelector(".ch-ap__said", { timeout: 5000 });
  if (!asked.some((url) => decodeURIComponent(url).endsWith("/a~kind")))
    problems.push("approvals: allowing everything of one kind did not reach the server");
  await context.close();
}

/** A made-up package with one setting, so that it connects to something. */
function demoPackage(id: string): Buffer {
  const manifest = `schema: 1
id: ${id}
name: Demo ${id}
description: Made up for the look check.
de: { name: Demo ${id}, description: Ausgedacht für die Prüfung im Browser. }
version: 1.0.0
author: { name: Demo, github: demo }
licence: Apache-2.0
app: ">=0.0.0"
categories: [infrastructure]
icon: package
dependencies: {}
instances: many
settings:
  - { key: url, name: Address, type: address }
`;
  return Buffer.from(
    writeZip([
      ["manifest.yaml", new TextEncoder().encode(manifest)],
      ["README.md", new TextEncoder().encode("# Demo\n")],
    ]),
  );
}

let browser: Browser | undefined;
try {
  await readyForSetup();
  browser = await chromium.launch(
    process.env.CUSTOSHOME_LOOK_CHROMIUM
      ? { executablePath: process.env.CUSTOSHOME_LOOK_CHROMIUM }
      : {},
  );
  const contexts = await Promise.all(
    SCHEMES.map((colorScheme) =>
      browser!.newContext({ colorScheme, locale: "de-DE", viewport: { width: 1280, height: 800 } }),
    ),
  );
  const pages = await Promise.all(contexts.map((c) => c.newPage()));
  pages.forEach(watch);
  const [light, dark] = pages as [Page, Page];

  for (const p of pages) {
    await p.goto(BASE);
    await check(p, "setup");
  }

  // Setup done in the light browser, step by step with Enter; at the end the person is signed in.
  const next = () => light.click(".ba-setup button[type=submit]");
  await next();
  await light.fill("input[autocomplete=name]", "Admin");
  await light.fill("input[type=email]", EMAIL);
  const secrets = light.locator("input[autocomplete=new-password]");
  for (const field of await secrets.all()) await field.fill(PASSWORD);
  await check(light, "setup-account");
  await secrets.last().press("Enter");
  await light.waitForSelector("input[name=address]");
  if ((await light.inputValue("input[name=address]")) !== BASE)
    problems.push("setup: the address in use is not filled in");
  await check(light, "setup-address");
  await light.press("input[name=address]", "Enter");
  await light.waitForFunction(() => !document.querySelector("input[name=address]"));
  await check(light, "setup-summary");
  await next();
  await light.waitForFunction(() => !document.querySelector(".ba-setup__part, .ba-setup__run"), {
    timeout: 20_000,
  });
  await check(light, "setup-done");
  await next();
  await light.waitForURL(`${BASE}/workbench`, { timeout: 15_000 });
  // Too late in the other browser: somebody was first.
  await dark.reload();
  if (new URL(dark.url()).pathname !== "/signin")
    problems.push(`setup: still open after the setup, at ${dark.url()}`);

  // The page behind a password link, which an admin makes for somebody.
  const passwordLink = await light.evaluate(async () => {
    const { id } = (await (await fetch("/api/me")).json()) as { id: string };
    const made = await fetch(`/api/accounts/${id}/link`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ show: true }),
    });
    return ((await made.json()) as { link?: { link?: string } }).link?.link ?? "";
  });
  if (!passwordLink) problems.push("password: an admin gets no password link");
  await light.context().clearCookies();
  for (const p of passwordLink ? pages : []) {
    await p.goto(passwordLink);
    await check(p, "password");
  }

  for (const p of pages) {
    await p.goto(`${BASE}/signin`);
    await check(p, "signin");
    await p.fill("input[name=email]", EMAIL);
    await p.fill("input[name=password]", PASSWORD);
    await Promise.all([
      p.waitForURL((u) => !u.pathname.startsWith("/signin")),
      p.press("input[name=password]", "Enter"),
    ]);
    await p.goto(`${BASE}/workbench`);
    await p.waitForSelector("main", { timeout: 15_000 });
    await check(p, "workbench", { appBar: true });
    await p.goto(`${BASE}/workbench/ai-assistants`);
    await p.waitForSelector(".ba-ai__copy", { timeout: 15_000 });
    await check(p, "ai-assistants", { appBar: true });
    // Users (#85): the list with the admin, then the admin's page with its sections.
    await p.goto(`${BASE}/workbench/users`);
    await p.waitForSelector(".ba-users__tags", { timeout: 15_000 });
    await p.click(".ba-entry");
    await p.waitForSelector(".ba-users-page", { timeout: 15_000 });
    await check(p, "users", { appBar: true });
    // An admin makes an API key of CustosHome: its page opens with the secret, and its rights are still empty.
    await p.goto(`${BASE}/workbench/api-keys/new`);
    await p.waitForSelector(".ba-keys-form", { timeout: 15_000 });
    await p.fill(".ba-keys-form input >> nth=0", "Demo dashboard");
    await p.click(".ba-keys-form button[type=submit]");
    await p.waitForURL((u) => /api-keys\/(?!new)./u.test(u.pathname), { timeout: 15_000 });
    await p.waitForSelector("main h2", { timeout: 15_000 });
    if (!(await p.textContent("main"))?.includes("bas_key_"))
      problems.push("api-keys: a new key does not show its secret");
    await check(p, "api-key", { appBar: true });
    // Tools (basis-app ADR 0005): the gateway's own status tool, called for real over the REST API.
    await p.goto(`${BASE}/workbench/tools/custoshome.gateway.status`);
    await p.waitForSelector(".ba-tools-form button[type=submit]", { timeout: 15_000 });
    await p.click(".ba-tools-form button[type=submit]");
    await p.waitForSelector(".ba-tools-answer", { timeout: 15_000 });
    if (!(await p.textContent(".ba-tools-answer"))?.includes("200"))
      problems.push("tools: calling the gateway status did not answer 200");
    await check(p, "tools", { appBar: true });
    // Install a package, then open "New connection" by its links only: the package is there without a reload (#132).
    const id = `demo_${SCHEMES[pages.indexOf(p)]!}`;
    await p.goto(`${BASE}/workbench/packages/-upload`);
    await p.setInputFiles(".ba-pk-add input[type=file]", {
      name: `${id}.zip`,
      mimeType: "application/zip",
      buffer: demoPackage(id),
    });
    await p.click(".ba-pk-add button[type=submit]");
    await p.waitForSelector("dialog[open]", { timeout: 15_000 });
    for (const box of await p.locator("dialog[open] input[type=checkbox]").all()) await box.check();
    await p.click("dialog[open] button[data-button=primary]");
    await p.waitForSelector(".ba-dialog-step--done", { timeout: 15_000 });
    await p.click("dialog[open] button[data-button=primary]");
    await p.click('a[href="/workbench/connections"]');
    await p.click('a[href="/workbench/connections/new"]');
    await p.waitForSelector("select option", { state: "attached", timeout: 15_000 });
    await p.waitForLoadState("networkidle");
    if (!(await p.locator(`select option[value=${id}]`).count()))
      problems.push(`connections: ${id}, just installed, is missing under "New connection"`);
    await check(p, "new-connection", { appBar: true });
    for (const [name, path] of [
      ["approvals", "/workbench/approvals"],
      ["my-calls", "/my-calls"],
      ["maintenance", "/workbench/maintenance-mode"],
      ["sign-in-protection", "/workbench/sign-in-protection"],
      // The address the settings of the call log had in "Calls" leads to their area.
      ["call-log", "/workbench/calls/settings"],
      ["logging", "/workbench/logging"],
      ["log", "/workbench/log"],
      ["errors", "/workbench/errors"],
      ["health", "/workbench/health"],
    ] as const) {
      await p.goto(BASE + path);
      const shows = {
        maintenance: ".ba-maintenance section",
        "sign-in-protection": "main form",
        "call-log": ".ba-calls-log form",
        logging: "main form",
        log: ".ba-log-list a",
        errors: ".ba-wb-right h1",
        health: ".ba-wb-right h1, main h1",
      };
      await p.waitForSelector(name in shows ? shows[name as keyof typeof shows] : ".ch-ap", {
        timeout: 15_000,
      });
      if (name === "approvals" && !p.url().endsWith(`${BASE}/approvals`))
        problems.push(`approvals: the old address stays at ${p.url()}`);
      if (name === "call-log" && !p.url().endsWith("/workbench/call-log"))
        problems.push(`call-log: the old address stays at ${p.url()}`);
      await check(p, name, { appBar: true });
    }
    await approvalsOnPhone(p);
    await approvalsFollow(p);
    // A window over the page the person was on, from the menu under the name; closing leads back there (#58).
    await p.goto(`${BASE}/my-calls`);
    await p.locator(".ba-appbar__end button").first().click();
    await p.locator('.ba-appbar__end a[href="/account"]').click();
    await p.waitForSelector("dialog[open] .ba-acc .ba-entry", { timeout: 15_000 });
    if (!(await p.locator(".ba-calls-list").count()))
      problems.push("account: the page below the window is gone");
    const columns = await p.evaluate(
      () =>
        [".ba-acc__left", ".ba-acc__middle", ".ba-acc__right"].filter(
          (c) => (document.querySelector(c) as HTMLElement | null)?.offsetParent,
        ).length,
    );
    if (columns !== 3) problems.push(`account: ${String(columns)} of 3 columns show`);
    await check(p, "account", { appBar: true });
    await p.keyboard.press("Escape");
    await p.waitForSelector("dialog[open]", { state: "detached", timeout: 5000 });
    if (!p.url().endsWith("/my-calls"))
      problems.push(`account: closing the window leads to ${p.url()}`);
    await p.goto(`${BASE}/account/security/passkeys`);
    await p.waitForSelector("dialog[open] .ba-acc__right button", { timeout: 15_000 });
    await check(p, "account-passkeys", { appBar: true });
  }

  await signInAgain(light);

  // Backup (#142). The emergency sheet first: it switches the nightly backup on and makes the first one.
  await light.goto(`${BASE}/workbench/encryption`);
  await light.waitForSelector(".ch-encryption section button", { timeout: 15_000 });
  await check(light, "encryption-before", { appBar: true });
  const [sheet] = await Promise.all([
    light.waitForEvent("download", { timeout: 15_000 }),
    light.click(".ch-encryption section button"),
  ]);
  if (!sheet.suggestedFilename().endsWith(".pdf")) problems.push("encryption: the sheet is no PDF");
  for (const p of pages) {
    await p.goto(`${BASE}/workbench/encryption`);
    await p.waitForSelector(".ch-encryption__facts", { timeout: 15_000 });
    await check(p, "encryption", { appBar: true });
    await p.goto(`${BASE}/workbench/backup`);
    // "Restore" is folded away until it is needed.
    await p.waitForSelector('input[name="backup-restore"]', { state: "attached", timeout: 30_000 });
    // Remembered per browser: on the second visit it may stand open already.
    if ((await p.getAttribute("#backup-restore-head", "aria-expanded")) === "false")
      await p.click("#backup-restore-head");
    await p.waitForSelector('input[name="backup-restore"]', { timeout: 15_000 });
    await check(p, "backup", { appBar: true });
  }
  // A restore for real: the name changed after the backup is the old one again once CustosHome has started anew.
  const nameOf = () =>
    light.evaluate(async () => ((await (await fetch("/api/me")).json()) as { name: string }).name);
  const nameBefore = await nameOf();
  await light.evaluate(() =>
    fetch("/api/account", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "After the backup" }),
    }),
  );
  if ((await nameOf()) !== "After the backup") problems.push("backup: the name did not change");
  light.on("dialog", (d) => void d.accept());
  const ended = new Promise<number | null>((done) => server.once("exit", done));
  await light.locator('input[name="backup-restore"]').last().check();
  const restore = light.locator("#backup-restore");
  await restore.locator("button.ba-button--danger").waitFor({ timeout: 15_000 });
  await restore.locator("input[type=checkbox]").last().check();
  await restore.locator("button.ba-button--danger").click();
  // The app's own window asks once more.
  await light.locator("dialog.ba-question button[type=submit]").click();
  await restore
    .locator(".ba-backup__progress .ba-notice--good")
    .first()
    .waitFor({ timeout: 30_000 });
  await restore.scrollIntoViewIfNeeded();
  await check(light, "backup-restored", { appBar: true });
  const exit = await Promise.race([
    ended,
    new Promise<string>((done) => setTimeout(() => done("still running"), 15_000)),
  ]);
  if (exit !== 75) problems.push(`backup: after the restore CustosHome ended with ${String(exit)}`);
  log = "";
  server = start();
  for (let i = 0; i < 300 && !log.includes("is ready."); i++)
    await new Promise((r) => setTimeout(r, 100));
  await light.goto(`${BASE}/workbench`);
  await light.waitForSelector("main", { timeout: 15_000 });
  if ((await nameOf()) !== nameBefore)
    problems.push("backup: the restore did not bring the old name back");
  await check(light, "after-restore", { appBar: true });

  // An update under open pages: the bar says that CustosHome is away, then asks to reload for the new version.
  await dark.goto(`${BASE}/signin`);
  if (dark.url().includes("/signin")) {
    await dark.fill("input[name=email]", EMAIL);
    await dark.fill("input[name=password]", PASSWORD);
    await Promise.all([
      dark.waitForURL((u) => !u.pathname.startsWith("/signin")),
      dark.press("input[name=password]", "Enter"),
    ]);
  }
  await dark.goto(`${BASE}/workbench`);
  await dark.waitForSelector(".ba-wb-overview__reload button", { timeout: 15_000 });
  const stopped = new Promise((done) => server.once("exit", done));
  server.kill();
  await stopped;
  for (const p of pages) {
    await p.click(".ba-wb-overview__reload button");
    await p.waitForSelector(".ba-connection-bar--down", { timeout: 15_000 });
    await check(p, "server-away", { appBar: true });
  }
  log = "";
  server = start("9.9.9");
  for (let i = 0; i < 300 && !log.includes("is ready."); i++)
    await new Promise((r) => setTimeout(r, 100));
  for (const p of pages) {
    await p.waitForSelector(".ba-connection-bar--new", { timeout: 30_000 });
    await check(p, "new-version", { appBar: true });
    await Promise.all([p.waitForEvent("load"), p.click(".ba-connection-bar--new button")]);
    await p.waitForSelector(".ba-wb-overview__reload button", { timeout: 15_000 });
    await p.waitForLoadState("networkidle");
    if (await p.locator(".ba-connection-bar").count())
      problems.push("new version: the bar still shows after reloading the page");
  }

  // Maintenance mode as it is (#174), last, since it ends every other session: the bar on every page, and the way back under Approvals.
  await dark.goto(`${BASE}/approvals`);
  const status = await dark.evaluate(
    async () =>
      (
        await fetch("/api/maintenance/on", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ lockNow: true }),
        })
      ).status,
  );
  await dark.reload();
  await dark
    .waitForSelector(".ba-maintenance-bar", { timeout: 10_000 })
    .catch(() => problems.push(`maintenance: no page shows that it is on (${String(status)})`));
  await check(dark, "approvals-maintenance", { appBar: true });
  await dark.locator(".ch-ap__alarm--bad .ba-button").click();
  await dark
    .waitForSelector(".ba-maintenance-bar", { state: "detached", timeout: 10_000 })
    .catch(() => problems.push("maintenance: it does not end under Approvals"));
} catch (e) {
  problems.push(`The walk stopped: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  await browser?.close();
  server.kill();
  rmSync(data, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`Look check failed (#50):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  console.error(`Screenshots: ${OUT}`);
  process.exit(1);
}
console.log(
  `Look check passed: setup, password, sign-in, Workbench, AI assistants, users, tools, new connection, my account, encryption, backup and a real restore, light and dark. Screenshots: ${OUT}`,
);
