/**
 * The Workbench of CustosHome: the overview, packages (one per system of the home), connections (one per device or
 * host of a package, basis-app ADR 0004), the read rules (basis-app ADR 0003) and the rights matrix
 * (connections in the columns, systems with their groups and tools in the rows), and the users with the system
 * accounts of the packages (#85).
 */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  APP_BAR_TEXTS_DE,
  APP_BAR_TEXTS_EN,
  AppBar,
  ConfirmIdentity,
  CONNECTION_BAR_TEXTS_DE,
  CONNECTION_BAR_TEXTS_EN,
  ConnectionBar,
  SideNav,
  MAINTENANCE_BAR_TEXTS_DE,
  MAINTENANCE_BAR_TEXTS_EN,
  MaintenanceBar,
  QUESTION_TEXTS_DE,
  QUESTION_TEXTS_EN,
  Questions,
  type Reachability,
  IDENTITY_TEXTS_DE,
  IDENTITY_TEXTS_EN,
} from "@basis-app/ui";
import {
  AiAssistantList,
  callsOfHref,
  ApiKeyList,
  ApiKeyPage,
  CallList,
  CallPage,
  CallsSettingsPage,
  CustomisePage,
  DesignEditor,
  DesignList,
  HiddenNote,
  PageHead,
  LanguagesPage,
  MyDesign,
  RegionPage,
  AboutDialog,
  HealthPage,
  LogDetail,
  ReportDialog,
  errorsArea,
  useWorkbenchSearch,
  LogList,
  LoggingPage,
  useLog,
  useCalls,
  AiAssistantPage,
  useAiAssistants,
  useApiKeys,
  useRights,
  MaintenancePage,
  BrandMark,
  ConnectionList,
  ConnectionPage,
  connectionParts,
  connectionPresetOf,
  MyAccountDialog,
  NewUser,
  Overview,
  PHONE_UP_TO,
  PackageList,
  PackagePage,
  RightsPage,
  ServiceAccountDetail,
  ToolList,
  ToolPage,
  UserDetail,
  UserList,
  UsersLead,
  VersionsPage,
  WorkArea,
  Workbench,
  createAreaList,
  createTexts,
  fetchFrame,
  isSystemEntry,
  managesAll,
  overviewApi,
  designsApi,
  languageApi,
  languagesApi,
  lookApi,
  regionApi,
  useDesigns,
  useLanguage,
  useLanguages,
  useLook,
  useRegion,
  useView,
  viewApi,
  type Texts,
  parseLocation,
  useFrame,
  useNarrow,
  usePageBelow,
  useConnections,
  useOverview,
  usePackages,
  useTools,
  useUsers,
  usersApi,
  type AreaContent,
} from "@basis-app/workbench";
import { LOGO_SVG } from "../../src/logo.ts";

const logoMark = `data:image/svg+xml,${encodeURIComponent(LOGO_SVG)}`;
import {
  ACCOUNT_BASE,
  APPROVALS_BASE,
  AREAS,
  GROUPS,
  MY_CALLS_BASE,
  OVERVIEW_COUNT,
  SUPPORT_URL,
  WORKBENCH_BASE,
  cataloguePage,
  isAccountPage,
} from "../../src/areas.ts";
import { LOG_TEXTS_DE, LOG_TEXTS_EN } from "../../src/log-texts.ts";
import { REPOSITORY } from "../../src/areas.ts";
import { VERSION, aboutApp, reportDetails, trail } from "./about.ts";
import { ApprovalList } from "./ApprovalList.tsx";
import { ApprovalPage } from "./ApprovalPage.tsx";
import { Backup } from "./Backup.tsx";
import { EncryptionPage } from "./EncryptionPage.tsx";
import { Notifications } from "./Notifications.tsx";
import { MyCallPage, useMyCalls } from "./MyCalls.tsx";
import { useApprovals } from "./useApprovals.ts";
import { FoundSection, SetupWindow, type SetupQueue, useFound } from "./Found.tsx";
import { go, router, useWhere } from "./router.ts";
import { useWaitingApprovals } from "./waiting.ts";

