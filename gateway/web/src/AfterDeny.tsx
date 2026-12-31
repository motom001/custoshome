/** After a no: is that enough, or should more stop (#174)? And what is stopped now, with the way back. */
import { type ReactNode, useState } from "react";
import { Button } from "@basis-app/ui";
import { WORDS, type AccessLock, type Lang } from "./approvals.ts";

export interface Denied {
  readonly id: string;
  readonly what: string;
  readonly app: string;
  /** An API key asked, not an assistant. */
  readonly byKey: boolean;
}

function Option({
  tone,
  title,
  busy,
  disabled,
  onChoose,
  children,
}: {
  readonly tone: "warn" | "bad";
  readonly title: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onChoose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`ch-ap__option ch-ap__option--${tone}`}
      aria-busy={busy}
      disabled={disabled}
      onClick={onChoose}
    >
      <strong>{title}</strong>
      <span className="ch-ap__quiet">{children}</span>
    </button>
  );
}

export function AfterDeny({
  denied,
  lang,
  others,
  mayStopAll,
  busy,
  onDone,
  onLock,
  onStopAll,
}: {
  readonly denied: Denied;
  readonly lang: Lang;
  /** Requests that still wait. */
  readonly others: number;
  readonly mayStopAll: boolean;
  readonly busy: string | null;
  readonly onDone: () => void;
  readonly onLock: () => void;
  readonly onStopAll: () => void;
}) {
  const w = WORDS[lang];
  const [asks, setAsks] = useState(false);
  if (asks)
    return (
      <article className="ch-ap__card">
        <div className="ch-ap__body">
          <h3>{w.stopAsk}</h3>
          <ul className="ch-ap__covers">
            {w.stopWhat.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>{w.stopLasts}</p>
        </div>
        <div className="ch-ap__answers ch-ap__answers--main">
          <Button
            disabled={busy !== null}
            onClick={() => {
              setAsks(false);
            }}
          >
            {w.back}
          </Button>
          <Button
            kind="primary"
            className="ch-ap__delete"
            busy={busy === "stop"}
            disabled={busy !== null}
            onClick={onStopAll}
          >
            {w.stopNow}
          </Button>
        </div>
      </article>
    );
  return (
    <article className="ch-ap__card">
      <div className="ch-ap__body">
        <div className="ch-ap__result">
          <span className="ch-ap__sign ch-ap__tone--bad" aria-hidden="true">
            ✕
          </span>
          <div role="status">
            <p>
              <strong className="ch-ap__tone--bad">{w.outcome.denied}</strong>:{" "}
              <bdi>{denied.what}</bdi>
            </p>
            <p className="ch-ap__quiet">{w.deniedMeans}</p>
          </div>
        </div>
        <h3>{w.enough}</h3>
        <Option
          tone="warn"
          title={w.lock(denied.app)}
          busy={busy === "lock"}
          disabled={busy !== null}
          onChoose={onLock}
        >
          <strong className="ch-ap__tone--warn">{denied.byKey ? w.lockKey : w.lockAll}</strong>{" "}
          {w.lockHelp}
        </Option>
        {mayStopAll && (
          <Option
            tone="bad"
            title={w.stopAll}
            busy={false}
            disabled={busy !== null}
            onChoose={() => {
              setAsks(true);
            }}
          >
            {w.stopAllHelp}
          </Option>
        )}
        <p className="ch-ap__quiet">{w.mayAskAgain(denied.app)}</p>
      </div>
      <div className="ch-ap__answers ch-ap__answers--main">
        <Button kind="primary" disabled={busy !== null} onClick={onDone}>
          {others > 0 ? w.onlyThisNext(others) : w.onlyThis}
        </Button>
      </div>
    </article>
  );
}

/** Stands above everything else while something is stopped. */
export function Stopped({
  locks,
  stopped,
  mayEnd,
  lang,
  nameOf,
  busy,
  onUnlock,
  onEnd,
}: {
  readonly locks: readonly AccessLock[];
  readonly stopped: boolean;
  readonly mayEnd: boolean;
  readonly lang: Lang;
  readonly nameOf: (app: string | null) => string;
  readonly busy: string | null;
  readonly onUnlock: (id: string) => void;
  readonly onEnd: () => void;
}) {
  const w = WORDS[lang];
  const when = new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short" });
  if (locks.length === 0 && !stopped) return null;
  return (
    <div className="ch-ap__stopped">
      {stopped && (
        <div className="ch-ap__alarm ch-ap__alarm--bad">
          <strong>{w.allStopped}</strong>
          <span>{w.allStoppedHelp}</span>
          {mayEnd && (
            <Button busy={busy === "end"} disabled={busy !== null} onClick={onEnd}>
              {w.endStop}
            </Button>
          )}
        </div>
      )}
      {locks.map((l) => (
        <div key={l.id} className="ch-ap__alarm">
          <strong>{w.isLocked(nameOf(l.app))}</strong>
          <span>{w.isLockedHelp(when.format(l.since))}</span>
          <Button
            busy={busy === l.id}
            disabled={busy !== null}
            onClick={() => {
              onUnlock(l.id);
            }}
          >
            {w.unlock}
          </Button>
        </div>
      ))}
    </div>
  );
}
