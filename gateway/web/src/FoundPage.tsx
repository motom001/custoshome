/**
 * The page "Found" (ADR 0002): what the finders found in the home and which package fits. Only shows and links: the
 * install itself runs on the package's page, with its usual preview.
 */
import { useCallback, useEffect, useState } from "react";
import { Button, ButtonRow, Card, Notice, SectionTitle, Tag } from "@basis-app/ui";
import { PageHead, type Texts } from "@basis-app/workbench";
import type { DiscoveryView, Suggestion } from "../../src/found.ts";

const WORDS = {
  en: {
    title: "Found",
    lead: "What CustosHome found in your home, and which package fits it. Finding only reads: installing and entering access data stay with you.",
    again: "Look again",
    looking: "Looking …",
    searched: "Last looked",
    finders: "Finders",
    noFinder: "none yet: install Docker to start",
    suggested: "Suggested",
    nothingNew: "Nothing new. Install a finder or look again.",
    maybe: "Maybe",
    maybeLead: "Only hints (a port, the maker of a network card). Check yourself whether it fits.",
    unknown: "Unknown",
    unknownLead: "Findings no package of the catalogue knows: a reason for a new package.",
    known: "Already set up",
    hidden: "Hidden",
    install: "Install",
    open: "Open package",
    notNow: "Not now",
    showAgain: "Show again",
    sure: "sure",
    hint: "hint",
    installed: "installed",
    foundBy: "Found by",
    at: "at",
    enter: "Enter in the package's settings",
    copy: "Copy",
    copied: "Copied",
    afterInstall: "The address to enter shows here once the package is installed.",
    catalogue: "The catalogue cannot be read right now; only installed packages are matched.",
    failed: "did not answer",
    loadError: "Could not load the findings.",
  },
  de: {
    title: "Gefunden",
    lead: "Was CustosHome in deinem Zuhause gefunden hat, und welches Paket dazu passt. Finden ist nur Lesen: Installieren und Zugangsdaten eintragen bleiben bei dir.",
    again: "Erneut suchen",
    looking: "Sucht …",
    searched: "Zuletzt gesucht",
    finders: "Finder",
    noFinder: "noch keiner: installiere Docker, um zu beginnen",
    suggested: "Vorgeschlagen",
    nothingNew: "Nichts Neues. Installiere einen Finder oder suche erneut.",
    maybe: "Vielleicht",
    maybeLead:
      "Nur Hinweise (ein Port, der Hersteller einer Netzwerkkarte). Prüf selbst, ob es passt.",
    unknown: "Unbekannt",
    unknownLead: "Funde, die kein Paket im Katalog kennt: Anlass für ein neues Paket.",
    known: "Schon eingerichtet",
    hidden: "Ausgeblendet",
    install: "Installieren",
    open: "Paket öffnen",
    notNow: "Nicht jetzt",
    showAgain: "Wieder zeigen",
    sure: "sicher",
    hint: "Hinweis",
    installed: "installiert",
    foundBy: "Gefunden von",
    at: "bei",
    enter: "In den Einstellungen des Pakets eintragen",
    copy: "Kopieren",
    copied: "Kopiert",
    afterInstall: "Die Adresse zum Eintragen steht hier, sobald das Paket installiert ist.",
    catalogue: "Der Katalog ist gerade nicht lesbar; abgeglichen werden nur installierte Pakete.",
    failed: "hat nicht geantwortet",
    loadError: "Die Funde konnten nicht geladen werden.",
  },
};
type Words = (typeof WORDS)["en"];

async function call(path: string, init?: RequestInit): Promise<DiscoveryView> {
  const r = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
  });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as DiscoveryView;
}

