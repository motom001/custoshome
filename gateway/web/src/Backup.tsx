/**
 * Workbench → Backup, tidied up: how things stand at the top (one line per question, with the step that is missing),
 * then "Back up now" and the list, and everything that is set up once and rarely changed as folded rows below. The
 * parts themselves come from `BackupPage` of basis-app; this file only decides how they are laid out (`section`,
 * `notices` and `list` of the page).
 */
import { type MouseEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Disclosure, Notice, SectionTitle } from "@basis-app/ui";
import {
  BackupPage,
  backupApi,
  backupNotices,
  backupOffsiteApi,
  type BackupAnswer,
  type BackupOffsiteAnswer,
  type BackupSectionId,
  type BackupSectionProps,
  type Texts,
  useBackup,
} from "@basis-app/workbench";

const OFFSITE = "/api/backup/offsite";

const WORDS = {
  en: {
    state: "How things stand",
    settings: "Settings",
    last: "Last backup",
    none: "none yet",
    auto: "Automatic backup",
    off: "off",
    daily: (time: string) => `daily at ${time}`,
    weekly: (time: string) => `weekly at ${time}`,
    test: "Test restore",
    never: "never tested",
    tested: (time: string) => `worked on ${time}`,
    testOld: (time: string) => `last on ${time}, longer than 8 days ago`,
    testFailed: "failed",
    copy: "Second copy",
    sameDisk: "none, the backups lie on the same disk as the data",
    otherDisk: "on another disk",
    unknownDisk: "none off site",
    offsite: (target: string) => `off site: ${target}`,
    offsiteFailed: "off site: the last copy failed",
    turnOn: "Turn on",
    tryNow: "Test",
    setUp: "Set up",
    look: "Look",
    storage: "Storage space and location",
    free: (free: string) => `${free} free`,
    replaces: "replaces what is there now with a backup",
    notSet: "not set up",
    weeklyTest: "weekly",
    dataToday: "Data today",
    database: "Database",
    packages: "Packages",
  },
  de: {
    state: "So steht es",
    settings: "Einstellungen",
    last: "Letzte Sicherung",
    none: "noch keine",
    auto: "Automatische Sicherung",
    off: "aus",
    daily: (time: string) => `täglich um ${time} Uhr`,
    weekly: (time: string) => `wöchentlich um ${time} Uhr`,
    test: "Probe-Wiederherstellung",
    never: "noch nie geprobt",
    tested: (time: string) => `hat geklappt am ${time}`,
    testOld: (time: string) => `zuletzt am ${time}, länger als 8 Tage her`,
    testFailed: "fehlgeschlagen",
    copy: "Zweite Kopie",
    sameDisk: "keine, die Sicherungen liegen auf derselben Platte wie die Daten",
    otherDisk: "auf einer anderen Platte",
    unknownDisk: "keine außer Haus",
    offsite: (target: string) => `außer Haus: ${target}`,
    offsiteFailed: "außer Haus: die letzte Kopie ist fehlgeschlagen",
    turnOn: "Einschalten",
    tryNow: "Proben",
    setUp: "Einrichten",
    look: "Ansehen",
    storage: "Speicherplatz und Speicherort",
    free: (free: string) => `${free} frei`,
    replaces: "ersetzt den jetzigen Stand durch eine Sicherung",
    notSet: "nicht eingerichtet",
    weeklyTest: "wöchentlich",
    dataToday: "Daten heute",
    database: "Datenbank",
    packages: "Pakete",
  },
};
type Words = (typeof WORDS)["de"];

/** What the lines of the state already say; every other notice (failed, no key, space …) stays a notice. */
const SAID_ABOVE = new Set(["backup.none", "backup.old", "backup.test", "backup.same-disk"]);

type Tone = "good" | "warn" | "bad";
type Folded = Exclude<BackupSectionId, "now" | "list" | "location">;

const bytes = (n: number, language: string) => {
  const [value, unit] =
    n < 1024 ** 2
      ? [Math.max(1, Math.round(n / 1024)), "KB"]
      : n < 1024 ** 3
        ? [Math.round(n / 1024 ** 2), "MB"]
        : [n / 1024 ** 3, "GB"];
  return `${value.toLocaleString(language, { maximumFractionDigits: 1 })} ${String(unit)}`;
};
const when = (iso: string, language: string) =>
  new Date(iso).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });

