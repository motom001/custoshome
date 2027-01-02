/**
 * A request that is done: answered on which device, or run out, and what the assistant did with it (#173). It keeps to
 * the "Calm pages" of basis-app: the state once and as in the list, a plan from its first step on, a log newest first.
 */
import { type ReactNode, type RefObject, useId, useState } from "react";
import { Disclosure, FollowButton, Tag, useFollow } from "@basis-app/ui";
import { Asked } from "./Asked.tsx";
import { Chips, RightsExcerpt } from "./RequestCard.tsx";
import {
  RESULT_TONE,
  WORDS,
  type Lang,
  type Past,
  type Result,
  type Run,
  deviceInWords,
  headline,
  inRows,
  kindInWords,
  resultOf,
  whenOf,
} from "./approvals.ts";

/** The state, in the list and on the page beside it. */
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

/** What runs: until when, and the button that ends it beside it. */
export function Running({
  until,
  left,
  lang,
  children,
}: {
  readonly until: number | undefined;
  readonly left: string | undefined;
  readonly lang: Lang;
  readonly children?: ReactNode;
}) {
  const w = WORDS[lang];
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="ch-ap__running">
      <p>
        <ResultTag result="runs" words={w.filter} />
        {until !== undefined && (
          <span>
            {w.until(time.format(until))}
            {left && `, ${left}`}
          </span>
        )}
      </p>
      {children}
    </div>
  );
}

/** "for 15 min on iPhone, Safari". */
function how(past: Past, lang: Lang): string {
  const w = WORDS[lang];
  if (past.outcome === "expired") return w.nobody;
  const device = past.device ? deviceInWords(past.device) : "";
  return [
    ...(past.how?.minutes ? [w.forMinutes(past.how.minutes)] : []),
    ...(past.how?.always ? [w.forGood] : []),
    ...(past.how?.along ? [w.along] : []),
    ...(past.how?.locked ? [w.withLock] : []),
    ...(device ? [w.onDevice(device)] : []),
  ].join(" ");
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
  const when = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  const { runs, own } = past;
  const isPlan = past.plan !== undefined;
  // A plan goes from its first step to its last; what a release was used for keeps coming, the newest first.
  const shown = isPlan ? runs?.latest.toReversed() : runs?.latest;
  const follow = useFollow<HTMLLIElement>(isPlan && past.open ? shown?.at(-1)?.id : undefined);
  const more = how(past, lang);
  const answered = [
    // Where the tag says that it runs or failed, the yes stands here.
    past.open || resultOf(past) !== past.outcome
      ? `${w.outcome[past.outcome]}${more && ` ${more}`}`
      : more,
    when.format(whenOf(past)),
    ...(isPlan && past.outcome === "allowed" && !past.open ? [w.planOver] : []),
  ].filter(Boolean);
  const newestOnly = runs && runs.count > runs.latest.length && (
    <p className="ch-ap__quiet">{w.ranNewest(runs.latest.length)}</p>
  );
  return (
    <article className="ch-ap__card ch-ap__card--done">
      <div className="ch-ap__body">
        <div className="ch-ap__result ch-ap__result--done">
          {past.open ? (
            <Running until={until} left={left} lang={lang}>
              {children}
            </Running>
          ) : (
            <ResultTag result={resultOf(past)} words={w.filter} />
          )}
          <p className="ch-ap__quiet">{answered.join(" · ")}</p>
        </div>
        {past.departs && (
          <p className="ch-ap__alarm">
            <strong>{w.departs}</strong>
          </p>
        )}
        <Asked request={past} chat={past.chat} app={app} lang={lang} />
        {!isPlan && headline(past, lang) !== past.title[lang] && (
          <p className="ch-ap__quiet">{past.title[lang]}</p>
        )}
        {past.table && <RightsExcerpt tables={past.table} departs={past.departs} lang={lang} />}
      </div>
      {own && (
        <section className="ch-ap__did">
          <h4>{w.did(app)}</h4>
          <RunList runs={[own]} lang={lang} named={false} />
        </section>
      )}
      {runs && shown && (
        <section className="ch-ap__did">
          <h4>{own ? w.didAfter(app) : w.did(app)}</h4>
          {runs.count === 0 ? (
            <p className="ch-ap__quiet">{w.didNothing(app)}</p>
          ) : (
            <>
              <p className="ch-ap__quiet">
                {isPlan
                  ? w.calls(runs.count, runs.failed)
                  : // What failed changed nothing.
                    w.ran(runs.count - runs.failed, runs.failed)}
              </p>
              {isPlan && newestOnly}
              <RunList runs={shown} lang={lang} named last={follow.ref} />
              {!isPlan && newestOnly}
              <FollowButton follow={follow}>{w.newest}</FollowButton>
            </>
          )}
        </section>
      )}
    </article>
  );
}

