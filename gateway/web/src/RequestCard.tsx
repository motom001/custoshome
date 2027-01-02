/** One request on the page "Approvals": who, what, and the lines of the table of rights it is about (#172). */
import { type DragEvent, useEffect, useId, useRef, useState } from "react";
import { Button, Notice } from "@basis-app/ui";
import type { Texts } from "@basis-app/workbench";
import { Fold } from "./Fold.tsx";
import {
  HINT_TONE,
  LONG_LINES,
  LONG_TEXT,
  OFTEN,
  ORIGIN,
  PLAN,
  RIGHTS,
  WORDS,
  type Hint,
  type Lang,
  type LineChange,
  type Reply,
  type Request,
  type Right,
  type RightsTable,
  headline,
  inOneLine,
  inSystem,
  isKey,
  kindInWords,
  rowInWords,
  sizeInWords,
} from "./approvals.ts";

/** So long a card that came by itself takes no answer. */
const SETTLE_MS = 700;

export function RequestCard({
  request,
  texts,
  lang,
  app,
  busy,
  waitABit = false,
  minutes,
  sameMinutes,
  others,
  onReply,
  onFile,
}: {
  readonly request: Request;
  readonly texts: Texts;
  readonly lang: Lang;
  readonly app: string;
  readonly busy: string | null;
  /** This card came by itself where another one stood: a tap meant for that one must not answer it. */
  readonly waitABit?: boolean;
  /** How long the whole system may be released. */
  readonly minutes: readonly number[];
  readonly sameMinutes: number;
  /** Requests of the same kind that wait too. */
  readonly others: number;
  readonly onReply: (key: string, how: Reply) => void;
  /** Sends the file for this request; the answer is the HTTP status. */
  readonly onFile: (file: File) => Promise<number>;
}) {
  const t = texts.t;
  const w = WORDS[lang];
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  const fold = (name: string) => ({
    open: open === name,
    onToggle: () => {
      setOpen(open === name ? null : name);
    },
  });
  const [whole, setWhole] = useState(false);
  const [ready, setReady] = useState(!waitABit);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => {
      setReady(true);
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [ready]);
  const system = request.scopeTitle[lang];
  const choices = request.sameKind?.choices ?? [];
  const isPlan = request.tool === PLAN;
  const { overview, preview, origin, file } = request;
  const [sending, setSending] = useState(false);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const kinds = file?.endings.map((e) => `.${e}`).join(", ") ?? "";
  const most = file ? sizeInWords(file.maxBytes, lang) : "";
  const sendFile = async (chosen: File | undefined) => {
    if (!file || !chosen || sending || busy !== null) return;
    const fits =
      file.endings.length === 0 ||
      file.endings.some((e) => chosen.name.toLowerCase().endsWith(`.${e}`));
    if (!fits || chosen.size > file.maxBytes) {
      setProblem(fits ? w.fileTooLarge(most) : w.fileWrongKind(kinds));
      return;
    }
    setProblem(null);
    setSending(true);
    try {
      const status = await onFile(chosen);
      if (status === 413) setProblem(w.fileTooLarge(most));
      else if (status === 429) setProblem(w.fileFull);
      else if (status !== 201) setProblem(w.fileFailed);
    } catch {
      setProblem(w.fileFailed);
    } finally {
      setSending(false);
    }
  };
  // Here the yes covers the steps themselves, so they stand on the card instead of the table of rights.
  const exactSteps = request.exact && request.steps;
  // A plan shows its table and steps instead; one from before an update, or a lost one, its text.
  const line = inOneLine(request);
  const text = line !== undefined || (isPlan && request.steps) ? null : (overview ?? preview);
  const long =
    text !== null && (preview.length > LONG_TEXT || preview.split("\n").length > LONG_LINES);
  const answerButton = (how: Reply, label: string, more: Record<string, unknown> = {}) => (
    <Button
      key={String(how)}
      busy={busy === `${request.id}:${String(how)}`}
      disabled={busy !== null || !ready}
      {...more}
      onClick={() => {
        onReply(`${request.id}:${String(how)}`, how);
      }}
    >
      {label}
    </Button>
  );
  const often = (request.lasting?.times ?? 0) >= OFTEN;
  const always = request.lasting && (
    <div className="ch-ap__same">
      {often && (
        <p>
          <strong>{w.alwaysOften(request.lasting.times)}</strong>
        </p>
      )}
      {answerButton("always", w.always, { "aria-describedby": `${id}-always` })}
      <p id={`${id}-always`} className="ch-ap__quiet">
        {w.alwaysHelp(app, inSystem(system, request.title[lang]))}
      </p>
    </div>
  );
  return (
    <article
      id={request.id}
      className="ch-ap__card"
      aria-labelledby={`${id}-title`}
      {...(file && {
        // The whole card takes the file, so that one dropped beside the field does not open in the browser.
        onDragOver: (e: DragEvent) => {
          e.preventDefault();
          setOver(true);
        },
        onDragLeave: (e: DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        },
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          setOver(false);
          void sendFile(e.dataTransfer.files[0]);
        },
      })}
    >
      <div className="ch-ap__body">
        {request.departs && (
          <p className="ch-ap__alarm">
            <strong>{w.departs}</strong>
            <span>{isKey(request.app) ? w.departsExact : w.departsWhy(app)}</span>
          </p>
        )}
        {request.replaces && (
          <p className="ch-ap__alarm">
            <strong>{w.replaces(app)}</strong>
            <span>{w.replacesWhy}</span>
          </p>
        )}
        <p className="ch-ap__who">
          <strong>{app}</strong>,{" "}
          {origin?.chat ? (
            <bdi>{w.from(origin.chat)}</bdi>
          ) : (
            <span className="ch-ap__unsaid">{w.noChat}</span>
          )}
        </p>
        <h3 id={`${id}-title`}>
          <bdi>{headline(request, lang)}</bdi>
        </h3>
        {request.purpose !== undefined && <p className="ch-ap__quiet">{w.claimed(app)}</p>}
        {line !== undefined && <p className="ch-ap__quiet">{request.title[lang]}</p>}
        {text !== null && (
          <p className={`ch-ap__preview${long && !whole ? " ch-ap__preview--start" : ""}`}>
            {text}
          </p>
        )}
        {long && (
          <Button
            kind="link"
            aria-expanded={whole}
            onClick={() => {
              setWhole(!whole);
            }}
          >
            {whole ? w.less : w.more}
          </Button>
        )}
        {request.changes === null && <Notice tone="bad">{w.linesLost}</Notice>}
        {request.changes && <Changes changes={request.changes} lang={lang} />}
        {exactSteps && <StepList steps={exactSteps} lang={lang} />}
        {request.table && !exactSteps && (
          <RightsExcerpt tables={request.table} departs={request.departs} lang={lang} />
        )}
        {request.reading && request.reading.length > 0 && (
          <p className="ch-ap__quiet">
            {w.alsoReads(new Intl.ListFormat(lang).format(request.reading.map((s) => s[lang])))}
          </p>
        )}
        {isPlan && request.deletes && !request.exact && (
          <p className="ch-ap__deletes">{w.deletesAny}</p>
        )}
        {exactSteps && <p className="ch-ap__quiet">{w.exactRows}</p>}
        {!isPlan && <p className="ch-ap__quiet">{w.once}</p>}
        {file && (
          <div className={`ch-ap__file${over ? " ch-ap__file--over" : ""}`}>
            {file.given ? (
              <p>
                <strong>
                  <bdi>{file.given.name}</bdi>
                </strong>{" "}
                <span className="ch-ap__quiet">{sizeInWords(file.given.bytes, lang)}</span>
              </p>
            ) : (
              <p>{w.fileMissing(app)}</p>
            )}
            <input
              ref={picker}
              type="file"
              hidden
              {...(kinds ? { accept: kinds } : {})}
              onChange={(e) => {
                void sendFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
            <Button
              small
              busy={sending}
              disabled={sending || busy !== null}
              onClick={() => picker.current?.click()}
            >
              {sending ? w.fileSending : file.given ? w.fileOther : w.fileChoose}
            </Button>
            <p className="ch-ap__quiet">{w.fileKinds(kinds, most)}</p>
            {problem && <Notice tone="bad">{problem}</Notice>}
          </div>
        )}
      </div>
      {often && <div className="ch-ap__always">{always}</div>}
      <div className="ch-ap__folds">
        {request.hint && (
          <Fold
            label={
              <span className={`ch-ap__tone--${HINT_TONE[request.hint.why] ?? "none"}`}>
                {w.hint[request.hint.why]}
              </span>
            }
            {...fold("hint")}
          >
            <HintDetails hint={request.hint} lang={lang} app={app} named={!!origin?.chat} />
          </Fold>
        )}
        {request.steps && !exactSteps && (
          <Fold label={w.stepCount(request.steps.length)} {...fold("steps")}>
            <Steps steps={request.steps} lang={lang} />
          </Fold>
        )}
        {(sameMinutes > 0 || minutes.length > 0 || (always && !often)) && (
          <Fold label={w.notEvery} {...fold("release")}>
            {sameMinutes > 0 && (
              <div className="ch-ap__same">
                {answerButton("kind", w.same(sameMinutes), { "aria-describedby": `${id}-same` })}
                <p id={`${id}-same`} className="ch-ap__quiet">
                  {w.sameHelp(
                    app,
                    inSystem(system, kindInWords(request.title, choices, lang)),
                    request.deletes,
                  )}
                  {others > 0 && ` ${w.sameOthers(others)}`}
                </p>
              </div>
            )}
            {minutes.length > 0 && (
              <div className="ch-ap__wider">
                <p>{w.wider(system)}</p>
                <div className="ch-ap__answers">
                  {minutes.map((m) => answerButton(m, w.widerButton(m)))}
                </div>
                <p className="ch-ap__quiet">{w.widerHelp(system)}</p>
              </div>
            )}
            {!often && always}
          </Fold>
        )}
        <Fold label={w.details} {...fold("details")}>
          <div className="ch-ap__origin">
            <p className="ch-ap__quiet">{w.origin(app)}</p>
            <dl>
              {ORIGIN.filter((k) => k !== "why" || !isPlan).map((k) => (
                <div key={k}>
                  <dt>{w[k]}</dt>
                  {origin?.[k] ? (
                    <dd>
                      <bdi>{origin[k]}</bdi>
                    </dd>
                  ) : (
                    <dd className="ch-ap__quiet">{w.unsaid}</dd>
                  )}
                </div>
              ))}
            </dl>
          </div>
          <p className="ch-ap__quiet">{t("workbench.approvals.input", { app })}</p>
          <code className="ch-ap__tool">{request.tool}</code>
          <pre className="ch-ap__input">{request.input}</pre>
        </Fold>
      </div>
      <div className="ch-ap__answers ch-ap__answers--main">
        {answerButton("deny", t("workbench.approvals.deny"))}
        {answerButton(
          "allow",
          request.deletes && !isPlan ? w.allowDelete : t("workbench.approvals.allow"),
          {
            kind: "primary",
            ...(request.deletes && !isPlan ? { className: "ch-ap__delete" } : {}),
            ...((file && (sending || !file.given)) || request.changes === null
              ? { disabled: true }
              : {}),
          },
        )}
      </div>
    </article>
  );
}

/** The lines of the table of rights this request is about, one small table per system (#172). */
export function RightsExcerpt({
  tables,
  departs = false,
  lang,
}: {
  readonly tables: readonly RightsTable[];
  readonly departs?: boolean | undefined;
  readonly lang: Lang;
}) {
  const w = WORDS[lang];
  return (
    <div className="ch-ap__tables">
      {tables.map((table, i) => (
        <table key={i}>
          <thead>
            <tr>
              <th scope="col">{table.system[lang]}</th>
              {RIGHTS.map((r) => (
                <th key={r} scope="col">
                  <abbr title={w.rights[r]}>{r}</abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, j) => (
              <tr key={j} className={departs && !row.allowed ? "ch-ap__new" : undefined}>
                <th scope="row">
                  <span>{rowInWords(row, lang)}</span>
                  <small>
                    {row.allowed
                      ? w.already
                      : `${departs ? `${w.onTop}: ` : ""}${RIGHTS.filter((r) =>
                          row.rights.includes(r),
                        )
                          .map((r) => w.rights[r])
                          .join(", ")}`}
                  </small>
                </th>
                {RIGHTS.map((r) => (
                  <td key={r}>
                    {row.rights.includes(r) ? (
                      row.allowed ? (
                        <span className="ch-ap__had" role="img" aria-label={w.rights[r]}>
                          ✓
                        </span>
                      ) : (
                        <span
                          className={`ch-ap__right ch-ap__right--${r}`}
                          role="img"
                          aria-label={w.rights[r]}
                        >
                          {r}
                        </span>
                      )
                    ) : (
                      <span aria-hidden="true">·</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

/** The changed lines of a text file, old above new (#192). */
function Changes({
  changes,
  lang,
}: {
  readonly changes: readonly LineChange[];
  readonly lang: Lang;
}) {
  const w = WORDS[lang];
  return (
    <div className="ch-ap__lines" role="region" aria-label={w.lines} tabIndex={0}>
      <table>
        <tbody>
          {changes.map((c, i) =>
            c.kind === "gap" ? (
              <tr key={i} className="ch-ap__line--gap">
                <td colSpan={3}>
                  <span role="img" aria-label={w.lineGap}>
                    …
                  </span>
                </td>
              </tr>
            ) : (
              <tr key={i} className={`ch-ap__line--${c.kind}`}>
                <td>{c.line}</td>
                <td>
                  {c.kind !== "same" && (
                    <span role="img" aria-label={c.kind === "added" ? w.lineAdded : w.lineRemoved}>
                      {c.kind === "added" ? "+" : "−"}
                    </span>
                  )}
                </td>
                <td>
                  <bdi>{c.text}</bdi>
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

/** The rights as small coloured letters. */
export function Chips({
  rights,
  lang,
}: {
  readonly rights: readonly Right[];
  readonly lang: Lang;
}) {
  return (
    <span className="ch-ap__step-rights">
      {RIGHTS.filter((r) => rights.includes(r)).map((r) => (
        <span
          key={r}
          className={`ch-ap__right ch-ap__right--${r}`}
          role="img"
          aria-label={WORDS[lang].rights[r]}
        >
          {r}
        </span>
      ))}
    </span>
  );
}

/** What happened in the same chat before (#173). */
function HintDetails({
  hint,
  lang,
  app,
  named,
}: {
  readonly hint: Hint;
  readonly lang: Lang;
  readonly app: string;
  readonly named: boolean;
}) {
  const w = WORDS[lang];
  const time = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" });
  return (
    <>
      {hint.why === "same-denied" && <p>{w.hintElsewhere}</p>}
      <p>{named ? w.hintCount(hint.allowed, hint.denied) : w.hintNoChat(app)}</p>
      {named && hint.latest.length > 0 && (
        <ul className="ch-ap__latest">
          {hint.latest.map((l) => (
            <li key={l.id}>
              <span>
                <bdi>{headline(l, lang)}</bdi>
              </span>
              <span className="ch-ap__quiet">
                {w.outcome[l.outcome]}
                {l.at !== undefined && `, ${time.format(l.at)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {named && <p className="ch-ap__quiet">{w.hintUnchecked(app)}</p>}
    </>
  );
}

function StepList({
  steps,
  lang,
}: {
  readonly steps: NonNullable<Request["steps"]>;
  readonly lang: Lang;
}) {
  const w = WORDS[lang];
  const several = new Set(steps.map((s) => s.system.en)).size > 1;
  return (
    <ol className="ch-ap__steps">
      {steps.map((step, i) => (
        <li key={i}>
          <Chips rights={step.rights} lang={lang} />
          <div>
            <p>
              {step.title[lang]}
              {several && <span className="ch-ap__quiet"> · {step.system[lang]}</span>}
            </p>
            {step.text && (
              <p className="ch-ap__quiet">
                <bdi>{step.text}</bdi>
              </p>
            )}
            {step.when && (
              <p>
                <bdi>{w.when(step.when)}</bdi>
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Steps({
  steps,
  lang,
}: {
  readonly steps: NonNullable<Request["steps"]>;
  readonly lang: Lang;
}) {
  const w = WORDS[lang];
  return (
    <>
      <p className="ch-ap__quiet">{w.stepsLead}</p>
      <StepList steps={steps} lang={lang} />
      <p>
        <strong>{w.covers}</strong>
      </p>
      <ul className="ch-ap__covers">
        <li>{w.coversRows}</li>
        <li>{w.coversAsked}</li>
        <li>{w.coversNot}</li>
      </ul>
      <p className="ch-ap__quiet">{w.ends}</p>
    </>
  );
}
