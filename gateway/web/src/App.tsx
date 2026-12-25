/**
 * The Workbench of CustosHome: the overview, packages (one per system of the home), connections (one per device or
 * host of a package, basis-app ADR 0004), the read rules (basis-app ADR 0003) and the rights matrix
 * (connections in the columns, systems with their groups and tools in the rows), and the users with the system
 * accounts of the packages (#85).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { APP_BAR_TEXTS_DE, APP_BAR_TEXTS_EN, AppBar } from "@basis-app/ui";
import {
  AiAssistantList,
  ApiKeyList,
  ApiKeyPage,
  CallList,
  CallPage,
  useCalls,
  AiAssistantPage,
  useAiAssistants,
  useApiKeys,
  BrandMark,
  ConnectionList,
  ConnectionPage,
  connectionPresetOf,
  MyAccount,
  NewUser,
  Overview,
  PHONE_UP_TO,
  PackageList,
  PackagePage,
  ReadRulesPage,
  RightsPage,
  ServiceAccountDetail,
  SignInProtection,
  ToolList,
  ToolPage,
  UserDetail,
  UserList,
  UsersLead,
  VersionsPage,
  WebAccessSetting,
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
import { ACCOUNT_BASE, AREAS, GROUPS, OVERVIEW_COUNT, WORKBENCH_BASE } from "../../src/areas.ts";
import { FoundSection, SetupBar, useFound, useSetup } from "./Found.tsx";
import { go, useWhere } from "./router.ts";

const TEXTS = {
  en: {
    "custoshome.name": "CustosHome",
    "custoshome.kind.discovery": "How CustosHome recognises it",
    "custoshome.kind.home": "Answers in the shared language of smart homes",
    "workbench.area.packages.name": "Packages",
    "workbench.area.packages.when": "connect a system of your home: Docker, the network, the NAS …",
    "custoshome.kind.mcpUpstream": "Pass-through to an MCP server",
    "custoshome.back": "Back to the Workbench",
    "workbench.area.versions.name": "Versions",
    "workbench.area.versions.when": "see which version runs and whether a newer one is out",
  },
  de: {
    "custoshome.name": "CustosHome",
    "custoshome.kind.discovery": "Woran CustosHome es erkennt",
    "custoshome.kind.home": "Antwortet in der gemeinsamen Sprache der Smart Homes",
    "custoshome.kind.mcpUpstream": "Durchreichen an einen MCP-Server",
    "workbench.area.packages.name": "Pakete",
    "workbench.area.packages.when":
      "ein System deines Zuhauses anbinden: Docker, das Netzwerk, das NAS …",
    "custoshome.back": "Zurück zur Werkbank",
    "workbench.area.versions.name": "Versionen",
    "workbench.area.versions.when": "sehen, welche Version läuft und ob es eine neuere gibt",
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

export function App() {
  const where = useWhere();
  const language = navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
  const texts = useMemo(() => createTexts(language, TEXTS), [language]);
  const t = texts.t;
  const frame = useFrame(fetchFrame());
  const overview = useOverview(overviewApi());
  const location = parseLocation(areas, where.pathname, where.search);
  const { area } = location;
  const packages = usePackages({ visible: area === "packages" || area === "connections" });
  // Also on Packages: the count of connections per package ("used 3×").
  const connections = useConnections(packages, area === "packages" || area === "connections");
  // The list loads when one of the two areas opens. After an install, update or removal it loads again, so that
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
  const calls = useCalls({ visible: area === "calls" });
  // Every API key of every account, for admins (basis-app #319).
  const apiKeys = useApiKeys({ visible: area === "api-keys" });
  // Every tool, as the REST API describes it for the person signed in (basis-app ADR 0005).
  const tools = useTools({ language, visible: area === "tools" });
  // What CustosHome found stands at the bottom of the overview (ADR 0002); while findings are being set up, it stays
  // loaded, so the bar above the Workbench can lead to the next one from the connection form.
  const [setupOpen, setSetupOpen] = useState(false);
  const found = useFound(area === "overview" || setupOpen);
  const setup = useSetup(found, language, go);
  useEffect(() => setSetupOpen(setup.queue !== null), [setup.queue]);
  // The package page knows only packages of a fetched catalogue, so the official catalogue is fetched once when the
  // area opens, not only by the button "Fetch catalogue".
  const fetched = useRef(false);
  useEffect(() => {
    if (area !== "packages" || fetched.current || !packages.answer || packages.catalogues) return;
    fetched.current = true;
    void packages.fetchCatalogues(false);
  }, [area, packages]);
  const narrow = useNarrow(PHONE_UP_TO);
  const href = (to: string, entry?: string) => areas.href(to, entry);
  const me = useMe();
  const account = accountAt(where.pathname);
  const usersClient = useMemo(() => usersApi(), []);
  const users = useUsers(usersClient);
  const myRow = users.list?.find((u) => u.id === me?.id);

  useEffect(() => {
    if (location.redirect) go(location.redirect, true);
  }, [location.redirect]);
  useEffect(() => {
    document.documentElement.lang = language;
    const name = account
      ? t("workbench.account.title")
      : areas.get(area)
        ? t(`workbench.area.${area}.name`)
        : t("workbench.name");
    document.title = `${name} · ${t("custoshome.name")}`;
  }, [account, area, language, t]);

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
              go={(to) => go(to)}
              preset={connectionPresetOf(where.search)}
            />
          ),
        };
      case "read-rules":
        return {
          page: (
            <ReadRulesPage
              texts={texts}
              narrow={narrow}
              packageHref={(system) => (system === "custoshome" ? null : href("packages", system))}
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
              // Sign-in protection for everyone (no passkeys in CustosHome yet) and "local network only".
              <UsersLead texts={texts} narrow={narrow}>
                <SignInProtection texts={texts} />
                <WebAccessSetting texts={texts} />
              </UsersLead>
            ),
        };
      case "rights":
        return { page: <RightsPage texts={texts} narrow={narrow} /> };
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
              hrefOf={(e) => href("ai-assistants", e)}
              go={(to) => go(to)}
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
              settings
            />
          ),
          page: (
            <CallPage
              view={calls}
              texts={texts}
              {...(entry === undefined ? {} : { entry })}
              narrow={narrow}
              rightsHref={href("rights")}
              hrefOf={(e) => href("calls", e)}
              rightsApi="/api/rights"
              readRulesHref={href("read-rules")}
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
        {account ? (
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
            storagePrefix="custoshome:"
          />
        )}
      </main>
    </div>
  );
}
