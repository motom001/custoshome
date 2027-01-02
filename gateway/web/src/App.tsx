/**
 * The Workbench of CustosHome: the overview, packages (one per system of the home), connections (one per device or
 * host of a package, basis-app ADR 0004), the read rules (basis-app ADR 0003) and the rights matrix
 * (connections in the columns, systems with their groups and tools in the rows), and the users with the system
 * accounts of the packages (#85).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  APP_BAR_TEXTS_DE,
  APP_BAR_TEXTS_EN,
  AppBar,
  CONNECTION_BAR_TEXTS_DE,
  CONNECTION_BAR_TEXTS_EN,
  ConnectionBar,
  MAINTENANCE_BAR_TEXTS_DE,
  MAINTENANCE_BAR_TEXTS_EN,
  MaintenanceBar,
  type Reachability,
} from "@basis-app/ui";
import {
  AiAssistantList,
  callsOfHref,
  ApiKeyList,
  ApiKeyPage,
  CallList,
  CallPage,
  CallsSettingsPage,
  useCalls,
  AiAssistantPage,
  useAiAssistants,
  useApiKeys,
  MaintenancePage,
  BrandMark,
  ConnectionList,
  ConnectionPage,
  connectionParts,
  connectionPresetOf,
  MyAccount,
  NewUser,
  Overview,
  PHONE_UP_TO,
  PackageList,
  PackagePage,
  RightsPage,
  ServiceAccountDetail,
  SignInProtection,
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
  parseLocation,
  useFrame,
  useNarrow,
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
  OVERVIEW_COUNT,
  WORKBENCH_BASE,
} from "../../src/areas.ts";
import { ApprovalList } from "./ApprovalList.tsx";
import { ApprovalPage } from "./ApprovalPage.tsx";
import { Backup } from "./Backup.tsx";
import { EncryptionPage } from "./EncryptionPage.tsx";
import { Notifications } from "./Notifications.tsx";
import { useApprovals } from "./useApprovals.ts";
import { FoundSection, SetupBar, useFound, useSetup } from "./Found.tsx";
import { go, useWhere } from "./router.ts";
import { useWaitingApprovals } from "./waiting.ts";

const TEXTS = {
  en: {
    "custoshome.name": "CustosHome",
    // No title: Approvals stands right below the overview.
    "workbench.group.first": "",
    "custoshome.kind.discovery": "How CustosHome recognises it",
    "custoshome.kind.fileStorage": "Files on servers",
    "custoshome.kind.home": "Answers in the shared language of smart homes",
    "custoshome.kind.service": "Says how its service is doing",
    "workbench.area.packages.name": "Packages",
    "workbench.area.packages.when": "connect a system of your home: Docker, the network, the NAS …",
    "custoshome.kind.mcpUpstream": "Pass-through to an MCP server",
    "custoshome.back": "Back to the Workbench",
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
    "custoshome.name": "CustosHome",
    "workbench.group.first": "",
    "custoshome.kind.discovery": "Woran CustosHome es erkennt",
    "custoshome.kind.fileStorage": "Dateien auf Servern",
    "custoshome.kind.home": "Antwortet in der gemeinsamen Sprache der Smart Homes",
    "custoshome.kind.service": "Sagt, wie es seinem Dienst geht",
    "custoshome.kind.mcpUpstream": "Durchreichen an einen MCP-Server",
    "workbench.area.packages.name": "Pakete",
    "workbench.area.packages.when":
      "ein System deines Zuhauses anbinden: Docker, das Netzwerk, das NAS …",
    "custoshome.back": "Zurück zur Werkbank",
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

/** What CustosHome does not serve yet: passkeys. */
const NOT_SERVED = ["passkeys"];

/** `/account/<group>/<item>` of "My account". */
function accountAt(pathname: string): { group?: string; item?: string } | null {
  if (pathname !== ACCOUNT_BASE && !pathname.startsWith(`${ACCOUNT_BASE}/`)) return null;
  const [group, item] = pathname.slice(ACCOUNT_BASE.length).split("/").filter(Boolean);
  return { ...(group ? { group } : {}), ...(item ? { item } : {}) };
}
const accountHref = (group: string, item?: string) =>
  `${ACCOUNT_BASE}/${group}${item ? `/${item}` : ""}`;

