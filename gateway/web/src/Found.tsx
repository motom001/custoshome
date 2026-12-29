/**
 * What CustosHome found in the home (ADR 0002), at the bottom of the overview: one card per finding, findings of
 * the same package grouped ("AdGuard Home, 3× found"). The way forward is a connection, not a package: "Set up
 * connection" installs the package from the catalogue first when it is missing (after the person has seen what it
 * may do), then opens the form "Add connection" with the found address filled in. A group is set up one finding
 * after the other; the bar `SetupBar` leads from one to the next. Set-up findings disappear, "Not now" hides one.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, ButtonRow, Disclosure, Notice, SectionTitle, Tag } from "@basis-app/ui";
import { connectionPresetQuery, countsChanged } from "@basis-app/workbench";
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
    install: (name: string, version: string) =>
      `This needs the package ${name} ${version}. CustosHome downloads it from the signed catalogue and installs it.`,
    may: "What it may do",
    mayNothing: "It brings no code; it only describes how to reach the system.",
    installGo: "Install package and continue",
    installing: "Installing …",
    cancel: "Cancel",
    planning: "Getting the package ready …",
    failed: "The package could not be installed.",
    step: (i: number, n: number) => `Connection ${i} of ${n}`,
    barLead: "Add the connection and save its settings: the address is filled in.",
    next: (i: number, n: number) => `Continue with ${i} of ${n}`,
    done: "Done",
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
    install: (name: string, version: string) =>
      `Dazu fehlt noch das Paket ${name} ${version}. CustosHome lädt es aus dem signierten Katalog und installiert es.`,
    may: "Was es darf",
    mayNothing: "Es bringt keinen Code mit; es beschreibt nur, wie das System zu erreichen ist.",
    installGo: "Paket installieren und weiter",
    installing: "Installiert …",
    cancel: "Abbrechen",
    planning: "Paket wird vorbereitet …",
    failed: "Das Paket ließ sich nicht installieren.",
    step: (i: number, n: number) => `Verbindung ${i} von ${n}`,
    barLead:
      "Leg die Verbindung an und speichere ihre Einstellungen: Die Adresse ist schon eingetragen.",
    next: (i: number, n: number) => `Weiter mit ${i} von ${n}`,
    done: "Fertig",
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
  const load = useCallback(async (path: string, init?: RequestInit) => {
    setBusy(true);
    try {
      const next = await call(path, init);
      setView(next);
      const now = next.suggested.length + next.maybe.length;
      if (open.current !== now) {
        open.current = now;
        countsChanged();
      }
      setFailed(false);
      return next;
    } catch {
      setFailed(true);
      return null;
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

/** A package to install before the connection, as the overview asks for it. */
export interface PendingInstall {
  package: string;
  name: string;
  version: string;
  rights: string[];
  hasCode: boolean;
  problems: string[];
  busy: boolean;
  error: string;
}

