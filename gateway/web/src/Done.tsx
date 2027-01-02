/** A request that is done: answered on which device, or run out, and what the assistant did with it (#173). */
import type { ReactNode } from "react";
import { Chips, RightsExcerpt } from "./RequestCard.tsx";
import {
  OUTCOME_TONE,
  WORDS,
  type Lang,
  type Past,
  type Run,
  deviceInWords,
  headline,
  kindInWords,
  whenOf,
} from "./approvals.ts";

const SIGN = { allowed: "✓", denied: "✕", expired: "!" } as const;

/** "Allowed for 15 min on iPhone, Safari". */
function Result({ past, lang }: { readonly past: Past; readonly lang: Lang }) {
  const w = WORDS[lang];
  const device = past.device ? deviceInWords(past.device) : "";
  const more = [
    ...(past.by ? [w.by(past.by)] : []),
    ...(past.how?.minutes ? [w.forMinutes(past.how.minutes)] : []),
    ...(past.how?.always ? [w.forGood] : []),
    ...(past.how?.along ? [w.along] : []),
    ...(past.how?.locked ? [w.withLock] : []),
    ...(device ? [w.onDevice(device)] : []),
  ].join(" ");
  return (
    <>
      <strong className={`ch-ap__tone--${OUTCOME_TONE[past.outcome]}`}>
        {w.outcome[past.outcome]}
      </strong>
      {past.outcome === "expired" ? `. ${w.nobody}` : more && ` ${more}`}
    </>
  );
}

function Sign({ past }: { readonly past: Past }) {
  return (
    <span className={`ch-ap__sign ch-ap__tone--${OUTCOME_TONE[past.outcome]}`} aria-hidden="true">
      {SIGN[past.outcome]}
    </span>
  );
}

export function DoneCard({
  past,
  lang,
  app,
  children,
}: {
  readonly past: Past;
  readonly lang: Lang;
  readonly app: string;
  /** While its plan or release runs: the button that ends it. */
  readonly children?: ReactNode;
}) {
  const w = WORDS[lang];
  const when = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  const { runs, own } = past;
  const isPlan = past.plan !== undefined;
  return (
    <article className="ch-ap__card ch-ap__card--done">
      <div className="ch-ap__body">
        <div className="ch-ap__result">
          <Sign past={past} />
          <div>
            <p>
              <Result past={past} lang={lang} />
            </p>
            <p className="ch-ap__quiet">
              {when.format(whenOf(past))}
              {past.outcome === "allowed" &&
                (isPlan
                  ? ` · ${past.open ? w.planOpen : w.planOver}`
                  : past.open
                    ? ` · ${w.releaseOpen}`
                    : "")}
            </p>
          </div>
        </div>
        {past.departs && (
          <p className="ch-ap__alarm">
            <strong>{w.departs}</strong>
          </p>
        )}
        <p className="ch-ap__who">
          <strong>{app}</strong>,{" "}
          {past.chat ? (
            <bdi>{w.from(past.chat)}</bdi>
          ) : (
            <span className="ch-ap__unsaid">{w.noChat}</span>
          )}
        </p>
        <h3>
          <bdi>{headline(past, lang)}</bdi>
        </h3>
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
      {past.open && children && <p>{children}</p>}
      {runs && (
        <section className="ch-ap__did">
          <h4>{own ? w.didAfter(app) : w.did(app)}</h4>
          {runs.count === 0 ? (
            <p className="ch-ap__quiet">{w.didNothing(app)}</p>
          ) : (
            <>
              <p className="ch-ap__quiet">{(isPlan ? w.calls : w.ran)(runs.count, runs.failed)}</p>
              <RunList runs={runs.latest} lang={lang} named />
              {runs.count > runs.latest.length && (
                <p className="ch-ap__quiet">{w.ranNewest(runs.latest.length)}</p>
              )}
            </>
          )}
        </section>
      )}
    </article>
  );
}

/** What ran without asking, newest first. */
export function RunList({
  runs,
  lang,
  named,
}: {
  readonly runs: readonly Run[];
  readonly lang: Lang;
  /** Not where the name of the release says already what each run is. */
  readonly named: boolean;
}) {
  const w = WORDS[lang];
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  return (
    <ul className="ch-ap__ran">
      {runs.map((run) => (
        <li key={run.id}>
          <time dateTime={new Date(run.at).toISOString()}>{time.format(run.at)}</time>
          {run.rights && <Chips rights={run.rights} lang={lang} />}
          <div>
            {run.failed && <p className="ch-ap__tone--bad">{w.failed}</p>}
            {named && <p>{kindInWords(run.title, run.choices, lang)}</p>}
            {run.answer && (
              <p>
                <bdi>{run.answer}</bdi>
              </p>
            )}
            {run.input && (
              <p className="ch-ap__quiet">
                <bdi>{run.input}</bdi>
              </p>
            )}
            {run.extra && (
              <p
                className={
                  run.rights?.includes("D")
                    ? "ch-ap__small ch-ap__tone--warn"
                    : "ch-ap__small ch-ap__quiet"
                }
              >
                {w.extra}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
