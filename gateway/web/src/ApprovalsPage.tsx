/**
 * "Approvals" (#149, #158): what waits for this person's yes, one card at a time with arrows to the others, what
 * runs without asking for now, and the notifications of this device. A page of its own instead of the one of
 * `@basis-app/workbench`, because only CustosHome knows kinds of changes and plans; it talks to the same routes.
 */
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, Notice, SectionTitle, Tag } from "@basis-app/ui";
import {
  PageHead,
  type PushAnswer,
  type Texts,
  browserPush,
  countsChangedOnChange,
  deviceName,
} from "@basis-app/workbench";
import { Fold } from "./Fold.tsx";
import { RequestCard } from "./RequestCard.tsx";
import {
  WORDS,
  type Answer,
  type Lang,
  type Release,
  type Reply,
  type Request,
  type Said,
  type Send,
  headline,
  kindInWords,
  minutesLeft,
} from "./approvals.ts";

const API = "/api/approvals";
const PUSH_API = "/api/push";
const EVERY_MS = 3000;

/** The id the server gives a device: the SHA-256 of its address at the push service. */
async function deviceIdOf(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export function ApprovalsPage({
  texts,
  narrow = false,
  over,
}: {
  readonly texts: Texts;
  readonly narrow?: boolean;
  /** Over the title; default the name of the Workbench. */
  readonly over?: string;
}) {
  const t = texts.t;
  const lang: Lang = texts.language.startsWith("de") ? "de" : "en";
  const w = WORDS[lang];
  const id = useId();
  const send = useCallback<Send>(
    (url, method = "GET", body) =>
      fetch(url, {
        method,
        credentials: "same-origin",
        headers: {
          accept: "application/json",
          "accept-language": texts.language,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    [texts.language],
  );
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const counted = useMemo(() => countsChangedOnChange(), []);

  const load = useCallback(async () => {
    try {
      const response = await send(API);
      if (!response.ok) throw new Error(String(response.status));
      const next = (await response.json()) as Answer;
      setAnswer(next);
      setNow(Date.now());
      setFailed(false);
      counted(next.waiting.length);
    } catch {
      setFailed(true);
    }
  }, [counted, send]);

  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== "hidden") void load();
    };
    look();
    document.addEventListener("visibilitychange", look);
    const timer = setInterval(look, EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", look);
      clearInterval(timer);
    };
  }, [load]);

  // One request at a time (#172). The one a notification opened comes first.
  const wanted = location.hash.slice(1);
  const [chosen, setChosen] = useState<{ id: string; at: number; byItself: boolean }>({
    id: wanted,
    at: 0,
    byItself: false,
  });
  const answered = useRef(new Set<string>());
  const waiting = answer?.waiting ?? [];
  const found = waiting.findIndex((r) => r.id === chosen.id);
  const at = found >= 0 ? found : Math.min(chosen.at, Math.max(0, waiting.length - 1));
  const request = waiting[at];
  const [vanished, setVanished] = useState(false);
  useEffect(() => {
    if (!request || (request.id === chosen.id && at === chosen.at)) return;
    // Another request takes the place of one that is gone. Not by an answer from here: the page says so.
    const gone = chosen.id !== "" && request.id !== chosen.id;
    if (gone) setVanished(!answered.current.has(chosen.id));
    setChosen({ id: request.id, at, byItself: gone || chosen.byItself });
  }, [at, chosen, request]);
  const turn = (to: number) => {
    const next = waiting[to];
    if (!next) return;
    setVanished(false);
    setSaid(null);
    setChosen({ id: next.id, at: to, byItself: false });
  };

  const act = async (key: string, url: string, method: string, body: unknown, done: Said) => {
    setBusy(key);
    setSaid(null);
    try {
      const response = await send(url, method, body);
      if (response.ok) setSaid(done);
      else {
        const problem = (await response.json().catch(() => null)) as { error?: string } | null;
        setSaid({ tone: "bad", text: problem?.error ?? t("workbench.approvals.failed") });
      }
    } catch {
      setSaid({ tone: "bad", text: t("workbench.approvals.failed") });
    } finally {
      await load();
      setBusy(null);
    }
  };
  const nameOf = (app: string | null) => app ?? t("workbench.approvals.assistant");
  const time = (at: number) =>
    new Intl.DateTimeFormat(texts.language, { hour: "2-digit", minute: "2-digit" }).format(at);
  const reply = (r: Request, key: string, how: Reply) => {
    const what = headline(r, lang);
    answered.current.add(r.id);
    void act(
      key,
      `${API}/${encodeURIComponent(how === "kind" ? `${r.id}~kind` : r.id)}`,
      "POST",
      { allow: how !== "deny", ...(typeof how === "number" ? { releaseMinutes: how } : {}) },
      how === "deny"
        ? { tone: "info", text: w.refused(what) }
        : how === "kind"
          ? { tone: "good", text: w.sameSaid(answer?.sameMinutes ?? 0) }
          : { tone: "good", text: w.done(what) },
    );
  };
  const releaseInWords = (r: Release) =>
    r.sameKind
      ? kindInWords(r.sameKind.title, r.sameKind.choices, lang)
      : r.scope === "custoshome.plan"
        ? w.plan(r.scopeTitle[lang])
        : w.anyChange;

  return (
    <div className={`ch-ap${narrow && request ? " ch-ap--card" : ""}`}>
      <div className="ch-ap__title">
        <PageHead
          title={t("workbench.area.approvals.name")}
          texts={texts}
          narrow={narrow}
          {...(over === undefined ? {} : { over })}
        >
          {!request && <p>{w.lead}</p>}
        </PageHead>
      </div>
      {failed && <Notice tone="bad">{t("workbench.approvals.load-failed")}</Notice>}
      {said && (
        <div className="ch-ap__said">
          <Notice tone={said.tone}>{said.text}</Notice>
        </div>
      )}

      {request && vanished && <Notice tone="info">{w.vanished}</Notice>}

      <section aria-label={t("workbench.approvals.waiting")}>
        {answer && !request && <p className="ch-ap__quiet">{wanted && !said ? w.gone : w.none}</p>}
        {answer && request && (
          <Pager
            at={at}
            count={waiting.length}
            left={t("workbench.approvals.left", { minutes: minutesLeft(request.until, now) })}
            lang={lang}
            onTurn={turn}
          />
        )}
        {answer && request && (
          <RequestCard
            key={request.id}
            request={request}
            texts={texts}
            lang={lang}
            app={nameOf(request.app)}
            busy={busy}
            waitABit={chosen.id !== "" && (chosen.byItself || chosen.id !== request.id)}
            minutes={
              request.deletes || request.reads || request.always ? [] : answer.releaseMinutes
            }
            sameMinutes={request.sameKind ? answer.sameMinutes : 0}
            others={
              waiting.filter(
                (o) => o !== request && o.sameKind && o.sameKind.id === request.sameKind?.id,
              ).length
            }
            onReply={(key, how) => {
              reply(request, key, how);
            }}
            onFile={async (file) => {
              const url = `${API}/${encodeURIComponent(request.id)}/file?name=${encodeURIComponent(file.name)}`;
              const { status } = await fetch(url, {
                method: "PUT",
                credentials: "same-origin",
                headers: { "content-type": "application/octet-stream" },
                body: file,
              });
              await load();
              return status;
            }}
          />
        )}
      </section>

      {answer && answer.releases.length > 0 && (
        <section aria-labelledby={`${id}-releases`}>
          <SectionTitle id={`${id}-releases`}>{t("workbench.approvals.releases")}</SectionTitle>
          <ul className="ch-ap__rows">
            {answer.releases.map((r) => (
              <Row
                key={r.id}
                name={releaseInWords(r)}
                about={[
                  nameOf(r.app),
                  ...(r.chat ? [`${w.chat}: ${r.chat}`] : []),
                  ...(r.scope === "custoshome.plan" ? [] : [r.scopeTitle[lang]]),
                  w.until(time(r.until)),
                ].join(" · ")}
                below={r.runs && <Runs release={r} runs={r.runs} lang={lang} time={time} />}
              >
                <Button
                  small
                  busy={busy === r.id}
                  disabled={busy !== null}
                  onClick={() =>
                    void act(
                      r.id,
                      `${API}/releases/${encodeURIComponent(r.id)}`,
                      "DELETE",
                      undefined,
                      { tone: "good", text: t("workbench.approvals.release.ended") },
                    )
                  }
                >
                  {t("workbench.approvals.release.end")}
                </Button>
              </Row>
            ))}
          </ul>
        </section>
      )}

      <Notifications texts={texts} lang={lang} send={send} localOnly={answer?.localOnly ?? false} />
    </div>
  );
}