/** The section of the overview. `onSetup` starts the connections for the given findings, one after the other. */
export function FoundSection({
  found,
  language,
  pending,
  onSetup,
  onInstall,
  onCancel,
}: {
  found: FoundView;
  language: "en" | "de";
  pending: (PendingInstall & { key: string }) | null;
  onSetup: (keys: string[]) => void;
  onInstall: () => void;
  onCancel: () => void;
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
                        onSetup: () => onSetup(g.items.map((x) => x.key)),
                      },
                    }
                  : {})}
                // The install question stands in the tile that asked, so nothing above it moves (#312).
                {...(pending?.key === s.key ? { pending } : {})}
                onInstall={onInstall}
                onCancel={onCancel}
                onSetup={() => onSetup([s.key])}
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
  pending,
  onInstall,
  onCancel,
  onSetup,
  onHide,
}: {
  s: Suggestion;
  w: Words;
  language: "en" | "de";
  all?: { count: number; onSetup: () => void };
  pending?: PendingInstall;
  onInstall: () => void;
  onCancel: () => void;
  onSetup: () => void;
  onHide: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const asking = !!pending;
  // The question may be taller than the tile: it comes into view, the page does not jump.
  useEffect(() => {
    if (asking) ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [asking]);
  return (
    <article
      ref={ref}
      className="ch-found__card"
      aria-label={`${nameOf(s, language)}: ${labelOf(s)}`}
    >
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
      {pending ? (
        <InstallPanel p={pending} w={w} onInstall={onInstall} onCancel={onCancel} />
      ) : (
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
      )}
    </article>
  );
}

/** Before a missing package is installed: what it is and what it may do. The button is the confirmation. */
function InstallPanel({
  p,
  w,
  onInstall,
  onCancel,
}: {
  p: PendingInstall;
  w: Words;
  onInstall: () => void;
  onCancel: () => void;
}) {
  if (!p.version && !p.error)
    return (
      <div className="ch-found__install" role="status">
        {w.planning}
      </div>
    );
  return (
    <div className="ch-found__install" role="group" aria-label={p.name}>
      {p.version && <p>{w.install(p.name, p.version)}</p>}
      {p.version && (
        <>
          <strong>{w.may}</strong>
          {p.hasCode && p.rights.length > 0 ? (
            <ul className="ch-found__rights">
              {p.rights.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          ) : (
            <p className="ch-found__quiet">{w.mayNothing}</p>
          )}
        </>
      )}
      {(p.error || p.problems.length > 0) && (
        <Notice tone="bad">{[w.failed, p.error, ...p.problems].filter(Boolean).join(" ")}</Notice>
      )}
      <ButtonRow>
        {p.version && p.problems.length === 0 && (
          <Button kind="primary" busy={p.busy} busyText={w.installing} onClick={onInstall}>
            {w.installGo}
          </Button>
        )}
        <Button onClick={onCancel}>{w.cancel}</Button>
      </ButtonRow>
    </div>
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

/** Shown above the Workbench while findings are being set up: which one, and the way to the next. */
export function SetupBar({
  language,
  name,
  index,
  total,
  onNext,
  onEnd,
}: {
  language: "en" | "de";
  name: string;
  index: number;
  total: number;
  onNext: () => void;
  onEnd: () => void;
}) {
  const w = WORDS[language];
  const last = index + 1 >= total;
  return (
    <div className="ch-setup" role="region" aria-label={name}>
      <span>
        <strong>
          {name}
          {total > 1 && `: ${w.step(index + 1, total)}`}
        </strong>{" "}
        <span className="ch-found__quiet">{w.barLead}</span>
      </span>
      <ButtonRow>
        {!last && (
          <Button kind="primary" small onClick={onNext}>
            {w.next(index + 2, total)}
          </Button>
        )}
        <Button small onClick={onEnd}>
          {last ? w.done : w.cancel}
        </Button>
      </ButtonRow>
    </div>
  );
}

/**
 * The form "Add connection" of basis-app (ADR 0004), with the package and the found values filled in. No name: the
 * form starts it as "Package @ host" from the values, without user or password (basis-app #332).
 */
export function connectionLink(s: Suggestion): string {
  const query = connectionPresetQuery({
    package: s.package,
    ...(s.values && Object.keys(s.values).length > 0 ? { values: s.values } : {}),
  });
  return `/workbench/connections/new${query.startsWith("?") ? query : `?${query}`}`;
}

/** The findings being set up, one after the other. Kept for the tab, so a reload does not lose the place. */
export interface SetupQueue {
  keys: string[];
  index: number;
  name: string;
}

const QUEUE_KEY = "custoshome:setup";
const API = "/api/workbench/packages";

function readQueue(): SetupQueue | null {
  try {
    const q = JSON.parse(sessionStorage.getItem(QUEUE_KEY) ?? "null") as SetupQueue | null;
    return q && Array.isArray(q.keys) && typeof q.index === "number" ? q : null;
  } catch {
    return null;
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
}

interface Plan {
  id: string;
  problems: string[];
  items: Array<{
    id: string;
    name: string;
    de?: { name: string };
    version: string;
    code: { rights: Array<{ text: string }> } | null;
  }>;
}

/**
 * Leads through setting up findings: installs a missing package from the catalogue once the person has confirmed
 * it on the overview (its plan, with what the code may do), then opens the connection form with the found values.
 */
export function useSetup(found: FoundView, language: "en" | "de", go: (to: string) => void) {
  const [queue, setQueueState] = useState<SetupQueue | null>(readQueue);
  const [pending, setPending] = useState<(PendingInstall & { plan: string; key: string }) | null>(
    null,
  );
  const setQueue = (q: SetupQueue | null) => {
    setQueueState(q);
    if (q) sessionStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    else sessionStorage.removeItem(QUEUE_KEY);
  };
  const find = (view: DiscoveryView | null, key: string) =>
    view ? ([...view.suggested, ...view.maybe].find((s) => s.key === key) ?? null) : null;

  const open = (s: Suggestion, keys: string[], index: number) => {
    setPending(null);
    setQueue({ keys, index, name: nameOf(s, language) });
    go(connectionLink(s));
  };

  const start = async (keys: string[], index: number, fresh: DiscoveryView | null) => {
    // A finding that is set up or gone by now is skipped.
    let i = index;
    while (i < keys.length && !find(fresh, keys[i]!)) i += 1;
    const s = i < keys.length ? find(fresh, keys[i]!) : null;
    if (!s) {
      setQueue(null);
      setPending(null);
      return;
    }
    if (s.installed) return open(s, keys, i);
    setQueue({ keys, index: i, name: nameOf(s, language) });
    // Already on the overview: no new step in the history, no jump.
    if (location.pathname.replace(/\/$/u, "") !== "/workbench") go("/workbench");
    const base = {
      package: s.package,
      name: nameOf(s, language),
      version: "",
      rights: [],
      hasCode: false,
      problems: [],
      busy: false,
      error: "",
      plan: "",
      key: s.key,
    };
    setPending(base);
    try {
      const plan = await post<Plan>(`${API}/plan`, {
        kind: "install",
        requests: [{ id: s.package }],
      });
      const item = plan.items.find((x) => x.id === s.package) ?? plan.items[0];
      setPending({
        ...base,
        name: (language === "de" && item?.de?.name) || item?.name || base.name,
        version: item?.version ?? "",
        rights: plan.items.flatMap((x) => x.code?.rights.map((r) => r.text) ?? []),
        hasCode: plan.items.some((x) => x.code),
        problems: plan.problems,
        plan: plan.id,
      });
    } catch (e) {
      setPending({ ...base, error: (e as Error).message });
    }
  };

  const install = async () => {
    if (!pending?.plan || !queue) return;
    setPending({ ...pending, busy: true, error: "" });
    try {
      // The person confirmed origin, rights and publisher with the button, after seeing them in the panel.
      const result = await post<{ packages: Array<{ ok: boolean; message?: string }> }>(
        `${API}/run`,
        { plan: pending.plan, origin: true, rights: true, publisher: true },
      );
      const bad = result.packages.find((p) => !p.ok);
      if (bad) throw new Error(bad.message ?? "");
      const fresh = await found.reload();
      const s = find(fresh, pending.key);
      if (s) open(s, queue.keys, queue.index);
      else setPending(null);
    } catch (e) {
      setPending({ ...pending, busy: false, error: (e as Error).message });
    }
  };

  return {
    queue,
    pending,
    begin: (keys: string[]) => void start(keys, 0, found.view),
    install: () => void install(),
    cancel: () => {
      setPending(null);
      setQueue(null);
    },
    next: () =>
      void (async () => {
        if (!queue) return;
        await start(queue.keys, queue.index + 1, await found.reload());
      })(),
    end: () => {
      setPending(null);
      setQueue(null);
      void found.reload();
    },
  };
}
