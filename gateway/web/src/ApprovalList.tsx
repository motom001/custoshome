/**
 * The middle of "Approvals" (#194), like "Calls": filters, and always first what waits for a yes, whatever is filtered;
 * then what runs without asking for now, and by day what was answered or has run out.
 */
import { type ReactNode, useState } from "react";
import {
  ListHead,
  LogFilter,
  LogLine,
  LogLines,
  LogSelect,
  Notice,
  SearchField,
  Tag,
} from "@basis-app/ui";
import type { Texts } from "@basis-app/workbench";
import { Stopped } from "./AfterDeny.tsx";
import {
  HINT_TONE,
  RESULTS,
  RESULT_TONE,
  WORDS,
  type Past,
  type Result,
  deviceInWords,
  grouped,
  headline,
  minutesLeft,
  releaseIdOf,
  releaseInWords,
  resultOf,
  systemsOf,
  whenOf,
} from "./approvals.ts";
import { type ApprovalsView, langOf } from "./useApprovals.ts";

const FILTERS = ["all", "open", "runs", ...RESULTS] as const;
const iso = (at: number) => new Date(at).toISOString();

export function ApprovalList({
  view,
  texts,
  current,
  hrefOf,
  notificationsHref,
}: {
  readonly view: ApprovalsView;
  readonly texts: Texts;
  readonly current?: string;
  readonly hrefOf: (entry?: string) => string;
  readonly notificationsHref: string;
}) {
  const t = texts.t;
  const lang = langOf(texts);
  const w = WORDS[lang];
  const { answer, waiting, releases, now } = view;
  const done = view.done ?? [];
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [chat, setChat] = useState("");
  const [search, setSearch] = useState("");
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  const day = new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long" });
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const dayOf = (p: Past) => {
    const date = new Date(whenOf(p)).toDateString();
    if (date === new Date(now).toDateString()) return w.today;
    return date === yesterday.toDateString() ? w.yesterday : day.format(whenOf(p));
  };
  const chats = [
    ...new Set([
      ...waiting.flatMap((r) => r.origin?.chat ?? []),
      ...releases.flatMap((r) => r.chat ?? []),
      ...done.flatMap((p) => p.chat ?? []),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  const wanted = search.trim().toLowerCase();
  const fits = (of: string | undefined, ...words: (string | undefined)[]) =>
    (chat === "" || of === chat) &&
    (wanted === "" || [of, ...words].some((x) => x?.toLowerCase().includes(wanted)));
  const going = releases.filter(
    (r) =>
      (filter === "all" || filter === "runs") &&
      fits(r.chat, releaseInWords(r, lang), r.scopeTitle[lang]),
  );
  const listed = new Set(going.map((r) => r.id));
  const past = done.filter(
    (p) =>
      (filter === "all" || filter === resultOf(p)) &&
      fits(p.chat, headline(p, lang), p.title[lang], p.scopeTitle[lang]) &&
      // It stands above already, as long as it runs.
      !listed.has(releaseIdOf(p) ?? ""),
  );
  const from = (name: string | undefined) =>
    name ? (
      <>
        {w.chat}: <bdi>{name}</bdi>
      </>
    ) : (
      w.noChatGroup
    );
  const part = (title: string, lines: ReactNode) => (
    <div key={title}>
      <h3 className="ch-ap-list__day">{title}</h3>
      <LogLines label={title}>{lines}</LogLines>
    </div>
  );
  const nothing = answer !== null && view.done !== null && done.length + releases.length === 0;
  return (
    <div className="ch-ap-list">
      <ListHead title={t("workbench.area.approvals.name")} />
      {view.failed && <Notice tone="bad">{t("workbench.approvals.load-failed")}</Notice>}
      {/* Beside an open request the page says it. */}
      {view.said && current === undefined && (
        <Notice tone={view.said.tone}>{view.said.text}</Notice>
      )}
      {answer && (
        <Stopped
          locks={answer.locks ?? []}
          stopped={answer.maintenance?.on ?? false}
          mayEnd={answer.maintenance?.may ?? false}
          lang={lang}
          nameOf={view.nameOf}
          busy={view.busy}
          onUnlock={(id) => void view.unlock(id)}
          onEnd={() => void view.endStop()}
        />
      )}
      <div className="ba-pk-chips" role="group" aria-label={w.outcomes}>
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            className="ba-pk-chip"
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(filter === f ? "all" : f);
            }}
          >
            {w.filter[f]}
            {f === "open" && waiting.length > 0 && ` ${String(waiting.length)}`}
          </button>
        ))}
      </div>
      <LogFilter>
        <LogSelect label={w.chat} value={chat} onChange={setChat}>
          <option value="">{w.allChats}</option>
          {chats.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </LogSelect>
        <SearchField
          label={w.search}
          clearText={t("workbench.search.clear")}
          value={search}
          onChange={setSearch}
        />
      </LogFilter>
      {answer && (
        <section className={`ch-ap-list__open${waiting.length ? "" : " ch-ap-list__open--none"}`}>
          {waiting.length === 0 ? (
            <p className="ch-ap__quiet">{w.none}</p>
          ) : (
            <>
              <h3>{w.waits(waiting.length)}</h3>
              <LogLines label={w.waits(waiting.length)}>
                {waiting.map((r) => {
                  const why = r.hint?.why;
                  const mark =
                    why && Object.hasOwn(w.hintTag, why) ? (why as keyof typeof w.hintTag) : null;
                  return (
                    <LogLine
                      key={r.id}
                      at={iso(r.askedAt)}
                      language={texts.language}
                      {...(mark && {
                        tag: (
                          <Tag small tone={HINT_TONE[mark]}>
                            {w.hintTag[mark]}
                          </Tag>
                        ),
                      })}
                      source={t("workbench.approvals.left", { minutes: minutesLeft(r.until, now) })}
                      title={<bdi>{headline(r, lang)}</bdi>}
                      sub={
                        <>
                          {systemsOf(r, lang)} · {from(r.origin?.chat)}
                        </>
                      }
                      tone="warn"
                      current={r.id === current}
                      href={hrefOf(r.id)}
                    />
                  );
                })}
              </LogLines>
            </>
          )}
        </section>
      )}
      {going.length > 0 &&
        part(
          t("workbench.approvals.releases"),
          going.map((r) => {
            const place = view.placeOf(r);
            return (
              <LogLine
                key={r.id}
                at={iso(r.since)}
                language={texts.language}
                tag={
                  <Tag small tone="info">
                    {w.filter.runs}
                  </Tag>
                }
                source={w.until(time.format(r.until))}
                title={<bdi>{releaseInWords(r, lang)}</bdi>}
                sub={r.chat ? from(r.chat) : `${view.nameOf(r.app)} · ${r.scopeTitle[lang]}`}
                current={place === current}
                href={hrefOf(place)}
              />
            );
          }),
        )}
      {view.doneFailed && <Notice tone="bad">{w.doneFailed}</Notice>}
      {grouped(past, dayOf).map(([name, all]) =>
        part(
          name,
          all.map((p) => {
            const result = resultOf(p);
            const at = iso(whenOf(p));
            return (
              <LogLine
                key={p.id}
                at={at}
                // The day stands above.
                now={new Date(at)}
                language={texts.language}
                tag={<ResultTag result={result} words={w.filter} />}
                source={p.device ? deviceInWords(p.device) : ""}
                title={<bdi>{headline(p, lang)}</bdi>}
                sub={from(p.chat)}
                tone={result === "failed" ? "bad" : undefined}
                current={p.id === current}
                href={hrefOf(p.id)}
              />
            );
          }),
        ),
      )}
      {!nothing && filter !== "open" && going.length + past.length === 0 && view.done && (
        <p className="ch-ap__quiet">{w.doneNoMatch}</p>
      )}
      <p className="ch-ap__quiet">{nothing ? w.doneNone : w.doneKept}</p>
      <p>
        <a className="ba-button ba-button--link" href={notificationsHref}>
          {w.setUpPush}
        </a>
      </p>
    </div>
  );
}

function ResultTag({
  result,
  words,
}: {
  readonly result: Result;
  readonly words: Readonly<Record<Result, string>>;
}) {
  return (
    <Tag small tone={RESULT_TONE[result]}>
      {words[result]}
    </Tag>
  );
}