/** Which of the waiting requests this is, with arrows to the others. */
function Pager({
  at,
  count,
  left,
  lang,
  onTurn,
}: {
  readonly at: number;
  readonly count: number;
  readonly left: string;
  readonly lang: Lang;
  readonly onTurn: (to: number) => void;
}) {
  const w = WORDS[lang];
  const arrow = (to: number, label: string, d: string) =>
    count > 1 && (
      <button
        type="button"
        className="ch-ap__arrow"
        aria-label={label}
        disabled={to < 0 || to >= count}
        onClick={() => {
          onTurn(to);
        }}
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
    );
  return (
    <div className="ch-ap__pager">
      {arrow(at - 1, w.before, "M15 5l-7 7 7 7")}
      <div>
        <h2>{w.at(at + 1, count)}</h2>
        <p className="ch-ap__quiet">{left}</p>
      </div>
      {arrow(at + 1, w.next, "M9 5l7 7-7 7")}
    </div>
  );
}

function Row({
  name,
  about,
  below,
  children,
}: {
  readonly name: ReactNode;
  readonly about?: string;
  /** Under the row, over its whole width. */
  readonly below?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <li>
      <span className="ch-ap__row-text">
        <span>{name}</span>
        {about && <span className="ch-ap__quiet">{about}</span>}
      </span>
      {children}
      {below}
    </li>
  );
}

