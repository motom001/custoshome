/**
 * The right side of "Approvals" (#149, #158, #194): one request to answer, or what became of it. A page of its own instead
 * of the one of `@basis-app/workbench`, because only CustosHome knows kinds of changes and plans; it talks to the same
 * routes.
 */
import type { ReactNode } from "react";
import { Button, Notice } from "@basis-app/ui";
import { PageHead, type Texts } from "@basis-app/workbench";
import { AfterDeny } from "./AfterDeny.tsx";
import { DoneCard, RunList, Running } from "./Done.tsx";
import { RequestCard } from "./RequestCard.tsx";
import {
  WORDS,
  type Lang,
  type Release,
  minutesLeft,
  releaseIdOf,
  releaseInWords,
} from "./approvals.ts";
import { type ApprovalsView, langOf } from "./useApprovals.ts";

export function ApprovalPage({
  view,
  texts,
  entry,
  narrow = false,
  over,
  open,
}: {
  readonly view: ApprovalsView;
  readonly texts: Texts;
  readonly entry?: string;
  readonly narrow?: boolean;
  /** Over the title; default the name of the Workbench. */
  readonly over?: string;
  /** Opens another request in the place of this one. */
  readonly open: (id: string) => void;
}) {
  const t = texts.t;
  const lang = langOf(texts);
  const w = WORDS[lang];
  const { answer, waiting, releases, busy, said, denied } = view;
  if (entry === undefined)
    return (
      <div className="ch-ap">
        <PageHead
          title={t("workbench.area.approvals.name")}
          texts={texts}
          narrow={narrow}
          {...(over === undefined ? {} : { over })}
        >
          <p>{w.lead}</p>
        </PageHead>
        {answer && waiting.length === 0 && <p className="ch-ap__quiet">{w.leadNone}</p>}
      </div>
    );
  const at = waiting.findIndex((r) => r.id === entry);
  const request = waiting[at];
  const past = view.done?.find((p) => p.id === entry);
  const release = releases.find((r) => r.id === (past ? releaseIdOf(past) : entry));
  const left =
    request && t("workbench.approvals.left", { minutes: minutesLeft(request.until, view.now) });
  const going =
    release && t("workbench.approvals.left", { minutes: minutesLeft(release.until, view.now) });
  const end = release && (
    <Button
      kind="primary"
      busy={busy === release.id}
      disabled={busy !== null}
      onClick={() => void view.endRelease(release)}
    >
      {t("workbench.approvals.release.end")}
    </Button>
  );
  const show = () => {
    if (denied?.id === entry)
      return (
        <AfterDeny
          denied={denied}
          lang={lang}
          others={waiting.length}
          mayStopAll={(answer?.maintenance?.may && !answer.maintenance.on) ?? false}
          busy={busy}
          onDone={view.onlyThis}
          onLock={() => void view.lock(denied)}
          onStopAll={() => void view.stopAll()}
        />
      );
    if (answer && request && left)
      return (
        <>
          {narrow && (
            <Pager
              at={at}
              count={waiting.length}
              left={left}
              lang={lang}
              onTurn={(to) => {
                if (waiting[to]) open(waiting[to].id);
              }}
            />
          )}
          <RequestCard
            key={request.id}
            request={request}
            texts={texts}
            lang={lang}
            app={view.nameOf(request.app)}
            busy={busy}
            waitABit={view.byItself === request.id}
            minutes={
              request.deletes || request.reads || request.always ? [] : answer.releaseMinutes
            }
            sameMinutes={request.sameKind ? answer.sameMinutes : 0}
            others={
              waiting.filter(
                (o) => o !== request && o.sameKind && o.sameKind.id === request.sameKind?.id,
              ).length
            }
            onReply={(key, how) => void view.reply(request, key, how)}
            onFile={(file) => view.addFile(request.id, file)}
          />
        </>
      );
    if (past)
      return (
        <DoneCard
          key={past.id}
          past={past}
          lang={lang}
          app={view.nameOf(past.app)}
          until={release?.until}
          left={going}
        >
          {end}
        </DoneCard>
      );
    if (release)
      return (
        <ReleaseCard release={release} lang={lang} app={view.nameOf(release.app)} left={going}>
          {end}
        </ReleaseCard>
      );
    return answer && view.done && <p className="ch-ap__quiet">{w.gone}</p>;
  };
  return (
    <div className="ch-ap">
      {view.failed && narrow && <Notice tone="bad">{t("workbench.approvals.load-failed")}</Notice>}
      {said && (
        // A request that is done says itself what became of it; then only screen readers need the message.
        <div className={said.tone === "good" && past && !request ? "ba-sr" : "ch-ap__said"}>
          <Notice tone={said.tone}>{said.text}</Notice>
        </div>
      )}
      {show()}
    </div>
  );
}

/** A release whose request is no longer kept. */
function ReleaseCard({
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
        <Running until={release.until} left={left} lang={lang}>
          {children}
        </Running>
        <div>
          <p className="ch-ap__who">
            <strong>{app}</strong>
            {release.chat && (
              <>
                {" "}
                <bdi>{w.inChat(release.chat)}</bdi>
              </>
            )}
          </p>
          <h3>
            <bdi>{releaseInWords(release, lang)}</bdi>
          </h3>
          <p className="ch-ap__quiet">{release.scopeTitle[lang]}</p>
        </div>
        {release.runs && <RunList runs={release.runs.latest} lang={lang} named />}
      </div>
    </article>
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
