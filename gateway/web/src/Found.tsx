/**
 * What CustosHome found in the home (ADR 0002), at the bottom of the overview: one card per finding, findings of
 * the same package grouped ("AdGuard Home, 3× found"). The way forward is a connection, not a package: "Set up
 * connection" opens a window over the overview (`ConnectionWizard` of basis-app) that installs the package when it is
 * missing, sets the connection up with the found address, tests it and shows it. A group is set up one finding after
 * the other, in the same window. Set-up findings disappear by themselves, "Not now" hides one.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, ButtonRow, Disclosure, Notice, SectionTitle, Tag } from "@basis-app/ui";
import { ConnectionWizard, countsChanged } from "@basis-app/workbench";
import type { ConnectionsView, PackagesView, Texts } from "@basis-app/workbench";
import type { DiscoveryView, Suggestion } from "../../src/found.ts";

const WORDS = {
  en: {
    title: "Found",
    lead: "What CustosHome recognised in your home and is not connected yet. Set-up findings disappear here, new ones come in, until nothing new is left.",
    again: "Look again",
    looking: "Looking …",
    searched: "Last looked",
    nothingNew:
      "Nothing new found. Everything CustosHome recognises is connected or hidden. It looks again when you install a package or a container comes along.",
    all: (n: number) => `Set up all ${n}, one after the other`,
    setup: "Set up connection",
    withPackage: "including downloading and installing the package",
    notNow: "Not now",
    sure: "clear match",
    hint: "hint only",
    via: "via",
    address: "Address",
    answers: "answers",
    silent: "does not answer",
    silentHint:
      "Check that the service is running, its web interface is switched on and the port is right. Then choose “Look again”.",
    unchecked: "not checked",
    unknown: (n: number) =>
      n === 1 ? "1 finding no package fits" : `${n} findings no package fits`,
    unknownLead:
      "No package of the catalogue knows these. Tell us if you wish for one; the details help.",
    sign: "Sign",
    source: "Found by",
    kinds: {
      "docker.image": "Docker containers",
      mdns: "mDNS (Bonjour)",
      ssdp: "SSDP (UPnP)",
      "http.title": "Web pages",
    } as Record<string, string>,
    other: "Other",
    plusHints: (n: number) => (n === 1 ? ", plus 1 hint only" : `, plus ${n} hints only`),
    quiet: (name: string, n: number, mac: boolean) =>
      `${name}: ${n} ${n === 1 ? "device" : "devices"} without a fitting package (${mac ? "MAC address" : "open port"} only)`,
    quietLead:
      "A MAC address or an open port is only a hint; the single devices are in the list of the router or finder.",
    hidden: (n: number) =>
      n === 1
        ? "1 finding hidden; it stays hidden when you look again."
        : `${n} findings hidden; they stay hidden when you look again.`,
    showHidden: "Show again",
    loadError: "Could not load the findings.",
    catalogue: "The catalogue cannot be read right now; only installed packages are matched.",
    next: (i: number, n: number) => `Continue with ${i} of ${n}`,
  },
  de: {
    title: "Gefunden",
    lead: "Was CustosHome in deinem Zuhause erkannt hat und noch nicht verbunden ist. Eingerichtete Funde verschwinden hier, neue kommen dazu, bis nichts Neues mehr da ist.",
    again: "Erneut suchen",
    looking: "Sucht …",
    searched: "Zuletzt gesucht",
    nothingNew:
      "Nichts Neues gefunden. Alles, was CustosHome erkennt, ist verbunden oder ausgeblendet. Es sucht weiter, wenn du ein Paket installierst oder ein Container dazukommt.",
    all: (n: number) => `Alle ${n} nacheinander einrichten`,
    setup: "Verbindung einrichten",
    withPackage: "inkl. Paket herunterladen und installieren",
    notNow: "Nicht jetzt",
    sure: "eindeutig erkannt",
    hint: "nur Hinweis",
    via: "über",
    address: "Adresse",
    answers: "antwortet",
    silent: "antwortet nicht",
    silentHint:
      "Prüf, ob der Dienst läuft, seine Weboberfläche eingeschaltet ist und der Port stimmt. Klick dann auf „Erneut suchen“.",
    unchecked: "nicht geprüft",
    unknown: (n: number) =>
      n === 1 ? "1 Fund ohne passendes Paket" : `${n} Funde ohne passendes Paket`,
    unknownLead:
      "Diese kennt noch kein Paket im Katalog. Sag Bescheid, wenn du dir eins wünschst; die Angaben helfen dabei.",
    sign: "Merkmal",
    source: "Gefunden von",
    kinds: {
      "docker.image": "Docker-Container",
      mdns: "mDNS (Bonjour)",
      ssdp: "SSDP (UPnP)",
      "http.title": "Webseiten",
    } as Record<string, string>,
    other: "Sonstiges",
    plusHints: (n: number) => (n === 1 ? ", dazu 1 reiner Hinweis" : `, dazu ${n} reine Hinweise`),
    quiet: (name: string, n: number, mac: boolean) =>
      `${name}: ${n} ${n === 1 ? "Gerät" : "Geräte"} ohne passendes Paket (nur ${mac ? "MAC-Adresse" : "offener Port"})`,
    quietLead:
      "Eine MAC-Adresse oder ein offener Port ist nur ein Hinweis; die einzelnen Geräte stehen in der Liste des Routers oder Finders.",
    hidden: (n: number) =>
      n === 1
        ? "1 Fund ausgeblendet; er bleibt es auch bei neuer Suche."
        : `${n} Funde ausgeblendet; sie bleiben es auch bei neuer Suche.`,
    showHidden: "Wieder anzeigen",
    loadError: "Die Funde konnten nicht geladen werden.",
    catalogue: "Der Katalog ist gerade nicht lesbar; abgeglichen werden nur installierte Pakete.",
    next: (i: number, n: number) => `Weiter mit ${i} von ${n}`,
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

/** The findings, as the overview shows them. */
export interface FoundView {
  readonly view: DiscoveryView | null;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly look: () => void;
  readonly hide: (keys: string[], hidden: boolean) => void;
  /** Loads the findings again (after an install they are searched anew) and returns them. */
  readonly reload: () => Promise<DiscoveryView | null>;
}

