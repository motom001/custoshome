/**
 * The area "Found" (ADR 0002), in the list/detail pattern of the other areas: the middle column lists what the
 * finders found, grouped; the right column shows the chosen finding with the package that fits. Only shows and
 * links: the install itself runs on the package's page, with its usual preview.
 */
import { useCallback, useEffect, useId, useState } from "react";
import {
  Button,
  ButtonRow,
  Disclosure,
  EntryList,
  Facts,
  ListEntry,
  ListHead,
  Notice,
  SectionTitle,
  Tag,
} from "@basis-app/ui";
import { PageHead, type Texts } from "@basis-app/workbench";
import type { DiscoveryView, Suggestion } from "../../src/found.ts";
import { go } from "./router.ts";

const WORDS = {
  en: {
    title: "Found",
    lead: "What CustosHome found in your home, and which package fits it. Finding only reads: installing and entering access data stay with you.",
    again: "Look again",
    looking: "Looking …",
    searched: "Last looked",
    finders: "Finders",
    noFinder: "none yet",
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
    sure: "clear match",
    hint: "hint only",
    installed: "installed",
    at: "at",
    enter: "Enter in the package's settings",
    copy: "Copy",
    copied: "Copied",
    via: "via",
    recognised: "Recognised by",
    next: "Next steps",
    stepInstall: "Install the package.",
    stepAddress: "Enter the address above in its settings; it shows here to copy once installed.",
    stepSettings: "Enter the access in its settings.",
    source: "Container",
    details: "Technical details",
    answers: "answers",
    guess: "guessed",
    guessLead:
      "Nothing answered at the addresses CustosHome knows for this container. Check the address before you enter it: a port mapping or a reverse proxy may lie in between.",
    condition: "State",
    tried: "Tried",
    catalogue: "The catalogue cannot be read right now; only installed packages are matched.",
    failed: "did not answer",
    loadError: "Could not load the findings.",
    choose: "Choose a finding on the left to see which package fits and what to enter.",
    finding: "Finding",
    where: "Address",
    fits: "Fits",
    state: "State",
    toEnter: "To enter",
    nothing: "Nothing found yet.",
    gone: "This finding is no longer there. Look again or choose another one.",
  },
  de: {
    title: "Gefunden",
    lead: "Was CustosHome in deinem Zuhause gefunden hat, und welches Paket dazu passt. Finden ist nur Lesen: Installieren und Zugangsdaten eintragen bleiben bei dir.",
    again: "Erneut suchen",
    looking: "Sucht …",
    searched: "Zuletzt gesucht",
    finders: "Finder",
    noFinder: "noch keiner",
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
    sure: "eindeutig erkannt",
    hint: "nur Hinweis",
    installed: "installiert",
    at: "bei",
    enter: "In den Einstellungen des Pakets eintragen",
    copy: "Kopieren",
    copied: "Kopiert",
    via: "über",
    recognised: "Erkannt an",
    next: "So geht es weiter",
    stepInstall: "Paket installieren.",
    stepAddress:
      "Die Adresse oben in seinen Einstellungen eintragen; nach der Installation steht sie hier zum Kopieren.",
    stepSettings: "Den Zugang in seinen Einstellungen eintragen.",
    source: "Container",
    details: "Technische Details",
    answers: "antwortet",
    guess: "vermutet",
    guessLead:
      "Unter den Adressen, die CustosHome für diesen Container kennt, hat nichts geantwortet. Prüf die Adresse, bevor du sie einträgst: Dazwischen kann eine Port-Weiterleitung oder ein Reverse Proxy liegen.",
    condition: "Zustand",
    tried: "Versucht",
    catalogue: "Der Katalog ist gerade nicht lesbar; abgeglichen werden nur installierte Pakete.",
    failed: "hat nicht geantwortet",
    loadError: "Die Funde konnten nicht geladen werden.",
    choose: "Wähle links einen Fund, um zu sehen, welches Paket passt und was einzutragen ist.",
    finding: "Fund",
    where: "Adresse",
    fits: "Passt zu",
    state: "Stand",
    toEnter: "Einzutragen",
    nothing: "Noch nichts gefunden.",
    gone: "Diesen Fund gibt es nicht mehr. Suche erneut oder wähle einen anderen.",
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

/** The state of the area, shared by its list and its page. */
export interface FoundView {
  readonly view: DiscoveryView | null;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly look: () => void;
  readonly hide: (key: string, hidden: boolean) => void;
}

export function useFound(visible: boolean): FoundView {
  const [view, setView] = useState<DiscoveryView | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (path: string, init?: RequestInit) => {
    setBusy(true);
    try {
      setView(await call(path, init));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (visible) void load("/api/discovery");
  }, [visible, load]);
  return {
    view,
    busy,
    failed,
    look: () => void load("/api/discovery?again=1"),
    hide: (key, hidden) =>
      void load("/api/discovery/hidden", { method: "POST", body: JSON.stringify({ key, hidden }) }),
  };
}

/** Entries of the area: a suggestion, an unknown finding, or a package already set up. */
type Entry =
  | { kind: "suggestion"; s: Suggestion; hidden: boolean }
  | { kind: "unknown"; u: DiscoveryView["unknown"][number] }
  | { kind: "known"; k: DiscoveryView["known"][number] };

const knownKey = (k: { package: string; where: string }) => `known|${k.package}|${k.where}`;

function entryOf(view: DiscoveryView, key: string): Entry | null {
  for (const s of [...view.suggested, ...view.maybe])
    if (s.key === key) return { kind: "suggestion", s, hidden: false };
  for (const s of view.hidden) if (s.key === key) return { kind: "suggestion", s, hidden: true };
  for (const u of view.unknown) if (u.key === key) return { kind: "unknown", u };
  for (const k of view.known) if (knownKey(k) === key) return { kind: "known", k };
  return null;
}

const finderName = (finder: string) =>
  finder === "custoshome" ? "CustosHome" : finder === "docker" ? "Docker" : finder;

/** Name and description in the person's language, when the catalogue has them. */
const textsOf = (s: Suggestion, language: "en" | "de") =>
  language === "de" && s.de ? s.de : { name: s.name, description: s.description };

/** How sure the match is, and beside it (not instead) whether the package is installed. */
function SuggestionTag({ s, w }: { s: Suggestion; w: Words }) {
  return (
    <>
      <Tag tone={s.hint ? "warn" : "good"} small>
        {s.hint ? w.hint : w.sure}
      </Tag>
      {s.installed && (
        <>
          {" "}
          <Tag tone="info" small>
            {w.installed}
          </Tag>
        </>
      )}
    </>
  );
}

/** The middle column: what was found, in groups. */
export function FoundList({
  found,
  language,
  current,
  hrefOf,
}: {
  found: FoundView;
  language: "en" | "de";
  current?: string;
  hrefOf: (key: string) => string;
}) {
  const w = WORDS[language];
  const { view } = found;
  const time = view
    ? new Date(view.searched).toLocaleString(language === "de" ? "de-DE" : "en-GB", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "";
  const finders = view?.finders.length
    ? view.finders
        .map((f) => (f.ok ? finderName(f.package) : `${finderName(f.package)} (${w.failed})`))
        .join(", ")
    : w.noFinder;
  const unknown = view?.unknown.filter((u) => !u.hidden) ?? [];
  const hiddenUnknown = view?.unknown.filter((u) => u.hidden) ?? [];
  const suggestions = (title: string, list: Suggestion[]) =>
    list.length > 0 && (
      <>
        <SectionTitle>{title}</SectionTitle>
        <EntryList label={title}>
          {list.map((s) => (
            <ListEntry
              key={s.key}
              href={hrefOf(s.key)}
              current={s.key === current}
              title={textsOf(s, language).name}
              tag={<SuggestionTag s={s} w={w} />}
              sub={s.finding.where || `${s.finding.type}:${s.finding.value}`}
            />
          ))}
        </EntryList>
      </>
    );
  const empty =
    view &&
    !view.suggested.length &&
    !view.maybe.length &&
    !view.unknown.length &&
    !view.known.length &&
    !view.hidden.length;

  return (
    <div className="ch-found-list">
      <ListHead
        title={w.title}
        action={
          <Button small busy={found.busy} busyText={w.looking} onClick={found.look}>
            {w.again}
          </Button>
        }
        lead={view ? `${w.searched}: ${time} · ${w.finders}: ${finders}` : undefined}
      />
      {found.failed && <Notice tone="bad">{w.loadError}</Notice>}
      {view && !view.catalogue.ok && <Notice tone="warn">{w.catalogue}</Notice>}
      {empty && <p className="ch-found__quiet">{w.nothing}</p>}
      {view && (
        <>
          {suggestions(w.suggested, view.suggested)}
          {suggestions(w.maybe, view.maybe)}
          {unknown.length > 0 && (
            <>
              <SectionTitle>{w.unknown}</SectionTitle>
              <EntryList label={w.unknown}>
                {unknown.map((u) => (
                  <ListEntry
                    key={u.key}
                    href={hrefOf(u.key)}
                    current={u.key === current}
                    title={u.value}
                    sub={[u.where, u.source].filter(Boolean).join(" · ")}
                  />
                ))}
              </EntryList>
            </>
          )}
          {view.known.length > 0 && (
            <>
              <SectionTitle>{w.known}</SectionTitle>
              <EntryList label={w.known}>
                {view.known.map((k) => (
                  <ListEntry
                    key={knownKey(k)}
                    href={hrefOf(knownKey(k))}
                    current={knownKey(k) === current}
                    title={k.name}
                    sub={k.where}
                  />
                ))}
              </EntryList>
            </>
          )}
          {(view.hidden.length > 0 || hiddenUnknown.length > 0) && (
            <>
              <SectionTitle>{w.hidden}</SectionTitle>
              <EntryList label={w.hidden}>
                {view.hidden.map((s) => (
                  <ListEntry
                    key={s.key}
                    href={hrefOf(s.key)}
                    current={s.key === current}
                    title={textsOf(s, language).name}
                    sub={s.finding.where || `${s.finding.type}:${s.finding.value}`}
                  />
                ))}
                {hiddenUnknown.map((u) => (
                  <ListEntry
                    key={u.key}
                    href={hrefOf(u.key)}
                    current={u.key === current}
                    title={u.value}
                    sub={u.where}
                  />
                ))}
              </EntryList>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The right column: the chosen finding, else what the area is for. */
export function FoundPage({
  found,
  texts,
  language,
  narrow,
  current,
  packageHref,
}: {
  found: FoundView;
  texts: Texts;
  language: "en" | "de";
  narrow: boolean;
  current?: string;
  packageHref: (packageId: string) => string;
}) {
  const w = WORDS[language];
  const entry = found.view && current ? entryOf(found.view, current) : null;
  if (!entry)
    return (
      <div className="ba-wb-page ch-found-page">
        <PageHead title={w.title} narrow={narrow} texts={texts}>
          {w.lead}
        </PageHead>
        <p className="ch-found__quiet">{current && found.view ? w.gone : w.choose}</p>
      </div>
    );
  if (entry.kind === "unknown") {
    const { u } = entry;
    return (
      <div className="ba-wb-page ch-found-page">
        <PageHead
          over={u.hidden ? w.hidden : w.unknown}
          title={u.value}
          narrow={narrow}
          texts={texts}
        >
          {w.unknownLead}
        </PageHead>
        <Facts
          rows={[
            { label: w.where, value: u.where },
            { label: w.source, value: u.source },
          ]}
        />
        <ButtonRow>
          <Button onClick={() => found.hide(u.key, !u.hidden)}>
            {u.hidden ? w.showAgain : w.notNow}
          </Button>
        </ButtonRow>
      </div>
    );
  }
  if (entry.kind === "known") {
    const { k } = entry;
    return (
      <div className="ba-wb-page ch-found-page">
        <PageHead over={w.known} title={k.name} narrow={narrow} texts={texts} />
        <Facts rows={[{ label: w.where, value: k.where }]} />
        <ButtonRow>
          <Button kind="primary" onClick={() => go(packageHref(k.package))}>
            {w.open}
          </Button>
        </ButtonRow>
      </div>
    );
  }
  return (
    <SuggestionDetail
      s={entry.s}
      hidden={entry.hidden}
      w={w}
      language={language}
      texts={texts}
      narrow={narrow}
      over={entry.hidden ? w.hidden : entry.s.hint ? w.maybe : w.suggested}
      href={packageHref(entry.s.package)}
      onHide={(hidden) => found.hide(entry.s.key, hidden)}
    />
  );
}

function SuggestionDetail({
  s,
  hidden,
  w,
  language,
  texts,
  narrow,
  over,
  href,
  onHide,
}: {
  s: Suggestion;
  hidden: boolean;
  w: Words;
  language: "en" | "de";
  texts: Texts;
  narrow: boolean;
  over: string;
  href: string;
  onHide: (hidden: boolean) => void;
}) {
  const [copied, setCopied] = useState("");
  const values = s.values ? Object.entries(s.values) : [];
  const copy = (v: string) =>
    navigator.clipboard
      ?.writeText(v)
      .then(() => setCopied(v))
      .catch(() => {});
  const { name, description } = textsOf(s, language);
  return (
    <div className="ba-wb-page ch-found-page">
      <PageHead over={over} title={name} narrow={narrow} texts={texts}>
        {description || undefined}
      </PageHead>
      <p className="ch-found__tags">
        <SuggestionTag s={s} w={w} />
        <Tag tone="info" small>
          {w.via} {finderName(s.finding.finder)}
        </Tag>
      </p>
      <Facts
        rows={[
          {
            label: w.where,
            value: s.finding.where && (
              <span className="ch-found__value">
                {s.finding.where}
                {s.reachable !== null && (
                  <Tag tone={s.reachable ? "good" : "warn"} small>
                    {s.reachable ? w.answers : w.guess}
                  </Tag>
                )}
              </span>
            ),
          },
          { label: w.condition, value: s.status },
          { label: w.recognised, value: s.sign.name },
        ]}
      />
      {s.reachable === false && <Notice tone="warn">{w.guessLead}</Notice>}
      {!s.installed && (
        <>
          <SectionTitle>{w.next}</SectionTitle>
          <ol className="ch-found__steps">
            <li>{w.stepInstall}</li>
            <li>{s.finding.where ? w.stepAddress : w.stepSettings}</li>
          </ol>
        </>
      )}
      {s.installed && values.length > 0 && (
        <>
          <SectionTitle>{w.toEnter}</SectionTitle>
          <p className="ch-found__quiet">{w.enter}.</p>
          <Facts
            rows={values.map(([k, v]) => ({
              label: k,
              value: (
                <span className="ch-found__value">
                  {v}
                  <Button kind="link" small onClick={() => void copy(v)}>
                    {copied === v ? w.copied : w.copy}
                  </Button>
                </span>
              ),
            }))}
          />
        </>
      )}
      <ButtonRow>
        <Button kind="primary" onClick={() => go(href)}>
          {s.installed ? w.open : w.install}
        </Button>
        <Button onClick={() => onHide(!hidden)}>{hidden ? w.showAgain : w.notNow}</Button>
      </ButtonRow>
      <Details
        w={w}
        rows={[
          { label: w.finding, value: `${s.finding.type}:${s.finding.value}` },
          { label: w.source, value: s.finding.source },
          { label: w.tried, value: s.tried.join(", ") },
        ]}
      />
    </div>
  );
}

/** The raw finding, closed by default: for checking, not needed to act. */
function Details({ w, rows }: { w: Words; rows: Array<{ label: string; value: string }> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <Disclosure open={open} onToggle={() => setOpen(!open)} controls={id}>
        {w.details}
      </Disclosure>
      {open && (
        <div id={id}>
          <Facts rows={rows} />
        </div>
      )}
    </div>
  );
}
