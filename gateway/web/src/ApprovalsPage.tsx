/**
 * "Approvals" (#149, #158): what waits for this person's yes, one card at a time with arrows to the others, what
 * runs without asking for now, and the notifications of this device. A page of its own instead of the one of
 * `@basis-app/workbench`, because only CustosHome knows kinds of changes and plans; it talks to the same routes.
 */
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Button,
  Notice,
  SectionTitle,
  TabPanel,
  Tabs,
  Tag,
  maintenanceChanged,
} from "@basis-app/ui";
import {
  PageHead,
  type PushAnswer,
  type Texts,
  browserPush,
  countsChangedOnChange,
  deviceName,
} from "@basis-app/workbench";
import { Fold } from "./Fold.tsx";
import { AfterDeny, type Denied, Stopped } from "./AfterDeny.tsx";
import { DoneCard, DoneList, RunList } from "./Done.tsx";
import { RequestCard } from "./RequestCard.tsx";
import { RequestList } from "./RequestList.tsx";
import {
  WORDS,
  type Answer,
  type Lang,
  type Past,
  type Release,
  type Reply,
  type Request,
  type Said,
  type Send,
  byChat,
  headline,
  kindInWords,
  minutesLeft,
  appInWords,
  isKey,
} from "./approvals.ts";

