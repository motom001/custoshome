/**
 * The Workbench of CustosHome: the overview, packages (one per system of the home) and the rights matrix
 * (connections in the columns, systems with their groups and tools in the rows).
 */
import { useEffect, useMemo } from "react";
import {
  Overview,
  PHONE_UP_TO,
  PackageList,
  PackagePage,
  RightsPage,
  Workbench,
  createAreaList,
  createTexts,
  fetchFrame,
  overviewApi,
  parseLocation,
  useFrame,
  useNarrow,
  useOverview,
  usePackages,
  type AreaContent,
} from "@basis-app/workbench";
import { AREAS, GROUPS, WORKBENCH_BASE } from "../../src/areas.ts";
import { FoundPage } from "./FoundPage.tsx";
import { go, useWhere } from "./router.ts";

const TEXTS = {
  en: {
    "custoshome.name": "CustosHome",
    "custoshome.bar.account": "Account",
    "custoshome.bar.label": "CustosHome",
    "workbench.area.found.name": "Found",
    "workbench.area.found.when": "see what CustosHome found in your home and which package fits",
    "custoshome.kind.discovery": "How CustosHome recognises it",
    "workbench.area.packages.name": "Systems",
    "workbench.area.packages.when": "connect a system of your home: Docker, the network, the NAS …",
    "custoshome.kind.mcpUpstream": "Pass-through to an MCP server",
  },
  de: {
    "custoshome.name": "CustosHome",
    "custoshome.bar.account": "Konto",
    "custoshome.bar.label": "CustosHome",
    "workbench.area.found.name": "Gefunden",
    "workbench.area.found.when":
      "sehen, was CustosHome in deinem Zuhause gefunden hat und welches Paket passt",
    "custoshome.kind.discovery": "Woran CustosHome es erkennt",
    "custoshome.kind.mcpUpstream": "Durchreichen an einen MCP-Server",
    "workbench.area.packages.name": "Systeme",
    "workbench.area.packages.when":
      "ein System deines Zuhauses anbinden: Docker, das Netzwerk, das NAS …",
  },
};

const areas = createAreaList({ base: WORKBENCH_BASE, groups: GROUPS, areas: AREAS });

export function App() {
  const where = useWhere();
  const language = navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
  const texts = useMemo(() => createTexts(language, TEXTS), [language]);
  const t = texts.t;
  const frame = useFrame(fetchFrame());
  const overview = useOverview(overviewApi());
  const location = parseLocation(areas, where.pathname, where.search);
  const { area } = location;
  const packages = usePackages({ visible: area === "packages" });
  const narrow = useNarrow(PHONE_UP_TO);
  const href = (to: string, entry?: string) => areas.href(to, entry);

  useEffect(() => {
    if (location.redirect) go(location.redirect, true);
  }, [location.redirect]);
  useEffect(() => {
    document.documentElement.lang = language;
    const name = areas.get(area) ? t(`workbench.area.${area}.name`) : t("workbench.name");
    document.title = `${name} · ${t("custoshome.name")}`;
  }, [area, language, t]);

  const content = (current: string, entry: string | undefined): AreaContent | null => {
    const cur = entry === undefined ? {} : { current: entry };
    const at = entry === undefined ? {} : { id: entry };
    switch (current) {
      case "overview":
        return { list: <Overview state={overview} texts={texts} /> };
      case "packages":
        return {
          list: (
            <PackageList
              view={packages}
              texts={texts}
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
            />
          ),
        };
      case "found":
        return {
          page: (
            <FoundPage
              texts={texts}
              language={language}
              narrow={narrow}
              hrefOf={(p) => href("packages", p)}
            />
          ),
        };
      case "rights":
        return { page: <RightsPage texts={texts} narrow={narrow} /> };
      default:
        return null;
    }
  };

  return (
    <div className="ch">
      <header className="ch-bar">
        <a className="ch-bar__name" href={WORKBENCH_BASE}>
          {t("custoshome.name")}
        </a>
        <nav className="ch-bar__links" aria-label={t("custoshome.bar.label")}>
          <a href="/account">{t("custoshome.bar.account")}</a>
        </nav>
      </header>
      <main className="ch-main">
        <Workbench
          areas={areas}
          texts={texts}
          location={location}
          frame={frame}
          notices={overview.notices}
          content={content}
          storagePrefix="custoshome:"
        />
      </main>
    </div>
  );
}
