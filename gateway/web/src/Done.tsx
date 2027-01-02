/**
 * A request that is done: what was answered and what became of it, side by side, then what the assistant did with it
 * (#173). It keeps to the "Calm pages" of basis-app: a plan goes from its first step on, a release shows the newest
 * first, the same several times is one line, and what an expert looks for unfolds.
 */
import { type ReactNode, type RefObject, useId, useState } from "react";
import { Disclosure, FollowButton, Tag, useFollow } from "@basis-app/ui";
import { Asked, Who } from "./Asked.tsx";
import { RightsExcerpt } from "./RequestCard.tsx";
import {
  RESULT_TONE,
  RIGHTS,
  WORDS,
  type Lang,
  type Past,
  type Release,
  type Result,
  type RightsTable,
  type Run,
  type Runs,
  deviceInWords,
  inRows,
  inWords,
  isKey,
  isPlainChoice,
  kindInWords,
  manyInWords,
  releaseInWords,
  whenOf,
  withoutSystem,
} from "./approvals.ts";

/** The state in the list. */
export function ResultTag({
  result,
  words,
}: {
  readonly result: Result | "runs";
  readonly words: Readonly<Record<Result | "runs", string>>;
}) {
  return (
    <Tag small tone={result === "runs" ? "info" : RESULT_TONE[result]}>
      {words[result]}
    </Tag>
  );
}

const SIGNS = {
  good: "M8 12.5l2.7 2.7L16 9.5",
  bad: "M9 9l6 6M15 9l-6 6",
  warn: "M12 7.5v5.5M12 16.3v.2",
} as const;
type Sign = keyof typeof SIGNS | "runs";

