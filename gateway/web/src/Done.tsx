/** The list "Done": what was answered on which device, or has run out, and what the assistant did with it (#173). */
import { type ReactNode, useState } from "react";
import { Button } from "@basis-app/ui";
import { Chips, RightsExcerpt } from "./RequestCard.tsx";
import {
  OUTCOME_TONE,
  WORDS,
  type Lang,
  type Past,
  type Run,
  deviceInWords,
  grouped,
  headline,
  kindInWords,
} from "./approvals.ts";

const SIGN = { allowed: "✓", denied: "✕", expired: "!" } as const;
const whenOf = (p: Past) => p.at ?? p.until;

/** "Allowed for 15 min on iPhone, Safari". */
function Result({ past, lang }: { readonly past: Past; readonly lang: Lang }) {
  const w = WORDS[lang];
  const device = past.device ? deviceInWords(past.device) : "";
  const more = [
    ...(past.how?.minutes ? [w.forMinutes(past.how.minutes)] : []),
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

export function DoneList({
  done,
  chosen,
  lang,
  now,
  onChoose,
}: {
  readonly done: readonly Past[];
  readonly chosen: string | undefined;
  readonly lang: Lang;
  readonly now: number;
  readonly onChoose: (id: string) => void;
}) {
  const w = WORDS[lang];
  const [chat, setChat] = useState("");
  const [outcome, setOutcome] = useState("");
  const chats = [...new Set(done.flatMap((p) => p.chat ?? []))];
  const shown = done.filter(
    (p) => (chat === "" || p.chat === chat) && (outcome === "" || p.outcome === outcome),
  );
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  const day = new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long" });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const dayOf = (p: Past) => {
    const date = new Date(whenOf(p)).toDateString();
    if (date === new Date(now).toDateString()) return w.today;
    return date === yesterday.toDateString() ? w.yesterday : day.format(whenOf(p));
  };
  if (done.length === 0) return <p className="ch-ap__quiet">{w.doneNone}</p>;
  const choice = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    options: ReactNode,
  ) => (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => {
        onChange(e.currentTarget.value);
      }}
    >
      {options}
    </select>
  );
  return (
    <>
      <div className="ch-ap__filters">
        {choice(
          w.chats,
          chat,
          setChat,
          <>
            <option value="">{w.allChats}</option>
            {chats.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </>,
        )}
        {choice(
          w.outcomes,
          outcome,
          setOutcome,
          <>
            <option value="">{w.allOutcomes}</option>
            {(["allowed", "denied", "expired"] as const).map((o) => (
              <option key={o} value={o}>
                {w.outcome[o]}
              </option>
            ))}
          </>,
        )}
      </div>
      {shown.length === 0 && <p className="ch-ap__quiet">{w.doneNoMatch}</p>}
      <ul className="ch-ap__groups">
        {grouped(shown, dayOf).map(([name, all]) => (
          <li key={name}>
            <p className="ch-ap__group">
              <strong>{name}</strong>
            </p>
            {all.map((p) => (
              <button
                key={p.id}
                type="button"
                className="ch-ap__item ch-ap__item--done"
                aria-current={p.id === chosen}
                onClick={() => {
                  onChoose(p.id);
                }}
              >
                <Sign past={p} />
                <span>
                  <span className="ch-ap__item-head">
                    <strong>
                      <bdi>{headline(p, lang)}</bdi>
                    </strong>
                    <span className="ch-ap__quiet">{time.format(whenOf(p))}</span>
                  </span>
                  <span className="ch-ap__quiet">
                    <Result past={p} lang={lang} />
                  </span>
                  <span className="ch-ap__quiet">
                    {p.chat ? (
                      <>
                        {w.chat}: <bdi>{p.chat}</bdi>
                      </>
                    ) : (
                      w.noChatGroup
                    )}
                  </span>
                </span>
              </button>
            ))}
          </li>
        ))}
      </ul>
      <p className="ch-ap__quiet">{w.doneKept}</p>
    </>
  );
}

export function DoneCard({
  past,
  lang,
  app,
  onBack,
}: {
  readonly past: Past;
  readonly lang: Lang;
  readonly app: string;
  /** On a phone, where the list is not beside it. */
  readonly onBack: (() => void) | undefined;
}) {
  const w = WORDS[lang];
  const when = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  const { runs } = past;
  const isPlan = past.plan !== undefined;
  return (
    <>
      {onBack && (
        <Button kind="link" onClick={onBack}>
          ‹ {w.toList}
        </Button>
      )}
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
        {runs && (
          <section className="ch-ap__did">
            <h4>{w.did(app)}</h4>
            {runs.count === 0 ? (
              <p className="ch-ap__quiet">{w.didNothing(app)}</p>
            ) : (
              <>
                <p className="ch-ap__quiet">
                  {(isPlan ? w.calls : w.ran)(runs.count, runs.failed)}
                </p>
                <RunList runs={runs.latest} lang={lang} named />
                {runs.count > runs.latest.length && (
                  <p className="ch-ap__quiet">{w.ranNewest(runs.latest.length)}</p>
                )}
              </>
            )}
          </section>
        )}
      </article>
    </>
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