/** What ran without asking, in the order given. The same several times in a row is one line. */
export function RunList({
  runs,
  lang,
  named,
  last,
}: {
  readonly runs: readonly Run[];
  readonly lang: Lang;
  /** Not where the name of the release says already what each run is. */
  readonly named: boolean;
  /** Belongs to the last line. */
  readonly last?: RefObject<HTMLLIElement | null>;
}) {
  const rows = inRows(runs);
  return (
    <ul className="ch-ap__ran">
      {rows.map((row, i) => (
        // By its place: a line that grows keeps what is unfolded, whichever end the new run comes to.
        <RunRow
          key={last ? i : i - rows.length}
          row={row}
          lang={lang}
          named={named}
          place={i === rows.length - 1 ? last : undefined}
        />
      ))}
    </ul>
  );
}

function RunRow({
  row,
  lang,
  named,
  place,
}: {
  readonly row: readonly [Run, ...Run[]];
  readonly lang: Lang;
  readonly named: boolean;
  readonly place: RefObject<HTMLLIElement | null> | undefined;
}) {
  const w = WORDS[lang];
  const id = useId();
  const [open, setOpen] = useState(false);
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  const [run] = row;
  const several = row.length > 1;
  // What a tool gives out is for experts, except why it failed and where nothing else says what happened.
  const plain = !several && (run.failed || !named) ? run.answer : "";
  const title = named ? kindInWords(run.title, run.choices, lang) : plain || run.title[lang];
  const details = row.map((r) => ({ ...r, answer: plain ? "" : r.answer }));
  return (
    <li ref={place}>
      <time dateTime={new Date(run.at).toISOString()}>{time.format(run.at)}</time>
      {run.rights && <Chips rights={run.rights} lang={lang} />}
      <div>
        {details.some((r) => r.answer || r.input) ? (
          <Disclosure
            shape="row"
            open={open}
            onToggle={() => {
              setOpen(!open);
            }}
            controls={id}
          >
            <bdi>{title}</bdi>
            {several && <span className="ch-ap__quiet"> {w.times(row.length)}</span>}
          </Disclosure>
        ) : (
          <p>
            <bdi>{title}</bdi>
            {several && <span className="ch-ap__quiet"> {w.times(row.length)}</span>}
          </p>
        )}
        {run.failed && <p className="ch-ap__quiet ch-ap__tone--bad">{w.failed}</p>}
        {named && plain && (
          <p className="ch-ap__quiet">
            <bdi>{plain}</bdi>
          </p>
        )}
        {run.extra && (
          <p
            className={
              run.rights?.includes("D") ? "ch-ap__quiet ch-ap__tone--warn" : "ch-ap__quiet"
            }
          >
            {w.extra}
          </p>
        )}
        <div id={id} className="ch-ap__run-details" hidden={!open}>
          {details.map((r) => (
            <div key={r.id}>
              {several && <p className="ch-ap__quiet">{time.format(r.at)}</p>}
              {r.answer && (
                <p className="ch-ap__quiet">
                  <bdi>{r.answer}</bdi>
                </p>
              )}
              {r.input && (
                <p className="ch-ap__quiet">
                  <bdi>{r.input}</bdi>
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </li>
  );
}