const TEXTS = {
  en: {
    ...LOG_TEXTS_EN,
    "custoshome.name": "CustosHome",
    "custoshome.my-area": "My area",
    "custoshome.my-calls.system": "System",
    "custoshome.my-calls.details": "Technical details",
    "custoshome.my-calls.tool": "Tool",
    "custoshome.my-calls.refused":
      "This was not allowed. Who manages CustosHome can allow it under Rights.",
    "custoshome.my-calls.by-admin": "By",
    "custoshome.my-calls.by-admin.yes": "an admin who was signed in as you",
    "custoshome.kind.discovery": "How CustosHome recognises it",
    "custoshome.kind.fileStorage": "Files on servers",
    "custoshome.kind.home": "Answers in the shared language of smart homes",
    "custoshome.kind.service": "Says how its service is doing",
    "workbench.customise.not-set":
      "Not set yet: everyone sees what a household needs; the search finds the rest. Choose a level for everyone and save.",
    "workbench.area.packages.name": "Packages",
    "workbench.area.packages.when": "connect a system of your home: Docker, the network, the NAS …",
    "custoshome.kind.mcpUpstream": "Pass-through to an MCP server",
    "workbench.area.versions.name": "Versions",
    "workbench.area.versions.when": "see which version runs and whether a newer one is out",
    "workbench.area.backup.name": "Backup",
    "workbench.area.backup.when": "set up, check and restore backups",
    "workbench.area.backup.also": "Restore|Restoring|Off site",
    "workbench.area.encryption.name": "Encryption",
    "workbench.area.encryption.when": "download the emergency sheet with the key",
    "workbench.area.encryption.also": "Emergency sheet|Key|Emergency code",
    // The words of basis-app, said for CustosHome: what is in a backup, and that it starts again after a restore.
    "workbench.backup.lead":
      "A backup holds accounts, connections with their sign-in data, rights, settings, the log and the installed packages, all from the same moment and encrypted. The key is not in it: it stands on your emergency sheet.",
    "workbench.backup.now.reason-help":
      "A short name, e.g. “Before the update”. It is shown in the list, when restoring and in the log.",
    "workbench.backup.restore.done":
      "The backup {name} has been restored. CustosHome is starting again; reload the page in a moment. Sign in again if you are asked to, with the password from the time of the backup.",
    "workbench.approvals.push.lead":
      "You get a notification as soon as something waits for you, also while CustosHome is closed. It names the assistant, the system and the action.",
    "custoshome.encryption.open": "Open Encryption",
    "custoshome.encryption.notice.code-used":
      "The emergency code of your emergency sheet was used and no longer works. Download a new sheet.",
    "custoshome.encryption.notice.unreadable":
      "{count} stored secrets cannot be read with the key in place and must be entered again.",
  },
  de: {
    ...LOG_TEXTS_DE,
    "custoshome.name": "CustosHome",
    "custoshome.my-area": "Mein Bereich",
    "custoshome.my-calls.system": "System",
    "custoshome.my-calls.details": "Technische Einzelheiten",
    "custoshome.my-calls.tool": "Werkzeug",
    "custoshome.my-calls.refused":
      "Das war nicht erlaubt. Wer CustosHome verwaltet, kann es unter Berechtigungen erlauben.",
    "custoshome.my-calls.by-admin": "Durch",
    "custoshome.my-calls.by-admin.yes": "einen Administrator, der als du angemeldet war",
    "custoshome.kind.discovery": "Woran CustosHome es erkennt",
    "custoshome.kind.fileStorage": "Dateien auf Servern",
    "custoshome.kind.home": "Antwortet in der gemeinsamen Sprache der Smart Homes",
    "custoshome.kind.service": "Sagt, wie es seinem Dienst geht",
    "custoshome.kind.mcpUpstream": "Durchreichen an einen MCP-Server",
    "workbench.customise.not-set":
      "Noch nicht eingestellt: Alle sehen, was ein Haushalt braucht; den Rest findet die Suche. Wähle eine Stufe für alle und speichere.",
    "workbench.area.packages.name": "Pakete",
    "workbench.area.packages.when":
      "ein System deines Zuhauses anbinden: Docker, das Netzwerk, das NAS …",
    "workbench.area.versions.name": "Versionen",
    "workbench.area.versions.when": "sehen, welche Version läuft und ob es eine neuere gibt",
    "workbench.area.backup.name": "Sicherung",
    "workbench.area.backup.when": "Sicherungen einrichten, prüfen und wiederherstellen",
    "workbench.area.backup.also": "Wiederherstellen|Wiederherstellung|Backup|Außer Haus",
    "workbench.area.encryption.name": "Verschlüsselung",
    "workbench.area.encryption.when": "das Notfallblatt mit dem Schlüssel herunterladen",
    "workbench.area.encryption.also": "Notfallblatt|Schlüssel|Notfallcode",
    "workbench.backup.lead":
      "Eine Sicherung enthält Konten, Verbindungen mit ihren Zugangsdaten, Berechtigungen, Einstellungen, das Protokoll und die installierten Pakete, alles vom selben Zeitpunkt und verschlüsselt. Der Schlüssel ist nicht dabei: Er steht auf deinem Notfallblatt.",
    "workbench.backup.now.reason-help":
      "Ein kurzer Name, z. B. „Vor dem Update“. Er steht in der Liste, beim Wiederherstellen und im Protokoll.",
    "workbench.backup.restore.done":
      "Die Sicherung {name} ist wiederhergestellt. CustosHome startet gerade neu; lade die Seite gleich neu. Melde dich neu an, wenn du gefragt wirst, mit dem Passwort aus der Zeit der Sicherung.",
    "workbench.approvals.push.lead":
      "Du bekommst eine Mitteilung, sobald etwas auf dich wartet, auch wenn CustosHome zu ist. Darin stehen der Assistent, das System und die Aktion.",
    "custoshome.encryption.open": "Verschlüsselung öffnen",
    "custoshome.encryption.notice.code-used":
      "Der Notfallcode deines Notfallblatts wurde benutzt und gilt nicht mehr. Lade ein neues Notfallblatt herunter.",
    "custoshome.encryption.notice.unreadable":
      "{count} gespeicherte Geheimnisse sind mit dem jetzigen Schlüssel nicht lesbar und müssen neu eingegeben werden.",
  },
};