/** The words of one line of the state, and of the folded row about the same thing. */
function standing(a: BackupAnswer, away: BackupOffsiteAnswer | null, w: Words, language: string) {
  const s = a.status;
  const last: [Tone, string] = !s.last
    ? ["bad", w.none]
    : [s.failure ? "bad" : s.tooOld ? "warn" : "good", when(s.last.end, language)];
  const auto: [Tone, string] = !a.plan.active
    ? ["warn", w.off]
    : ["good", a.plan.frequency === "daily" ? w.daily(a.plan.time) : w.weekly(a.plan.time)];
  const at = s.test.last ? when(s.test.last.at, language) : "";
  const test: [Tone, string] = !s.test.last
    ? ["warn", w.never]
    : s.test.light === "red"
      ? ["bad", w.testFailed]
      : s.test.light === "green"
        ? ["good", w.tested(at)]
        : ["warn", w.testOld(at)];
  const target = away?.status.configured && away.status.enabled ? away.status.target : null;
  const copy: [Tone, string] = target
    ? away?.status.failure || away?.status.tooOld
      ? ["bad", w.offsiteFailed]
      : ["good", w.offsite(target)]
    : s.location.sameDisk === false
      ? ["good", w.otherDisk]
      : ["warn", s.location.sameDisk ? w.sameDisk : w.unknownDisk];
  return { last, auto, test, copy, target };
}