export function useFound(visible: boolean): FoundView {
  const [view, setView] = useState<DiscoveryView | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The count beside the overview reads the last search on the server: when the number of open findings changes,
  // the navigation loads its counts again.
  const open = useRef<number | null>(null);
  // A search takes a while: after an install it must not bring back what was connected meanwhile.
  const asked = useRef(0);
  const load = useCallback(async (path: string, init?: RequestInit) => {
    const mine = ++asked.current;
    setBusy(true);
    try {
      const next = await call(path, init);
      if (mine !== asked.current) return next;
      setView(next);
      const now = next.suggested.length + next.maybe.length;
      if (open.current !== now) {
        open.current = now;
        countsChanged();
      }
      setFailed(false);
      return next;
    } catch {
      if (mine === asked.current) setFailed(true);
      return null;
    } finally {
      if (mine === asked.current) setBusy(false);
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
    hide: (keys, hidden) =>
      void (async () => {
        for (const key of keys)
          await load("/api/discovery/hidden", {
            method: "POST",
            body: JSON.stringify({ key, hidden }),
          });
      })(),
    reload: () => load("/api/discovery"),
  };
}

/** Name and description in the person's language, when the catalogue has them. */
export const nameOf = (s: Suggestion, language: "en" | "de") =>
  language === "de" && s.de ? s.de.name : s.name;

const finderName = (finder: string) =>
  finder === "custoshome" ? "CustosHome" : finder === "docker" ? "Docker" : finder;

/** What tells the findings of one package apart: the container's name, else the address. */
export function labelOf(s: Suggestion): string {
  const m = /^container (.+)$/u.exec(s.finding.source);
  return m?.[1] ?? (s.finding.where || s.finding.value);
}

/** The suggestions of the overview, in groups per package, in the order the search found them. */
export function groupsOf(view: DiscoveryView): Array<{ package: string; items: Suggestion[] }> {
  const groups: Array<{ package: string; items: Suggestion[] }> = [];
  for (const s of [...view.suggested, ...view.maybe]) {
    const g = groups.find((x) => x.package === s.package);
    if (g) g.items.push(s);
    else groups.push({ package: s.package, items: [s] });
  }
  return groups;
}

/** The section of the overview. `onSetup` starts the connections for the given findings, one after the other. */
export function FoundSection({
  found,
  language,
  onSetup,
}: {
  found: FoundView;
  language: "en" | "de";
  onSetup: (items: Suggestion[]) => void;
}) {
  const w = WORDS[language];
  const { view } = found;
  if (!view && !found.failed) return null;
  const time = view
    ? new Date(view.searched).toLocaleString(language === "de" ? "de-DE" : "en-GB", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "";
  const groups = view ? groupsOf(view) : [];
  const unknown = view?.unknown.filter((u) => !u.hidden) ?? [];
  const hiddenKeys = [
    ...(view?.hidden.map((s) => s.key) ?? []),
    ...(view?.unknown.filter((u) => u.hidden).map((u) => u.key) ?? []),
  ];
  return (
    <section className="ch-found" aria-labelledby="ch-found-title">
      <div className="ch-found__head">
        <h2 id="ch-found-title" className="ch-found__title">
          {w.title} {groups.length > 0 && <span className="ch-found__count">{count(groups)}</span>}
        </h2>
        <div className="ch-found__look">
          {view && (
            <span className="ch-found__quiet">
              {w.searched}: {time}
            </span>
          )}
          <Button small busy={found.busy} busyText={w.looking} onClick={found.look}>
            {w.again}
          </Button>
        </div>
      </div>
      <p className="ch-found__quiet">{w.lead}</p>
      {found.failed && <Notice tone="bad">{w.loadError}</Notice>}
      {view && !view.catalogue.ok && <Notice tone="warn">{w.catalogue}</Notice>}
      {view && groups.length === 0 && <Notice tone="good">{w.nothingNew}</Notice>}
      {groups.length > 0 && (
        // One grid for every finding, the package's name in the tile (#310): many side by side, no heading each.
        <div className="ch-found__cards">
          {groups.flatMap((g) =>
            g.items.map((s, i) => (
              <FindingCard
                key={s.key}
                s={s}
                w={w}
                language={language}
                // A package found several times offers them all once, on its first tile.
                {...(i === 0 && g.items.length > 1
                  ? {
                      all: {
                        count: g.items.length,
                        onSetup: () => onSetup(g.items),
                      },
                    }
                  : {})}
                onSetup={() => onSetup([s])}
                onHide={() => found.hide([s.key], true)}
              />
            )),
          )}
        </div>
      )}
      {(unknown.length > 0 || (view?.quiet.length ?? 0) > 0) && (
        <Unknown list={unknown} quiet={view?.quiet ?? []} w={w} />
      )}
      {hiddenKeys.length > 0 && (
        <p className="ch-found__quiet">
          {w.hidden(hiddenKeys.length)}{" "}
          <Button kind="link" small onClick={() => found.hide(hiddenKeys, false)}>
            {w.showHidden}
          </Button>
        </p>
      )}
    </section>
  );
}

const count = (groups: Array<{ items: unknown[] }>) =>
  groups.reduce((n, g) => n + g.items.length, 0);

function FindingCard({
  s,
  w,
  language,
  all,
  onSetup,
  onHide,
}: {
  s: Suggestion;
  w: Words;
  language: "en" | "de";
  all?: { count: number; onSetup: () => void };
  onSetup: () => void;
  onHide: () => void;
}) {
  return (
    <article className="ch-found__card" aria-label={`${nameOf(s, language)}: ${labelOf(s)}`}>
      <div className="ch-found__card-head">
        <span className="ch-found__card-name">
          <span className="ch-found__package">{nameOf(s, language)}</span>
          <strong>{labelOf(s)}</strong>
        </span>
        <Tag tone={s.hint ? "warn" : "good"} small>
          {s.hint ? w.hint : w.sure}
        </Tag>
      </div>
      <p className="ch-found__tags">
        <Tag tone="info" small>
          {w.via} {finderName(s.finding.finder)}
        </Tag>
        {s.status && <span className="ch-found__quiet">{s.status}</span>}
      </p>
      {s.finding.where && (
        <p className="ch-found__value">
          {w.address} <code>{s.finding.where}</code>
          <Tag tone={s.reachable === null ? "info" : s.reachable ? "good" : "warn"} small>
            {s.reachable === null ? w.unchecked : s.reachable ? w.answers : w.silent}
          </Tag>
        </p>
      )}
      {s.reachable === false && <p className="ch-found__quiet">{w.silentHint}</p>}
      <div className="ch-found__actions">
        <ButtonRow>
          <Button kind="primary" onClick={onSetup}>
            {w.setup}
          </Button>
          <Button kind="link" onClick={onHide}>
            {w.notNow}
          </Button>
        </ButtonRow>
        {!s.installed && <span className="ch-found__quiet">{w.withPackage}</span>}
        {all && (
          <Button kind="link" small onClick={all.onSetup}>
            {w.all(all.count)}
          </Button>
        )}
      </div>
    </article>
  );
}

/**
 * Findings no package knows: closed by default, open for the details. Grouped by kind, one row each; findings that
 * are only hints (MAC address, port) are one line per finder (#109).
 */
function Unknown({
  list,
  quiet,
  w,
}: {
  list: DiscoveryView["unknown"];
  quiet: DiscoveryView["quiet"];
  w: Words;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const kinds = [...new Set(list.map((u) => (u.type in w.kinds ? u.type : "")))].sort(
    (a, b) => (a ? 0 : 1) - (b ? 0 : 1),
  );
  const hints = quiet.reduce((n, q) => n + q.count, 0);
  return (
    <div className="ch-found__unknown">
      <Disclosure open={open} onToggle={() => setOpen(!open)} controls={id}>
        {w.unknown(list.length)}
        {hints > 0 && w.plusHints(hints)}
      </Disclosure>
      {open && (
        <div id={id} className="ch-found__unknown-list">
          {list.length > 0 && <p className="ch-found__quiet">{w.unknownLead}</p>}
          {kinds.map((kind) => (
            <div key={kind || "other"}>
              <SectionTitle>{kind ? w.kinds[kind] : w.other}</SectionTitle>
              <ul className="ch-found__rows">
                {list
                  .filter((u) => (u.type in w.kinds ? u.type : "") === kind)
                  .map((u) => (
                    <li key={u.key}>
                      <span className="ch-found__value">
                        {kind ? u.value : `${u.type}:${u.value}`}
                      </span>
                      <span className="ch-found__quiet">
                        {[u.where, `${w.source} ${u.source}`].filter(Boolean).join(" · ")}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          {quiet.length > 0 && (
            <div>
              <ul className="ch-found__rows">
                {quiet.map((q) => (
                  <li key={`${q.finder}|${q.type}`}>
                    {w.quiet(q.name, q.count, q.type === "mac")}
                  </li>
                ))}
              </ul>
              <p className="ch-found__quiet">{w.quietLead}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The findings being set up in the window, one after the other, and which one is open. */
export interface SetupQueue {
  readonly items: readonly Suggestion[];
  readonly index: number;
}

/**
 * The window that sets up findings. It holds its own copy of them, because the list behind it is matched anew in the
 * background as soon as a package is installed or a connection saved: what was set up is gone when the window closes.
 */
export function SetupWindow({
  queue,
  setQueue,
  found,
  view,
  connections,
  texts,
  language,
  onOpen,
}: {
  queue: SetupQueue;
  setQueue: (queue: SetupQueue | null) => void;
  found: FoundView;
  view: PackagesView;
  connections: ConnectionsView;
  texts: Texts;
  language: "en" | "de";
  onOpen: (entry: string) => void;
}) {
  const w = WORDS[language];
  const { items, index } = queue;
  const s = items[index]!;
  // One set up or gone meanwhile is skipped.
  const open =
    found.view && new Set([...found.view.suggested, ...found.view.maybe].map((x) => x.key));
  const next = items.findIndex((x, i) => i > index && (!open || open.has(x.key)));
  return (
    <ConnectionWizard
      key={s.key}
      view={view}
      connections={connections}
      texts={texts}
      package={{
        id: s.package,
        name: nameOf(s, language),
        // The first one of a group has installed it for the others.
        installed: s.installed || index > 0,
      }}
      values={s.values ?? undefined}
      found={s.finding.where || undefined}
      onClose={() => setQueue(null)}
      onChange={() => void found.reload()}
      onOpen={onOpen}
      next={
        next < 0
          ? undefined
          : {
              label: w.next(next + 1, items.length),
              onNext: () => setQueue({ items, index: next }),
            }
      }
    />
  );
}