function StateSign({ sign }: { readonly sign: Sign }) {
  return (
    <svg
      className={`ch-ap__state-sign ch-ap__tone--${sign}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" {...(sign === "runs" && { strokeDasharray: "4 3.85" })} />
      {sign === "runs" ? (
        <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
      ) : (
        <path d={SIGNS[sign]} />
      )}
    </svg>
  );
}

function State({
  sign,
  title,
  about,
}: {
  readonly sign: Sign;
  readonly title: ReactNode;
  readonly about: readonly (string | false | undefined)[];
}) {
  const said = about.filter(Boolean).join(" · ");
  return (
    <div className="ch-ap__state">
      <StateSign sign={sign} />
      <div>
        <p>{sign === "runs" ? title : <strong>{title}</strong>}</p>
        {said && <p className="ch-ap__quiet">{said}</p>}
      </div>
    </div>
  );
}

/** What was answered: when, for how long, and on which device. */
function how(past: Past, lang: Lang): (string | undefined)[] {
  const w = WORDS[lang];
  const at = whenOf(past);
  const today = new Date(at).toDateString() === new Date().toDateString();
  const when = new Intl.DateTimeFormat(lang, {
    ...(today ? {} : { dateStyle: "medium" }),
    timeStyle: "short",
  });
  return [
    when.format(at),
    past.by ? w.by(past.by) : undefined,
    past.outcome === "expired" ? w.nobody : undefined,
    // While it runs, the time it ends stands beside it.
    past.how?.minutes && !past.open ? w.forMinutes(past.how.minutes) : undefined,
    past.how?.always ? w.forGood : undefined,
    past.how?.along ? w.along : undefined,
    past.how?.locked ? w.withLock : undefined,
    past.device ? deviceInWords(past.device) : undefined,
  ];
}

const ANSWER_SIGN = { allowed: "good", denied: "bad", expired: "warn" } as const;

/** What became of a yes: it runs until then, it is over, or its one call went this way. */
function Became({
  past,
  until,
  left,
  lang,
}: {
  readonly past: Pick<Past, "plan" | "open" | "runs" | "own" | "how">;
  readonly until: number | undefined;
  readonly left: string | undefined;
  readonly lang: Lang;
}) {
  const w = WORDS[lang];
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  const { runs, own } = past;
  const count = runs?.count ?? 0;
  if (past.open)
    return (
      <State
        sign="runs"
        title={<ResultTag result="runs" words={w.filter} />}
        about={
          past.plan === undefined
            ? [until !== undefined && w.until(time.format(until)), left]
            : [w.soFar(count, runs?.failed ?? 0)]
        }
      />
    );
  if (runs) {
    const last = runs.latest[0];
    return (
      <State
        sign={runs.failed ? "bad" : "good"}
        title={past.plan === undefined ? w.releaseOver : w.planOver}
        about={[last && w.until(time.format(last.at)), w.wentWell(count, runs.failed)]}
      />
    );
  }
  if (!own) return null;
  return (
    <State
      sign={own.failed ? "bad" : "good"}
      title={own.failed ? w.failed : own.unchanged ? w.nothingToChange : w.carriedOut}
      about={[time.format(own.at)]}
    />
  );
}

export function DoneCard({
  past,
  lang,
  app,
  until,
  left,
  children,
}: {
  readonly past: Past;
  readonly lang: Lang;
  readonly app: string;
  /** While its plan or release runs: until when, and how long that still is. */
  readonly until?: number | undefined;
  readonly left?: string | undefined;
  /** While its plan or release runs: the button that ends it. */
  readonly children?: ReactNode;
}) {
  const w = WORDS[lang];
  const { runs, own } = past;
  const isPlan = past.plan !== undefined;
  const released = !isPlan && runs !== undefined;
  const all = released && own ? [...runs.latest, own] : (runs?.latest ?? (own ? [own] : []));
  return (
    <article className="ch-ap__card ch-ap__card--done">
      <div className="ch-ap__body">
        <div className="ch-ap__states">
          <State
            sign={ANSWER_SIGN[past.outcome]}
            title={w.outcome[past.outcome]}
            about={how(past, lang)}
          />
          <Became past={past} until={until} left={left} lang={lang} />
          {children && <div className="ch-ap__end">{children}</div>}
        </div>
        {past.departs && (
          <p className="ch-ap__alarm">
            <strong>{w.departs}</strong>
          </p>
        )}
        {released ? (
          <Released
            what={
              past.how?.kind
                ? kindInWords(past.title, past.table?.[0]?.rows[0]?.choices ?? [], lang)
                : w.anyChange
            }
            app={app}
            byKey={isKey(past.app)}
            chat={past.chat}
            system={past.scopeTitle[lang]}
            lang={lang}
          />
        ) : (
          <Asked request={past} chat={past.chat} app={app} byKey={isKey(past.app)} lang={lang} />
        )}
      </div>
      <Did
        title={released ? w.ranUnasked : isPlan && past.open ? w.doesNow(app) : w.did(app)}
        runs={all}
        of={runs}
        steps={isPlan}
        now={isPlan && past.open === true}
        nothing={past.outcome === "allowed" ? w.didNothing(app) : undefined}
        systems={past.table?.map((t) => t.system[lang]) ?? [past.scopeTitle[lang]]}
        lang={lang}
      >
        {past.table && (
          <Allowed
            table={past.table}
            title={
              past.outcome !== "allowed" ? w.askedFor : past.open ? w.allowedNow : w.allowedThen
            }
            departs={past.departs}
            lang={lang}
          />
        )}
      </Did>
    </article>
  );
}

/** A release whose request is no longer kept. */
export function ReleaseCard({
  release,
  lang,
  app,
  left,
  children,
}: {
  readonly release: Release;
  readonly lang: Lang;
  readonly app: string;
  readonly left: string | undefined;
  readonly children: ReactNode;
}) {
  const w = WORDS[lang];
  return (
    <article className="ch-ap__card">
      <div className="ch-ap__body">
        <div className="ch-ap__states">
          <Became past={{ open: true }} until={release.until} left={left} lang={lang} />
          <div className="ch-ap__end">{children}</div>
        </div>
        <Released
          what={releaseInWords(release, lang)}
          app={app}
          byKey={isKey(release.app)}
          chat={release.chat}
          system={release.scopeTitle[lang]}
          lang={lang}
        />
      </div>
      <Did
        title={w.ranUnasked}
        runs={release.runs?.latest ?? []}
        of={release.runs}
        steps={false}
        now={false}
        nothing={w.didNothing(app)}
        systems={[release.scopeTitle[lang]]}
        lang={lang}
      />
    </article>
  );
}

/** What a release lets through, and for whom. */
function Released({
  what,
  app,
  byKey,
  chat,
  system,
  lang,
}: {
  readonly what: string;
  readonly app: string;
  readonly byKey: boolean;
  readonly chat: string | undefined;
  readonly system: string;
  readonly lang: Lang;
}) {
  return (
    <div>
      <h3>
        <bdi>{withoutSystem(what, [system])}</bdi>
      </h3>
      <p className="ch-ap__who">
        <Who app={app} chat={chat} byKey={byKey} lang={lang} /> · {system}
      </p>
    </div>
  );
}

/** What ran, and what was allowed below it. */
function Did({
  title,
  runs,
  of,
  steps,
  now,
  nothing,
  systems,
  lang,
  children,
}: {
  readonly title: string;
  /** Newest first. */
  readonly runs: readonly Run[];
  /** With the number of all, where only the newest are here. */
  readonly of: Runs | undefined;
  /** A plan goes from its first step to its last; what a release is used for keeps coming, the newest first. */
  readonly steps: boolean;
  /** It goes on at the last line. */
  readonly now: boolean;
  /** Said where nothing ran; undefined: nothing could. */
  readonly nothing: string | undefined;
  readonly systems: readonly string[];
  readonly lang: Lang;
  readonly children?: ReactNode;
}) {
  const w = WORDS[lang];
  const rows = inRows(steps ? runs.toReversed() : runs);
  const follow = useFollow<HTMLLIElement>(now ? runs[0]?.id : undefined);
  const newestOnly = of && of.count > of.latest.length && (
    <p className="ch-ap__quiet">{w.ranNewest(of.latest.length)}</p>
  );
  if (rows.length === 0 && nothing === undefined && !children) return null;
  return (
    <section className="ch-ap__did">
      {(rows.length > 0 || nothing !== undefined) && <h4>{title}</h4>}
      {rows.length === 0 && nothing !== undefined && <p className="ch-ap__quiet">{nothing}</p>}
      {steps && newestOnly}
      <ul className="ch-ap__ran">
        {rows.map((row, i) => {
          const last = i === rows.length - 1;
          return (
            // By its place: a line that grows keeps what is unfolded, whichever end the new run comes to.
            <RunRow
              key={steps ? i : i - rows.length}
              row={row}
              newestFirst={!steps}
              now={now && last}
              systems={systems}
              lang={lang}
              place={last ? follow.ref : undefined}
            />
          );
        })}
        {children}
      </ul>
      {!steps && newestOnly}
      <FollowButton follow={follow}>{w.newest}</FollowButton>
    </section>
  );
}

const TARGETS_NAMED = 3;

function RunRow({
  row,
  newestFirst,
  now,
  systems,
  lang,
  place,
}: {
  readonly row: readonly [Run, ...Run[]];
  readonly newestFirst: boolean;
  readonly now: boolean;
  readonly systems: readonly string[];
  readonly lang: Lang;
  readonly place: RefObject<HTMLLIElement | null> | undefined;
}) {
  const w = WORDS[lang];
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  const [run] = row;
  const several = row.length > 1;
  const targets = [...new Set(row.flatMap((r) => (r.target ? [r.target] : [])))];
  const rest = targets.length - TARGETS_NAMED;
  const many = rest > 0 ? manyInWords(targets.length, run.targetBy, lang) : undefined;
  const expert = run.choices.filter((c) => !isPlainChoice(c)).map((c) => inWords(c, lang));
  const about = [
    // The letters of the rights are gone here, but deleting is never left unsaid.
    run.rights?.includes("D") ? w.rights.D : undefined,
    run.choices
      .filter(isPlainChoice)
      .map((c) => inWords(c, lang))
      .join(", "),
    many
      ? `${systems.length === 1 ? `${systems[0]!.split(": ")[0]!}, ` : ""}${many}`
      : targets.slice(0, TARGETS_NAMED).join(", ") + (rest > 0 ? ` ${w.andMore(rest)}` : ""),
    several && newestFirst ? w.since(time.format(row.at(-1)!.at)) : undefined,
  ].filter(Boolean);
  const count = [several && w.times(row.length), run.unchanged && w.unchanged].filter(Boolean);
  return (
    <Line
      place={place}
      time={run.at}
      now={now}
      lang={lang}
      title={
        <>
          <bdi>{withoutSystem(run.title[lang], systems)}</bdi>
          {count.length > 0 && <span className="ch-ap__count"> {count.join(", ")}</span>}
        </>
      }
      about={
        <>
          {about.length > 0 && <bdi>{about.join(" · ")}</bdi>}
          {run.failed && (
            <span className="ch-ap__tone--bad">
              {w.failed}
              {!several && run.answer && `: ${run.answer}`}
            </span>
          )}
          {run.extra && (
            <span className={run.rights?.includes("D") ? "ch-ap__tone--warn" : undefined}>
              {w.extra}
            </span>
          )}
        </>
      }
    >
      {expert.length > 0 && (
        <p>
          <bdi>{expert.join(", ")}</bdi>
        </p>
      )}
      {row.map((r) => (
        <div key={r.id}>
          {several && <p>{time.format(r.at)}</p>}
          {r.answer && (several || !r.failed) && (
            <p>
              <bdi>{r.answer}</bdi>
            </p>
          )}
          {r.input && (
            <p>
              <bdi>{r.input}</bdi>
            </p>
          )}
        </div>
      ))}
    </Line>
  );
}

/** What the yes covered, or what was asked for. */
function Allowed({
  table,
  title,
  departs,
  lang,
}: {
  readonly table: readonly RightsTable[];
  readonly title: string;
  readonly departs: boolean | undefined;
  readonly lang: Lang;
}) {
  const list = new Intl.ListFormat(lang);
  const about = table.map((t) => {
    const rights = RIGHTS.filter((r) => t.rows.some((row) => row.rights.includes(r)));
    // A connection named like its package is not named twice.
    const system = t.system[lang].replace(/^(.+): \1$/u, "$1");
    return `${system}: ${list.format(rights.map((r) => WORDS[lang].rights[r]))}`;
  });
  return (
    <Line lang={lang} title={title} about={<bdi>{about.join(" · ")}</bdi>}>
      <RightsExcerpt tables={table} departs={departs} lang={lang} />
    </Line>
  );
}

/** One line that unfolds. */
function Line({
  title,
  about,
  time,
  now = false,
  lang,
  place,
  children,
}: {
  readonly title: ReactNode;
  readonly about: ReactNode;
  readonly time?: number;
  readonly now?: boolean;
  readonly lang: Lang;
  readonly place?: RefObject<HTMLLIElement | null> | undefined;
  readonly children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <li ref={place} className={now ? "ch-ap__line--now" : undefined}>
      {now && <StateSign sign="runs" />}
      <Disclosure
        shape="row"
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
        controls={id}
      >
        {time !== undefined && (
          <time dateTime={new Date(time).toISOString()}>
            {new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" }).format(time)}
          </time>
        )}
        <span className="ch-ap__line-text">
          <span>{title}</span>
          <span className="ch-ap__line-about">{about}</span>
        </span>
      </Disclosure>
      <div id={id} className="ch-ap__line-more" hidden={!open}>
        {children}
      </div>
    </li>
  );
}