function Standing({ rows, title }: { readonly rows: readonly Row[]; readonly title: string }) {
  return (
    <section className="ch-backup__card ch-backup__standing" aria-label={title}>
      <dl>
        {rows.map((r) => (
          <div key={r.label} data-tone={r.tone}>
            <dt>{r.label}</dt>
            <dd>
              <span>{r.value}</span>
              {r.go && r.tone !== "good" && <a href={r.go.href}>{r.go.label}</a>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
interface Row {
  readonly label: string;
  readonly tone: Tone;
  readonly value: string;
  readonly go?: { readonly href: string; readonly label: string };
}

export function Backup({
  texts,
  narrow,
  emergencySheetHref,
}: {
  readonly texts: Texts;
  readonly narrow: boolean;
  readonly emergencySheetHref: string;
}) {
  const language = texts.language;
  const w: Words = language.startsWith("de") ? WORDS.de : WORDS.en;
  const routes = useMemo(() => backupApi("/api/backup", undefined, language), [language]);
  const state = useBackup(routes);
  const { answer } = state;

  // The state of the off-site copy, for the line on top; loads again after the page saved or removed the target.
  const [away, setAway] = useState<BackupOffsiteAnswer | null>(null);
  const loadAway = useCallback(() => {
    void backupOffsiteApi(OFFSITE, undefined, language)
      .load()
      .then(setAway, () => setAway(null));
  }, [language]);
  useEffect(loadAway, [loadAway, answer]);
  const fetcher = useCallback<typeof fetch>(
    async (input, init) => {
      const response = await fetch(input, init);
      if (init?.method && init.method !== "GET") loadAway();
      return response;
    },
    [loadAway],
  );

  const [open, setOpen] = useState<ReadonlySet<Folded>>(new Set());
  const toggle = (id: Folded, on?: boolean) => {
    setOpen((now) => {
      const next = new Set(now);
      if (on ?? !now.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  // A link to a folded section ("Change retention", "Turn on") opens it first.
  const reveal = (hash: string) => {
    const id = /^#backup-(test|plan|storage|location|offsite|restore)$/u.exec(hash)?.[1];
    if (id) toggle(id === "location" ? "storage" : (id as Folded), true);
  };
  useEffect(() => {
    reveal(window.location.hash);
  }, []);

  const s = answer && standing(answer, away, w, language);
  const hint: Record<Folded, string> | null = s &&
    answer && {
      test: answer.testPlan.active ? `${w.weeklyTest} · ${s.test[1]}` : s.test[1],
      plan: s.auto[1],
      storage: answer.storage.free === null ? "" : w.free(bytes(answer.storage.free, language)),
      offsite: s.target ?? w.notSet,
      restore: w.replaces,
    };

  const section = (p: BackupSectionProps): ReactNode => {
    if (p.id === "now" || p.id === "list")
      return (
        <section key={p.id} className="ch-backup__card" aria-labelledby={p.anchor}>
          <h2 id={p.anchor}>{p.title}</h2>
          {p.children}
        </section>
      );
    const body = `${p.anchor}-body`;
    // The location stands below the storage space, in the same row.
    if (p.id === "location")
      return (
        <div
          key={p.id}
          id={p.anchor}
          className="ch-backup__body"
          hidden={!open.has("storage")}
          data-joined
        >
          {p.children}
        </div>
      );
    const id = p.id;
    return (
      <section
        key={id}
        className="ch-backup__fold"
        data-section={id}
        id={`${p.anchor}-section`}
        aria-labelledby={p.anchor}
      >
        {id === "test" && <SectionTitle>{w.settings}</SectionTitle>}
        <Disclosure
          open={open.has(id)}
          onToggle={() => {
            toggle(id);
          }}
          controls={body}
          hint={hint?.[id]}
        >
          <span id={p.anchor}>{id === "storage" ? w.storage : p.title}</span>
        </Disclosure>
        <div id={body} className="ch-backup__body" hidden={!open.has(id)}>
          {p.children}
        </div>
      </section>
    );
  };

  const nameOf = (source: string) =>
    source === "database" ? w.database : source === "packages" ? w.packages : source;
  const notices = answer
    ? backupNotices(answer.status, answer.storage, { emergencySheetHref }).filter(
        (n) => !SAID_ABOVE.has(n.key),
      )
    : [];

  return (
    <div
      className="ch-backup"
      onClickCapture={(e: MouseEvent) => {
        const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#backup-"]');
        if (!link) return;
        e.preventDefault();
        reveal(link.hash);
        const to = link.hash.slice(1);
        requestAnimationFrame(() => {
          document.getElementById(to)?.scrollIntoView({ block: "start" });
        });
      }}
    >
      <BackupPage
        texts={texts}
        narrow={narrow}
        routes={routes}
        state={state}
        fetcher={fetcher}
        offsiteApi={OFFSITE}
        emergencySheetHref={emergencySheetHref}
        section={section}
        notices={
          <>
            {notices.map((n) => (
              <Notice key={n.key} tone={n.level}>
                {texts.t(n.text.key, n.text.values)}{" "}
                {n.key === "backup.emergency-sheet" && (
                  <a href={emergencySheetHref}>
                    {texts.t("workbench.backup.notice.emergency-sheet.go")}
                  </a>
                )}
              </Notice>
            ))}
            {s && (
              <Standing
                title={w.state}
                rows={[
                  { label: w.last, tone: s.last[0], value: s.last[1] },
                  {
                    label: w.auto,
                    tone: s.auto[0],
                    value: s.auto[1],
                    go: { href: "#backup-plan", label: w.turnOn },
                  },
                  {
                    label: w.test,
                    tone: s.test[0],
                    value: s.test[1],
                    go: { href: "#backup-test", label: s.test[0] === "bad" ? w.look : w.tryNow },
                  },
                  {
                    label: w.copy,
                    tone: s.copy[0],
                    value: s.copy[1],
                    go: { href: "#backup-offsite", label: s.copy[0] === "bad" ? w.look : w.setUp },
                  },
                ]}
              />
            )}
          </>
        }
        list={{
          content: (entry) => {
            const sources = entry.metadata?.sources;
            if (!sources) return "–";
            return sources.map((x) => nameOf(x.name)).join(", ");
          },
        }}
        storageFacts={
          answer
            ? [
                {
                  label: w.dataToday,
                  value: (
                    <>
                      {bytes(answer.storage.sourcesBytes, language)}{" "}
                      <span className="ba-backup__quiet">
                        (
                        {Object.entries(answer.storage.sources)
                          .map(([name, n]) => `${nameOf(name)} ${bytes(n, language)}`)
                          .join(", ")}
                        )
                      </span>
                    </>
                  ),
                },
              ]
            : []
        }
      />
    </div>
  );
}