const API = "/api/approvals";
const PUSH_API = "/api/push";
const EVERY_MS = 3000;
const DONE_EVERY_MS = 10_000;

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
  const waiting = useMemo(() => byChat(answer?.waiting ?? []), [answer]);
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
  // "Current" and "Done" (#173). On a phone the list or one request, elsewhere both beside each other.
  const [tab, setTab] = useState<"current" | "done">("current");
  const [opened, setOpened] = useState(wanted !== "");
  const [done, setDone] = useState<readonly Past[] | null>(null);
  const [doneFailed, setDoneFailed] = useState(false);
  const [chosenDone, setChosenDone] = useState<string | null>(null);
  const past = done?.find((p) => p.id === chosenDone) ?? (opened ? undefined : done?.[0]);
  const started = useRef(false);
  useEffect(() => {
    if (!answer || started.current) return;
    started.current = true;
    if (wanted && !answer.waiting.some((r) => r.id === wanted)) {
      // Answered on another device, or run out: the notification still leads to it.
      setTab("done");
      setChosenDone(wanted);
    } else if (answer.waiting.length === 1) setOpened(true);
  }, [answer, wanted]);
  useEffect(() => {
    if (tab !== "done") return;
    const look = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await send(`${API}/done`);
        if (!response.ok) throw new Error(String(response.status));
        setDone(((await response.json()) as { done: Past[] }).done);
        setDoneFailed(false);
      } catch {
        setDoneFailed(true);
      }
    };
    void look();
    const timer = setInterval(() => void look(), DONE_EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [send, tab]);
  const showTab = (to: "current" | "done") => {
    setDenied(null);
    setTab(to);
    setOpened(false);
    setSaid(null);
    setVanished(false);
  };
  const turn = (to: number) => {
    const next = waiting[to];
    if (!next) return;
    setVanished(false);
    setSaid(null);
    setDenied(null);
    setChosen({ id: next.id, at: to, byItself: false });
  };

  // After a no the page asks whether that is enough (#174).
  const [denied, setDenied] = useState<Denied | null>(null);

  const act = async (
    key: string,
    url: string,
    method: string,
    body: unknown,
    done: Said | null,
  ): Promise<boolean> => {
    setBusy(key);
    setSaid(null);
    try {
      const response = await send(url, method, body);
      if (response.ok) {
        setSaid(done);
        return true;
      }
      {
        const problem = (await response.json().catch(() => null)) as { error?: string } | null;
        setSaid({ tone: "bad", text: problem?.error ?? t("workbench.approvals.failed") });
      }
    } catch {
      setSaid({ tone: "bad", text: t("workbench.approvals.failed") });
    } finally {
      await load();
      setBusy(null);
    }
    return false;
  };
  const showsOne = opened && (tab === "current" ? request !== undefined || denied !== null : true);
  const nameOf = (app: string | null) =>
    app === null ? t("workbench.approvals.assistant") : appInWords(app, lang);
  const time = (at: number) =>
    new Intl.DateTimeFormat(texts.language, { hour: "2-digit", minute: "2-digit" }).format(at);
  const reply = (r: Request, key: string, how: Reply) => {
    const what = headline(r, lang);
    answered.current.add(r.id);
    const sent = act(
      key,
      `${API}/${encodeURIComponent(how === "kind" ? `${r.id}~kind` : r.id)}`,
      "POST",
      { allow: how !== "deny", ...(typeof how === "number" ? { releaseMinutes: how } : {}) },
      how === "deny"
        ? null
        : how === "kind"
          ? { tone: "good", text: w.sameSaid(answer?.sameMinutes ?? 0) }
          : { tone: "good", text: w.done(what) },
    );
    if (how === "deny")
      void sent.then((ok) => {
        if (ok) setDenied({ id: r.id, what, app: nameOf(r.app), byKey: isKey(r.app) });
      });
  };
  const releaseInWords = (r: Release) =>
    r.sameKind
      ? kindInWords(r.sameKind.title, r.sameKind.choices, lang)
      : r.scope === "custoshome.plan"
        ? w.plan(r.scopeTitle[lang])
        : w.anyChange;

  return (
    <div className={`ch-ap${narrow && showsOne ? " ch-ap--card" : ""}`}>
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
      {answer && (
        <Stopped
          locks={answer.locks ?? []}
          stopped={answer.maintenance?.on ?? false}
          mayEnd={answer.maintenance?.may ?? false}
          lang={lang}
          nameOf={nameOf}
          busy={busy}
          onUnlock={(which) =>
            void act(which, `${API}/locks/${encodeURIComponent(which)}`, "DELETE", undefined, {
              tone: "good",
              text: w.unlocked,
            })
          }
          onEnd={() =>
            void act(
              "end",
              "/api/maintenance/off",
              "POST",
              {},
              { tone: "good", text: w.stopEnded },
            ).then(maintenanceChanged)
          }
        />
      )}

      <section
        className={`ch-ap__split${showsOne ? " ch-ap__split--one" : ""}`}
        aria-label={w.lists}
      >
        <Tabs
          id={`${id}-tabs`}
          label={w.lists}
          value={tab}
          onChange={showTab}
          choices={[
            {
              value: "current",
              label: w.current,
              ...(waiting.length ? { count: waiting.length } : {}),
            },
            { value: "done", label: w.doneTab },
          ]}
        />
        <TabPanel id={`${id}-tabs`} value={tab} className="ch-ap__list">
          {tab === "current" && answer && !request && <p className="ch-ap__quiet">{w.none}</p>}
          {tab === "current" && answer && request && (
            <RequestList
              waiting={waiting}
              chosen={request.id}
              lang={lang}
              left={(until) => t("workbench.approvals.left", { minutes: minutesLeft(until, now) })}
              onChoose={(which) => {
                turn(waiting.findIndex((r) => r.id === which));
                setOpened(true);
              }}
            />
          )}
          {tab === "done" && doneFailed && <Notice tone="bad">{w.doneFailed}</Notice>}
          {tab === "done" && done && (
            <DoneList
              done={done}
              chosen={past?.id}
              lang={lang}
              now={now}
              onChoose={(which) => {
                setChosenDone(which);
                setOpened(true);
              }}
            />
          )}
        </TabPanel>
        <div className="ch-ap__one">
          {tab === "done" && past && (
            <>
              {past.id === wanted && <Notice tone="info">{w.doneAlready}</Notice>}
              <DoneCard
                past={past}
                lang={lang}
                app={nameOf(past.app)}
                onBack={
                  narrow
                    ? () => {
                        setOpened(false);
                      }
                    : undefined
                }
              />
            </>
          )}
          {tab === "done" && done && opened && !past && <p className="ch-ap__quiet">{w.gone}</p>}
          {tab === "current" && denied && (
            <AfterDeny
              denied={denied}
              lang={lang}
              others={waiting.length}
              mayStopAll={(answer?.maintenance?.may && !answer.maintenance.on) ?? false}
              busy={busy}
              onDone={() => {
                setDenied(null);
              }}
              onLock={() =>
                void act(
                  "lock",
                  `${API}/${encodeURIComponent(denied.id)}/lock`,
                  "POST",
                  {},
                  {
                    tone: "info",
                    text: w.locked(denied.app),
                  },
                ).then((ok) => {
                  if (ok) setDenied(null);
                })
              }
              onStopAll={() =>
                void act("stop", "/api/maintenance/on", "POST", { lockNow: true }, null).then(
                  (ok) => {
                    if (!ok) return;
                    setDenied(null);
                    maintenanceChanged();
                  },
                )
              }
            />
          )}
          {tab === "current" && !denied && request && vanished && (
            <Notice tone="info">
              {w.vanished}{" "}
              <Button
                kind="link"
                onClick={() => {
                  showTab("done");
                }}
              >
                {w.showDone}
              </Button>
            </Notice>
          )}
          {tab === "current" && !denied && answer && request && (
            <Pager
              at={at}
              count={waiting.length}
              left={t("workbench.approvals.left", { minutes: minutesLeft(request.until, now) })}
              lang={lang}
              onTurn={turn}
            />
          )}
          {tab === "current" && !denied && answer && request && (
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
        </div>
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
                below={r.runs && <Runs release={r} runs={r.runs} lang={lang} />}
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
}: {
  readonly release: Release;
  readonly runs: NonNullable<Release["runs"]>;
  readonly lang: Lang;
}) {
  const w = WORDS[lang];
  const [open, setOpen] = useState(false);
  if (runs.count === 0) return <p className="ch-ap__runs ch-ap__quiet">{w.ranNone}</p>;
  return (
    <div className="ch-ap__runs">
      <Fold
        label={(release.scope === "custoshome.plan" ? w.calls : w.ran)(runs.count, runs.failed)}
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
      >
        <RunList runs={runs.latest} lang={lang} named={!release.sameKind} />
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