/** `/approvals/<id>`: the page for people without the Workbench, and the one notifications lead to. */
function approvalAt(pathname: string): { entry?: string } | null {
  if (pathname !== APPROVALS_BASE && !pathname.startsWith(`${APPROVALS_BASE}/`)) return null;
  const entry = pathname.slice(APPROVALS_BASE.length + 1);
  return entry ? { entry: decodeURIComponent(entry) } : {};
}

/** Rows of the rights that are CustosHome itself, not a package to open. */
const OWN_ROWS: ReadonlySet<string> = new Set(["custoshome", "home"]);

const areas = createAreaList({
  base: WORKBENCH_BASE,
  groups: GROUPS,
  areas: AREAS,
  overviewCount: OVERVIEW_COUNT,
});

interface Me {
  id: string;
  name: string;
  email: string;
  readonly admin: boolean;
}

/** The person signed in, for the account menu of the AppBar. */
function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    void fetch("/api/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<Me>) : null))
      .then(setMe, () => setMe(null));
  }, []);
  return me;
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
  const where = useWhere();
  const language = navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
  const texts = useMemo(() => createTexts(language, TEXTS), [language]);
  const t = texts.t;
  const loaded = useFrame(fetchFrame());
  // The count beside "Approvals" follows by itself; the others load when the page comes back or something changes.
  const waiting = useWaitingApprovals();
  const frame =
    waiting === null
      ? loaded
      : {
          ...loaded,
          counts: { ...loaded.counts, approvals: waiting > 0 ? { todo: waiting } : null },
        };
  const overview = useOverview(overviewApi(), true, { reachability });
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
  // The outcome a link to Calls asks for, from the card "Failed calls" of the overview.
  const callsResult = new URLSearchParams(where.search).get("result");
  // Every API key of every account, for admins (basis-app #319).
  const apiKeys = useApiKeys({ visible: area === "api-keys" });
  // Every tool, as the REST API describes it for the person signed in (basis-app ADR 0005).
  const toolsOf = (() => {
    const c = new URLSearchParams(where.search).get("connection");
    if (!c) return null;
    const [system = "", instance] = c.split("/");
    const pkg = connections.answer?.packages.find((p) => p.id === system);
    const at = pkg?.instances.find((i) => !instance || i.id === instance);
    return { system, ...(instance ? { instance } : {}), name: at?.name ?? system };
  })();
  const tools = useTools({ language, visible: area === "tools" });
  // What CustosHome found stands at the bottom of the overview (ADR 0002); while findings are being set up, it stays
  // loaded, so the bar above the Workbench can lead to the next one from the connection form.
  const [setupOpen, setSetupOpen] = useState(false);
  const found = useFound(area === "overview" || setupOpen);
  const setup = useSetup(found, language, go);
  useEffect(() => setSetupOpen(setup.queue !== null), [setup.queue]);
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
  const me = useMe();
  const account = accountAt(where.pathname);
  const alone = approvalAt(where.pathname);
  const inWorkbench = alone === null;
  const approvalHref = useCallback(
    (entry?: string) =>
      inWorkbench
        ? areas.href("approvals", entry)
        : `${APPROVALS_BASE}${entry ? `/${encodeURIComponent(entry)}` : ""}`,
    [inWorkbench],
  );
  const openApproval = useCallback(
    (id: string) => {
      go(approvalHref(id), true);
    },
    [approvalHref],
  );
  const onApprovals = alone !== null || (account === null && area === "approvals");
  const approvals = useApprovals({
    texts,
    visible: onApprovals,
    narrow,
    entry: alone ? alone.entry : onApprovals ? location.id : undefined,
    hash: where.hash.slice(1),
    open: openApproval,
  });
  const usersClient = useMemo(() => usersApi(), []);
  const users = useUsers(usersClient);
  const myRow = users.list?.find((u) => u.id === me?.id);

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
      : alone
        ? t("workbench.area.approvals.name")
        : areas.get(area)
          ? t(`workbench.area.${area}.name`)
          : t("workbench.name");
    // Like a mail program: what waits for a yes stands first, so that it shows in a narrow tab too.
    document.title = `${waiting ? `(${waiting}) ` : ""}${name} · ${t("custoshome.name")}`;
  }, [account, alone, area, language, t, waiting, where.pathname]);

  const content = (current: string, entry: string | undefined): AreaContent | null => {
    const cur = entry === undefined ? {} : { current: entry };
    const at = entry === undefined ? {} : { id: entry };
    switch (current) {
      case "overview":
        return {
          list: (
            <>
              <Overview state={overview} texts={texts} />
              <FoundSection
                found={found}
                language={language}
                pending={setup.pending}
                onSetup={setup.begin}
                onInstall={setup.install}
                onCancel={setup.cancel}
              />
            </>
          ),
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
              toolsHref={(p, i) => `${href("tools")}?connection=${i ? `${p}/${i}` : p}`}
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
              hrefOf={(e) => href("tools", e) + (toolsOf ? where.search : "")}
              {...(toolsOf ? { only: { ...toolsOf, allHref: href("tools", entry) } } : {})}
              {...(me ? { me: me.id } : {})}
            />
          ),
          page: (
            <ToolPage
              view={tools}
              texts={texts}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              keysHref={accountHref("interfaces", "keys")}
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
              />
            ) : (
              // Sign-in protection for everyone (no passkeys in CustosHome yet).
              <UsersLead texts={texts} narrow={narrow}>
                <SignInProtection texts={texts} />
              </UsersLead>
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
              rightsApi="/api/rights"
              callsHref={(a) => callsOfHref(href("calls"), "assistant", a.id)}
              hrefOf={(e) => href("ai-assistants", e)}
              go={(to) => go(to)}
            />
          ),
        };
      case "approvals":
        // Like Calls (#194): what waits, runs and is done in the middle, one request beside it.
        return {
          list: (
            <ApprovalList
              view={approvals}
              texts={texts}
              {...cur}
              hrefOf={approvalHref}
              notificationsHref={accountHref("notifications")}
            />
          ),
          page: (
            <ApprovalPage
              view={approvals}
              texts={texts}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              open={openApproval}
            />
          ),
        };
      case "api-keys":
        return {
          list: (
            <ApiKeyList view={apiKeys} texts={texts} {...cur} hrefOf={(e) => href("api-keys", e)} />
          ),
          page: (
            <ApiKeyPage
              view={apiKeys}
              texts={texts}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              accountHref={accountHref("interfaces", "keys")}
              here={href("api-keys", entry)}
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
            brand={undefined}
            name={t("custoshome.name")}
            symbol={<img src={logoMark} alt="" width={28} height={28} />}
          />
        }
        home={WORKBENCH_BASE}
        appName={t("custoshome.name")}
        areas={[{ id: "workbench", label: t("workbench.name"), href: WORKBENCH_BASE }]}
        current="workbench"
        {...(me
          ? {
              account: {
                name: me.name,
                detail: me.email,
                accountHref: ACCOUNT_BASE,
                signOut,
              },
            }
          : {})}
        texts={language === "de" ? APP_BAR_TEXTS_DE : APP_BAR_TEXTS_EN}
      />
      {setup.queue && !setup.pending && (
        <SetupBar
          language={language}
          name={setup.queue.name}
          index={setup.queue.index}
          total={setup.queue.keys.length}
          onNext={setup.next}
          onEnd={setup.end}
        />
      )}
      <main className="ch-main">
        {alone ? (
          <WorkArea
            name={t("workbench.area.approvals.name")}
            texts={texts}
            home={APPROVALS_BASE}
            open={alone.entry}
            place="approvals"
            storagePrefix="custoshome:"
            list={
              <ApprovalList
                view={approvals}
                texts={texts}
                {...(alone.entry === undefined ? {} : { current: alone.entry })}
                hrefOf={approvalHref}
                notificationsHref={accountHref("notifications")}
              />
            }
            page={
              <ApprovalPage
                view={approvals}
                texts={texts}
                {...alone}
                narrow={narrow}
                over={t("custoshome.name")}
                open={openApproval}
              />
            }
          />
        ) : account ? (
          <MyAccount
            texts={texts}
            {...(account.group ? { section: account.group } : {})}
            {...(account.item ? { item: account.item } : {})}
            hrefOf={accountHref}
            onSection={(group, item) => {
              go(accountHref(group, item));
            }}
            back={{ href: WORKBENCH_BASE, label: t("custoshome.back") }}
            hide={NOT_SERVED}
            apiDocs={`${WORKBENCH_BASE}/tools`}
            sections={[
              {
                id: "notifications",
                title: t("workbench.approvals.push"),
                icon: "activity",
                content: <Notifications texts={texts} />,
              },
            ]}
            storagePrefix="custoshome:"
          />
        ) : (
          <Workbench
            areas={areas}
            texts={texts}
            location={location}
            frame={frame}
            notices={overview.notices}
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
    </div>
  );
}