/** What the list of Calls says when it shows only the person's own. */
const MY_CALLS_TEXTS = {
  en: {
    ...TEXTS.en,
    "workbench.calls.title": "My calls",
    "workbench.calls.lead":
      "What your AI assistants did in your name, newest first, what you called yourself, and what the API keys did that you answer for. Choose a call to see how it ended.",
    "workbench.calls.none": "Nothing was called yet.",
  },
  de: {
    ...TEXTS.de,
    "workbench.calls.title": "Meine Aufrufe",
    "workbench.calls.lead":
      "Was deine KI-Assistenten in deinem Namen getan haben, das Neueste zuerst, was du selbst aufgerufen hast und was die API-Schlüssel getan haben, für die du zuständig bist. Wähle einen Aufruf, um zu sehen, wie er ausging.",
    "workbench.calls.none": "Es wurde noch nichts aufgerufen.",
  },
};

/** `/account/<group>/<item>` of "My account". */
function accountAt(pathname: string): { group?: string; item?: string } | null {
  if (!isAccountPage(pathname)) return null;
  const [group, item] = pathname.slice(ACCOUNT_BASE.length).split("/").filter(Boolean);
  return { ...(group ? { group } : {}), ...(item ? { item } : {}) };
}
const accountHref = (group: string, item?: string) =>
  `${ACCOUNT_BASE}/${group}${item ? `/${item}` : ""}`;

/** The work area: `/approvals/<id>`, where notifications lead too, and `/my-calls/<number>`. */
function myAreaAt(pathname: string): { view: "approvals" | "calls"; entry?: string } | null {
  for (const [view, base] of [
    ["approvals", APPROVALS_BASE],
    ["calls", MY_CALLS_BASE],
  ] as const) {
    if (pathname !== base && !pathname.startsWith(`${base}/`)) continue;
    const entry = pathname.slice(base.length + 1);
    return entry ? { view, entry: decodeURIComponent(entry) } : { view };
  }
  return null;
}
const approvalHref = (entry?: string) =>
  `${APPROVALS_BASE}${entry ? `/${encodeURIComponent(entry)}` : ""}`;
const myCallHref = (entry?: string) => `${MY_CALLS_BASE}${entry ? `/${entry}` : ""}`;
const openApproval = (id: string) => {
  go(approvalHref(id), true);
};

/** Rows of the rights that are CustosHome itself, not a package to open. */
const OWN_ROWS: ReadonlySet<string> = new Set(["custoshome", "home"]);

const areas = createAreaList({
  base: WORKBENCH_BASE,
  groups: GROUPS,
  areas: AREAS,
  overviewCount: OVERVIEW_COUNT,
});

/** The language shown last, so that a page opens in it before the account is known. */
const LANGUAGE_KEY = "custoshome:language";

interface Me {
  id: string;
  readonly locale?: string | null;
  name: string;
  email: string;
  readonly admin: boolean;
  /** The Workbench has an area for them. */
  readonly manages: boolean;
  readonly picture?: string | null;
}