export function FoundPage({
  texts,
  language,
  narrow,
  hrefOf,
}: {
  texts: Texts;
  language: "en" | "de";
  narrow: boolean;
  hrefOf: (packageId: string) => string;
}) {
  const w = WORDS[language];
  const [view, setView] = useState<DiscoveryView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async (again: boolean) => {
    setBusy(true);
    try {
      setView(await call(`/api/discovery${again ? "?again=1" : ""}`));
      setError(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => void load(false), [load]);

  const hide = async (key: string, hidden: boolean) => {
    try {
      setView(
        await call("/api/discovery/hidden", {
          method: "POST",
          body: JSON.stringify({ key, hidden }),
        }),
      );
    } catch {
      setError(true);
    }
  };

  const time = view
    ? new Date(view.searched).toLocaleString(language === "de" ? "de-DE" : "en-GB", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "";
  const finders = view?.finders.length
    ? view.finders.map((f) => (f.ok ? f.package : `${f.package} (${w.failed})`)).join(", ")
    : w.noFinder;

  return (
    <div className="ba-wb-page ch-found">
      <PageHead title={w.title} narrow={narrow} texts={texts}>
        {w.lead}
      </PageHead>
      <ButtonRow>
        <Button onClick={() => void load(true)} busy={busy} busyText={w.looking}>
          {w.again}
        </Button>
      </ButtonRow>
      {view && (
        <p className="ch-found__quiet">
          {w.searched}: {time} · {w.finders}: {finders}
        </p>
      )}
      {error && <Notice tone="bad">{w.loadError}</Notice>}
      {view && !view.catalogue.ok && <Notice tone="warn">{w.catalogue}</Notice>}

      {view && (
        <>
          <SectionTitle>
            {w.suggested} {view.suggested.length}
          </SectionTitle>
          {view.suggested.length === 0 && <p className="ch-found__quiet">{w.nothingNew}</p>}
          <div className="ch-found__grid">
            {view.suggested.map((s) => (
              <SuggestionCard
                key={s.key}
                s={s}
                w={w}
                href={hrefOf(s.package)}
                onHide={() => void hide(s.key, true)}
              />
            ))}
          </div>

          {view.maybe.length > 0 && (
            <>
              <SectionTitle>{w.maybe}</SectionTitle>
              <p className="ch-found__quiet">{w.maybeLead}</p>
              <div className="ch-found__grid">
                {view.maybe.map((s) => (
                  <SuggestionCard
                    key={s.key}
                    s={s}
                    w={w}
                    href={hrefOf(s.package)}
                    onHide={() => void hide(s.key, true)}
                  />
                ))}
              </div>
            </>
          )}

          {view.unknown.length > 0 && (
            <>
              <SectionTitle>{w.unknown}</SectionTitle>
              <p className="ch-found__quiet">{w.unknownLead}</p>
              <ul className="ch-found__list">
                {view.unknown.map((u) => (
                  <li key={u.key}>
                    <code>
                      {u.type}:{u.value}
                    </code>
                    {u.where && ` ${w.at} ${u.where}`} · {u.source}
                  </li>
                ))}
              </ul>
            </>
          )}

          {view.known.length > 0 && (
            <>
              <SectionTitle>{w.known}</SectionTitle>
              <ul className="ch-found__list">
                {view.known.map((k) => (
                  <li key={`${k.package}|${k.where}`}>
                    <a href={hrefOf(k.package)}>{k.name}</a> {w.at} {k.where}
                  </li>
                ))}
              </ul>
            </>
          )}

          {view.hidden.length > 0 && (
            <>
              <SectionTitle>{w.hidden}</SectionTitle>
              <ul className="ch-found__list">
                {view.hidden.map((s) => (
                  <li key={s.key}>
                    {s.name}
                    {s.finding.where && ` ${w.at} ${s.finding.where}`}{" "}
                    <Button kind="link" small onClick={() => void hide(s.key, false)}>
                      {w.showAgain}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

function SuggestionCard({
  s,
  w,
  href,
  onHide,
}: {
  s: Suggestion;
  w: Words;
  href: string;
  onHide: () => void;
}) {
  const [copied, setCopied] = useState("");
  const values = s.values ? Object.entries(s.values) : [];
  const copy = (v: string) =>
    navigator.clipboard
      ?.writeText(v)
      .then(() => setCopied(v))
      .catch(() => {});
  return (
    <Card label={s.name}>
      <div className="ch-found__card">
        <div className="ch-found__head">
          <strong>{s.name}</strong>
          <Tag tone={s.installed ? "info" : s.hint ? "warn" : "good"} small>
            {s.installed ? w.installed : s.hint ? w.hint : w.sure}
          </Tag>
        </div>
        {s.description && <p className="ch-found__quiet">{s.description}</p>}
        <p className="ch-found__line">
          <code>
            {s.finding.type}:{s.finding.value}
          </code>
          {s.finding.where && ` ${w.at} ${s.finding.where}`}
        </p>
        <p className="ch-found__quiet">
          {w.foundBy} {s.finding.finder === "custoshome" ? "CustosHome" : s.finding.finder}
          {s.finding.source !== "CustosHome" && ` (${s.finding.source})`}
        </p>
        {s.installed && values.length > 0 && (
          <div className="ch-found__values">
            <span>{w.enter}:</span>
            {values.map(([k, v]) => (
              <span key={k} className="ch-found__value">
                <code>
                  {k}: {v}
                </code>{" "}
                <Button kind="link" small onClick={() => void copy(v)}>
                  {copied === v ? w.copied : w.copy}
                </Button>
              </span>
            ))}
          </div>
        )}
        {!s.installed && s.finding.where && <p className="ch-found__quiet">{w.afterInstall}</p>}
        <ButtonRow>
          <a className="ch-found__action" href={href}>
            {s.installed ? w.open : w.install}
          </a>
          <Button kind="link" onClick={onHide}>
            {w.notNow}
          </Button>
        </ButtonRow>
      </div>
    </Card>
  );
}