/** How often a release let something through, and what. */
function Runs({
  release,
  runs,
  lang,
  time,
}: {
  readonly release: Release;
  readonly runs: NonNullable<Release["runs"]>;
  readonly lang: Lang;
  readonly time: (at: number) => string;
}) {
  const w = WORDS[lang];
  const [open, setOpen] = useState(false);
  if (runs.count === 0) return <p className="ch-ap__runs ch-ap__quiet">{w.ranNone}</p>;
  return (
    <div className="ch-ap__runs">
      <Fold
        label={w.ran(runs.count, runs.failed)}
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
      >
        <ul>
          {runs.latest.map((run) => {
            // A release of one kind says in its name already what it is.
            const what = release.sameKind ? "" : kindInWords(run.title, run.choices, lang);
            return (
              <li key={run.id}>
                <time dateTime={new Date(run.at).toISOString()}>{time(run.at)}</time>
                <div>
                  {run.failed && <Tag tone="bad">{w.failed}</Tag>}
                  {what && <p>{what}</p>}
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
                </div>
              </li>
            );
          })}
        </ul>
        {runs.count > runs.latest.length && (
          <p className="ch-ap__quiet">{w.ranNewest(runs.latest.length)}</p>
        )}
      </Fold>
    </div>
  );
}

/** Notifications of this device, and the person's other devices. */
function Notifications({
  texts,
  lang,
  send,
  localOnly,
}: {
  readonly texts: Texts;
  readonly lang: Lang;
  readonly send: Send;
  readonly localOnly: boolean;
}) {
  const t = texts.t;
  const w = WORDS[lang];
  const id = useId();
  const push = useMemo(() => browserPush(), []);
  const [answer, setAnswer] = useState<PushAnswer | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const support = push.support();

  const load = useCallback(async () => {
    const response = await send(PUSH_API);
    if (!response.ok) throw new Error(String(response.status));
    const endpoint = push.support() === "yes" ? await push.endpoint() : null;
    setHere(endpoint ? await deviceIdOf(endpoint) : null);
    setAnswer((await response.json()) as PushAnswer);
  }, [push, send]);
  useEffect(() => {
    load().catch(() => undefined);
  }, [load]);

  const act = async (key: string, work: () => Promise<Said | null>) => {
    setBusy(key);
    setSaid(null);
    try {
      setSaid(await work());
      await load();
    } catch {
      setSaid({ tone: "bad", text: t("workbench.approvals.failed") });
    } finally {
      setBusy(null);
    }
  };
  const ok = (response: Response) => {
    if (!response.ok) throw new Error(String(response.status));
    return response;
  };
  const remove = async (device: string) => {
    ok(await send(`${PUSH_API}/${encodeURIComponent(device)}`, "DELETE"));
    return null;
  };
  const turnOn = async (): Promise<Said | null> => {
    const subscription = await push.subscribe(answer!.publicKey);
    if (!subscription) return { tone: "info", text: t("workbench.approvals.push.denied") };
    ok(await send(PUSH_API, "POST", subscription));
    return null;
  };
  const turnOff = async () => {
    await push.unsubscribe();
    return remove(here!);
  };
  const test = async (): Promise<Said> => {
    const result = (await ok(await send(`${PUSH_API}/test`, "POST", {})).json()) as {
      failed: number;
    };
    return result.failed
      ? { tone: "bad", text: t("workbench.approvals.push.test-failed") }
      : { tone: "good", text: t("workbench.approvals.push.tested") };
  };
  if (!answer) return null;
  const on = here !== null && answer.devices.some((d) => d.id === here);
  const button = (
    key: string,
    label: string,
    work: () => Promise<Said | null>,
    primary = false,
  ) => (
    <Button
      small
      {...(primary ? { kind: "primary" as const } : {})}
      busy={busy === key}
      disabled={busy !== null}
      onClick={() => void act(key, work)}
    >
      {label}
    </Button>
  );
  const nameOf = (userAgent: string) => {
    const { browser, system } = deviceName(userAgent);
    return [browser, system].filter(Boolean).join(", ") || t("workbench.approvals.push.unknown");
  };
  const date = new Intl.DateTimeFormat(texts.language, { dateStyle: "medium" });

  return (
    <section aria-labelledby={`${id}-push`}>
      <SectionTitle id={`${id}-push`}>{t("workbench.approvals.push")}</SectionTitle>
      <p className="ch-ap__quiet">{t("workbench.approvals.push.lead")}</p>
      {localOnly && <Notice tone="warn">{t("workbench.approvals.push.local-only")}</Notice>}
      {support !== "yes" ? (
        <Notice tone="info">{t(`workbench.approvals.push.${support}`)}</Notice>
      ) : (
        push.permission() === "denied" && (
          <Notice tone="warn">{t("workbench.approvals.push.denied")}</Notice>
        )
      )}
      {said && <Notice tone={said.tone}>{said.text}</Notice>}
      <ul className="ch-ap__rows">
        {support === "yes" && push.permission() !== "denied" && (
          <Row
            name={
              <>
                {w.thisDevice}{" "}
                <Tag {...(on ? { tone: "good" as const } : {})}>{on ? w.on : w.off}</Tag>
              </>
            }
          >
            {on ? button("off", w.turnOff, turnOff) : button("on", w.turnOn, turnOn, true)}
          </Row>
        )}
        {answer.devices
          .filter((d) => d.id !== here)
          .map((d) => (
            <Row key={d.id} name={nameOf(d.userAgent)} about={w.since(date.format(d.createdAt))}>
              {button(d.id, t("workbench.approvals.push.remove"), () => remove(d.id))}
            </Row>
          ))}
      </ul>
      {answer.devices.length > 0 && (
        <p>{button("test", t("workbench.approvals.push.test"), test)}</p>
      )}
    </section>
  );
}