/** The person signed in, for the account menu of the AppBar; "My account" tells of a new name or picture. */
function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  const change = useCallback((to: Partial<Me>) => {
    setMe((old) => old && { ...old, ...to });
  }, []);
  useEffect(() => {
    const read = async <T,>(url: string) => {
      const answer = await fetch(url, { credentials: "same-origin" });
      return answer.ok ? ((await answer.json()) as T) : null;
    };
    void (async () => {
      setMe(await read<Me>("/api/me"));
      const own = await read<{ picture?: string | null }>("/api/account");
      if (own?.picture) change({ picture: own.picture });
    })().catch(() => undefined);
  }, [change]);
  return [me, change] as const;
}

// One client each for the whole page, so nothing is loaded twice.
const look = lookApi();
const installation = languageApi();
const views = viewApi();
const designsClient = designsApi();

function RegionArea({ texts }: { readonly texts: Texts }) {
  const client = useMemo(() => regionApi("/api/workbench", texts.language), [texts.language]);
  return <RegionPage state={useRegion(client)} texts={texts} />;
}

function LanguagesArea({ texts }: { readonly texts: Texts }) {
  const client = useMemo(() => languagesApi("/api/workbench", texts.language), [texts.language]);
  return <LanguagesPage state={useLanguages(client)} texts={texts} />;
}

/** Signs out through the server's page: a form POST, as the sign-out button there does. */
function signOut() {
  const form = document.createElement("form");
  form.method = "post";
  form.action = "/signout";
  document.body.append(form);
  form.submit();
}

export function App({ reachability }: { readonly reachability: Reachability }) {
  const at = useWhere();
  // "My account" is a window: below it stays the page the person came from.
  const below = usePageBelow(router, isAccountPage, APPROVALS_BASE);
  const where = { ...below, hash: below.covered ? "" : at.hash };
  const [me, changeMe] = useMe();
  const design = useLook(look);
  const { look: allowed } = useLanguage(installation);
  // The language of My account, else that of the installation; until both are known the one this browser last showed.
  const chosen =
    me?.locale ||
    (me && allowed?.language) ||
    window.localStorage.getItem(LANGUAGE_KEY) ||
    navigator.language;
  const language = chosen.toLowerCase().startsWith("de") ? "de" : "en";
  useEffect(() => {
    if (me && (me.locale || allowed)) window.localStorage.setItem(LANGUAGE_KEY, language);
  }, [me, allowed, language]);
  const texts = useMemo(() => createTexts(language, TEXTS), [language]);
  const t = texts.t;
  const frame = useFrame(fetchFrame());
  // What waits for a yes follows by itself, on every page.
  const waiting = useWaitingApprovals();
  const overview = useOverview(overviewApi(), true, { reachability });
  const view = useView(views, areas);
  const designs = useDesigns(designsClient);
  const location = parseLocation(areas, where.pathname, where.search);
  const { area } = location;
  const packages = usePackages({ visible: area === "packages" || area === "connections" });
  // The navigation lists the packages below "Connections" on every page, so the connections always load.
  const connections = useConnections(packages);
  // After an install, update or removal it loads again, so that
  // "New connection" offers the new package without reloading the page.
  const installed = packages.answer?.installed.map((p) => `${p.id}@${p.version}`).join(" ");
  const listedFor = useRef<string | undefined>(undefined);
  const reloadConnections = connections.reload;
  useEffect(() => {
    if (installed === undefined || installed === listedFor.current) return;
    const first = listedFor.current === undefined;
    listedFor.current = installed;
    if (!first) void reloadConnections();
  }, [installed, reloadConnections]);
  const assistants = useAiAssistants({ texts, enabled: area === "ai-assistants" });
  // The caller a link to Calls asks for (`callsOfHref`).
  const caller = new URLSearchParams(where.search).get("who");
  const calls = useCalls({ visible: area === "calls" || area === "call-log" });
  const log = useLog({ visible: area === "log" });
  // The outcome a link to Calls asks for, from the card "Failed calls" of the overview.
  const callsResult = new URLSearchParams(where.search).get("result");
  // The API keys of CustosHome, for admins; a user's page names those the person is responsible for.
  const apiKeys = useApiKeys({
    visible: area === "api-keys" || area === "users" || area === "log",
  });
  // What each AI assistant and API key may do, from the one table of rights.
  const rights = useRights({ enabled: area === "ai-assistants" || area === "api-keys" });
  // Every tool, as the REST API describes it for the person signed in (basis-app ADR 0005).
  const tools = useTools({ language, visible: area === "tools" });
  // "Test" on the page of a connection, always as oneself: "View as" belongs to the area Tools.
  const ownTools = useTools({ language, visible: area === "connections" });
  // What CustosHome found stands at the bottom of the overview (ADR 0002); the window over it sets findings up.
  const found = useFound(area === "overview");
  const [setup, setSetup] = useState<SetupQueue | null>(null);
  // The package page knows only packages of a fetched catalogue, so the official catalogue is fetched once when the
  // area opens, not only by the button "Fetch catalogue". Quietly: the button spins only for who pressed it.
  const fetched = useRef(false);
  useEffect(() => {
    if (area !== "packages" || fetched.current || !packages.answer || packages.catalogues) return;
    fetched.current = true;
    void packages.fetchCatalogues(false, { quiet: true });
  }, [area, packages]);
  const narrow = useNarrow(PHONE_UP_TO);
  const href = (to: string, entry?: string) => areas.href(to, entry);
  const account = accountAt(at.pathname);
  const mine = myAreaAt(where.pathname);
  const approvals = useApprovals({
    texts,
    visible: mine?.view === "approvals",
    narrow,
    entry: mine?.view === "approvals" ? mine.entry : undefined,
    hash: where.hash.slice(1),
    open: openApproval,
  });
  const myCallsTexts = useMemo(() => createTexts(language, MY_CALLS_TEXTS), [language]);
  const myCalls = useMyCalls(myCallsTexts, mine?.view === "calls");
  const usersClient = useMemo(() => usersApi(), []);
  const users = useUsers(usersClient);
  // The log knows accounts by their id.
  const nameOf = (id: string) =>
    users.list?.find((u) => u.id === id)?.name ??
    apiKeys.keys?.find((k) => `key:${k.id}` === id)?.name ??
    id;
  const mayManage = (path: string) => frame.managed === null || !!frame.managed?.includes(path);
  const search = useWorkbenchSearch({ areas, texts, managed: frame.managed ?? null });
  // The two windows of the menu under the name.
  const [opened, setOpened] = useState<"report" | "about" | null>(null);
  useEffect(() => trail.visit(where.pathname), [where.pathname]);
  const myRow = users.list?.find((u) => u.id === me?.id);

  const mineName =
    mine?.view === "calls"
      ? myCallsTexts.t("workbench.calls.title")
      : t("workbench.area.approvals.name");

  // The settings of the call log were a page of "Calls"; old links lead to their own area.
  const redirect =
    area === "calls" && location.id === "settings" ? href("call-log") : location.redirect;
  useEffect(() => {
    if (redirect) go(redirect, true);
  }, [redirect]);
  useEffect(() => {
    document.documentElement.lang = language;
    const name = account
      ? t("workbench.account.title")
      : mine
        ? mineName
        : areas.get(area)
          ? t(`workbench.area.${area}.name`)
          : t("workbench.name");
    // Like a mail program: what waits for a yes stands first, so that it shows in a narrow tab too.
    document.title = `${waiting ? `(${waiting}) ` : ""}${name} · ${t("custoshome.name")}`;
  }, [account, mine, mineName, area, language, t, waiting, where.pathname]);

  const content = (current: string, entry: string | undefined): AreaContent | null => {
    const cur = entry === undefined ? {} : { current: entry };
    const at = entry === undefined ? {} : { id: entry };
    // These pages of `@basis-app/workbench` bring no title of their own.
    const titled = (page: ReactNode) => (
      <>
        <PageHead title={t(`workbench.area.${current}.name`)} texts={texts} narrow={narrow} />
        {page}
      </>
    );
    switch (current) {
      case "overview":
        return {
          list: (
            <>
              <Overview state={overview} texts={texts} />
              <FoundSection
                found={found}
                language={language}
                onSetup={(items) => setSetup({ items, index: 0 })}
              />
            </>
          ),
        };
      case "customise":
        return {
          page: (
            <CustomisePage view={view} areas={areas} texts={texts} managed={frame.managed ?? []} />
          ),
        };
      case "region":
        return { page: titled(<RegionArea texts={texts} />) };
      case "languages":
        return { page: titled(<LanguagesArea texts={texts} />) };
      case "designs":
        return {
          list: titled(
            <DesignList
              state={designs}
              texts={texts}
              open={entry}
              href={(id) => href("designs", id)}
            />,
          ),
          page: entry ? (
            <DesignEditor
              state={designs}
              id={entry}
              texts={texts}
              appName={t("custoshome.name")}
              restore={() => void design.reload()}
              go={(id) => go(href("designs", id ?? undefined))}
            />
          ) : undefined,
        };
      case "packages":
        return {
          list: (
            <PackageList
              view={packages}
              texts={texts}
              connections={connections.answer}
              {...cur}
              hrefOf={(p) => href("packages", p)}
            />
          ),
          page: (
            <PackagePage
              view={packages}
              texts={texts}
              {...at}
              narrow={narrow}
              hrefOf={(p) => href("packages", p)}
              connectionHref={(e, q) => href("connections", e) + (q ?? "")}
              cataloguePageHref={cataloguePage}
            />
          ),
        };
      case "connections":
        return {
          list: (
            <ConnectionList
              connections={connections}
              texts={texts}
              {...cur}
              hrefOf={(e) => href("connections", e)}
              only={connectionPresetOf(where.search)?.package}
            />
          ),
          page: (
            <ConnectionPage
              view={packages}
              connections={connections}
              texts={texts}
              entry={entry}
              narrow={narrow}
              hrefOf={(e) => href("connections", e)}
              packageHref={(p) => href("packages", p)}
              tools={ownTools}
              go={(to) => go(to)}
              preset={connectionPresetOf(where.search)}
            />
          ),
        };
      case "tools":
        return {
          list: (
            <ToolList
              view={tools}
              texts={texts}
              {...cur}
              hrefOf={(e) => href("tools", e)}
              {...(me ? { me: me.id } : {})}
            />
          ),
          page: (
            <ToolPage
              view={tools}
              texts={texts}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              {...(mayManage("api-keys") ? { keysHref: href("api-keys") } : {})}
            />
          ),
        };
      case "users":
        return {
          list: (
            <UserList
              texts={texts}
              users={users}
              {...cur}
              {...(me ? { me: me.id } : {})}
              hrefOf={(e) => href("users", e)}
            />
          ),
          page:
            entry === "new" ? (
              <NewUser
                texts={texts}
                users={users}
                narrow={narrow}
                hrefOf={(e) => href("users", e)}
                onClose={() => go(href("users"))}
              />
            ) : entry && isSystemEntry(entry) ? (
              <ServiceAccountDetail texts={texts} users={users} entry={entry} narrow={narrow} />
            ) : entry ? (
              <UserDetail
                texts={texts}
                users={users}
                id={entry}
                areas={areas}
                {...(me ? { me: me.id } : {})}
                viewerManagesAll={myRow ? managesAll(myRow) : false}
                narrow={narrow}
                onRemoved={() => go(href("users"))}
                apiKeys={{ keys: apiKeys.keys, hrefOf: (id) => href("api-keys", id) }}
              />
            ) : (
              <UsersLead texts={texts} narrow={narrow} />
            ),
        };
      case "rights":
        return {
          page: (
            <RightsPage
              texts={texts}
              narrow={narrow}
              packageHref={(p) => (OWN_ROWS.has(p) ? null : href("packages", p))}
            />
          ),
        };
      case "ai-assistants":
        return {
          // Three columns like Users (basis-app #324): the help and the approved ones in the middle.
          list: (
            <AiAssistantList
              view={assistants}
              rights={rights}
              texts={texts}
              {...cur}
              hrefOf={(e) => href("ai-assistants", e)}
            />
          ),
          page: (
            <AiAssistantPage
              view={assistants}
              texts={texts}
              app={t("custoshome.name")}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              rightsHref={href("rights")}
              rights={rights}
              callsHref={(a) => callsOfHref(href("calls"), "assistant", a.id)}
              hrefOf={(e) => href("ai-assistants", e)}
              go={(to) => go(to)}
            />
          ),
        };
      case "api-keys":
        return {
          list: (
            <ApiKeyList
              view={apiKeys}
              texts={texts}
              rights={rights}
              {...cur}
              hrefOf={(e) => href("api-keys", e)}
            />
          ),
          page: (
            <ApiKeyPage
              view={apiKeys}
              texts={texts}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              here={href("api-keys", entry)}
              rights={rights}
              rightsHref={href("rights")}
              callsHref={(k) => callsOfHref(href("calls"), "key", k.id)}
              hrefOf={(e) => href("api-keys", e)}
              go={(to) => go(to)}
            />
          ),
        };
      case "calls":
        // Like the network panel of a browser (basis-app #322).
        return {
          list: (
            <CallList
              view={calls}
              texts={texts}
              {...cur}
              hrefOf={(e) => href("calls", e)}
              {...(caller ? { who: caller } : {})}
              {...(callsResult ? { result: callsResult } : {})}
            />
          ),
          page: (
            <CallPage
              view={calls}
              texts={texts}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              rightsHref={href("rights")}
              logHref={href("call-log")}
              connectionHref={(p, c) => (c ? href("connections", `${p}:${c}`) : null)}
              hrefOf={(e) => href("calls", e)}
              rightsApi="/api/rights"
            />
          ),
        };
      case "call-log":
        return {
          page: (
            <CallsSettingsPage view={calls} texts={texts} narrow={narrow} here={href("call-log")} />
          ),
        };
      case "logging":
        return {
          page: (
            <LoggingPage
              texts={texts}
              narrow={narrow}
              {...(mayManage("log") ? { logHref: href("log") } : {})}
            />
          ),
        };
      case "log":
        return {
          list: (
            <LogList
              log={log}
              texts={texts}
              {...cur}
              hrefOf={(id) => href("log", id)}
              nameOf={nameOf}
            />
          ),
          page: (
            <LogDetail
              log={log}
              texts={texts}
              {...at}
              narrow={narrow}
              nameOf={nameOf}
              {...(mayManage("logging") ? { settingsHref: href("logging") } : {})}
            />
          ),
        };
      case "errors":
        return errorsArea({
          texts,
          entry,
          narrow,
          app: { name: t("custoshome.name"), version: VERSION, repository: REPOSITORY },
          hrefOf: (id) => href("errors", id),
          onRemoved: () => go(href("errors")),
          nameOf,
        });
      case "health":
        return { page: <HealthPage texts={texts} narrow={narrow} /> };
      case "maintenance-mode":
        return { page: <MaintenancePage texts={texts} narrow={narrow} /> };
      case "backup":
        return {
          page: <Backup texts={texts} narrow={narrow} emergencySheetHref={href("encryption")} />,
        };
      case "encryption":
        return {
          page: (
            <EncryptionPage
              texts={texts}
              narrow={narrow}
              here={href("encryption")}
              backupHref={href("backup")}
            />
          ),
        };
      case "versions":
        return { page: <VersionsPage texts={texts} narrow={narrow} /> };
      default:
        return null;
    }
  };

  return (
    <div className="ch">
      <ConnectionBar
        reachability={reachability}
        appName={t("custoshome.name")}
        texts={language === "de" ? CONNECTION_BAR_TEXTS_DE : CONNECTION_BAR_TEXTS_EN}
      />
      {me && (
        <MaintenanceBar
          admin={me.admin}
          href={`${WORKBENCH_BASE}/maintenance-mode`}
          reachability={reachability}
          texts={language === "de" ? MAINTENANCE_BAR_TEXTS_DE : MAINTENANCE_BAR_TEXTS_EN}
          onSignedOut={() => {
            window.location.assign("/signin");
          }}
        />
      )}
      <AppBar
        brand={
          <BrandMark
            brand={design.look?.brand}
            name={t("custoshome.name")}
            symbol={<img src={logoMark} alt="" width={28} height={28} />}
          />
        }
        home={me?.manages ? WORKBENCH_BASE : APPROVALS_BASE}
        appName={t("custoshome.name")}
        areas={[
          {
            id: "my-area",
            // What waits shows in the Workbench too, where the list itself is out of sight.
            label: `${t("custoshome.my-area")}${waiting && !mine ? ` (${waiting})` : ""}`,
            href: APPROVALS_BASE,
          },
          ...(me?.manages
            ? [{ id: "workbench", label: t("workbench.name"), href: WORKBENCH_BASE }]
            : []),
        ]}
        current={mine ? "my-area" : "workbench"}
        {...(mine || !me?.manages ? {} : { search })}
        {...(me
          ? {
              account: {
                name: me.name,
                id: me.id,
                picture: me.picture ?? null,
                detail: me.email,
                accountHref: ACCOUNT_BASE,
                // Reports arrive in the area "Reported errors".
                report: { onSelect: () => setOpened("report") },
                about: { onSelect: () => setOpened("about") },
                signOut,
              },
            }
          : {})}
        texts={language === "de" ? APP_BAR_TEXTS_DE : APP_BAR_TEXTS_EN}
      />
      {setup && (
        <SetupWindow
          queue={setup}
          setQueue={setSetup}
          found={found}
          view={packages}
          connections={connections}
          texts={texts}
          language={language}
          onOpen={(entry) => go(href("connections", entry))}
        />
      )}
      {opened === "report" && (
        <ReportDialog texts={texts} details={reportDetails} onClose={() => setOpened(null)} />
      )}
      {opened === "about" && (
        <AboutDialog
          texts={texts}
          app={aboutApp(language)}
          logo={logoMark}
          onClose={() => setOpened(null)}
        />
      )}
      {/* Signing in again, also on the pages outside the Workbench: My account and the approvals. */}
      <ConfirmIdentity texts={language === "de" ? IDENTITY_TEXTS_DE : IDENTITY_TEXTS_EN} />
      <main className="ch-main">
        {mine ? (
          <WorkArea
            name={mineName}
            texts={texts}
            home={mine.view === "calls" ? MY_CALLS_BASE : APPROVALS_BASE}
            open={mine.entry}
            place="my-area"
            storagePrefix="custoshome:"
            support={SUPPORT_URL}
            views={
              <SideNav
                // Two entries need no search: the style sheet hides its field.
                texts={{ label: t("custoshome.my-area"), search: "", nothing: "" }}
                current={mine.view}
                groups={[
                  {
                    items: [
                      {
                        id: "approvals",
                        label: t("workbench.area.approvals.name"),
                        href: APPROVALS_BASE,
                        ...(waiting ? { count: waiting, countKind: "waiting" } : {}),
                      },
                      {
                        id: "calls",
                        label: myCallsTexts.t("workbench.calls.title"),
                        href: MY_CALLS_BASE,
                      },
                    ],
                  },
                ]}
              />
            }
            list={
              mine.view === "calls" ? (
                <CallList
                  view={myCalls.list}
                  texts={myCallsTexts}
                  {...(mine.entry === undefined ? {} : { current: mine.entry })}
                  hrefOf={myCallHref}
                />
              ) : (
                <ApprovalList
                  view={approvals}
                  texts={texts}
                  {...(mine.entry === undefined ? {} : { current: mine.entry })}
                  hrefOf={approvalHref}
                  notificationsHref={accountHref("notifications")}
                />
              )
            }
            page={
              mine.view === "calls" ? (
                <MyCallPage
                  key={mine.entry}
                  view={myCalls}
                  texts={myCallsTexts}
                  {...(mine.entry === undefined ? {} : { entry: mine.entry })}
                  narrow={narrow}
                />
              ) : (
                <ApprovalPage
                  view={approvals}
                  texts={texts}
                  {...(mine.entry === undefined ? {} : { entry: mine.entry })}
                  narrow={narrow}
                  over={t("custoshome.my-area")}
                  open={openApproval}
                />
              )
            }
          />
        ) : (
          <Workbench
            areas={areas}
            texts={texts}
            location={location}
            frame={frame}
            notices={overview.notices}
            shown={view.shown}
            navNote={<HiddenNote view={view} areas={areas} texts={texts} managed={frame.managed} />}
            content={content}
            parts={{
              connections: connectionParts(
                connections.answer,
                texts,
                (e) => href("connections", e),
                area === "connections"
                  ? { entry: location.id, only: connectionPresetOf(where.search)?.package }
                  : {},
              ),
            }}
            storagePrefix="custoshome:"
          />
        )}
      </main>
      {account && (
        <MyAccountDialog
          texts={texts}
          {...(account.group ? { section: account.group } : {})}
          {...(account.item ? { item: account.item } : {})}
          hrefOf={accountHref}
          onSection={(group, item) => {
            go(accountHref(group, item));
          }}
          onClose={() => {
            go(below.path);
          }}
          onAccount={({ account: { name, email, locale }, picture }) => {
            changeMe({ name, email, locale, picture: picture ?? null });
          }}
          {...(me?.manages ? { apiDocs: `${WORKBENCH_BASE}/tools` } : {})}
          sections={[
            {
              id: "notifications",
              title: t("workbench.approvals.push"),
              icon: "activity",
              content: <Notifications texts={texts} />,
            },
          ]}
          {...(allowed ? { languages: allowed.allowed.map((l) => l.code) } : {})}
          display={<MyDesign look={design.look} choose={design.choose} texts={texts} />}
          about={aboutApp(language)}
          storagePrefix="custoshome:"
        />
      )}
      {/* The Workbench brings its own. */}
      {mine && <Questions texts={language === "de" ? QUESTION_TEXTS_DE : QUESTION_TEXTS_EN} />}
    </div>
  );
}
