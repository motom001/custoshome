/**
 * "Approvals" (#149, #158): what waits for this person's yes, each as a short card with its details to unfold, what
 * runs without asking for now, and the notifications of this device. A page of its own instead of the one of
 * `@basis-app/workbench`, because only CustosHome knows kinds of changes and plans; it talks to the same routes.
 */
import {
  type DragEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Disclosure, Notice, SectionTitle, Tag } from "@basis-app/ui";
import {
  type ActiveRelease,
  type ApprovalsAnswer,
  PageHead,
  type PushAnswer,
  type Texts,
  type WaitingApproval,
  browserPush,
  countsChangedOnChange,
  deviceName,
} from "@basis-app/workbench";

interface Request extends WaitingApproval {
  readonly overview?: string;
  readonly sameKind?: { readonly id: string; readonly choices: readonly string[] };
  /** What the assistant says about itself; nobody checked it. */
  /** This request waits for a file the person adds (#162); `given`: the one they added. */
  readonly file?: {
    readonly maxBytes: number;
    readonly endings: readonly string[];
    readonly given?: { readonly name: string; readonly bytes: number };
  };
  /** Asked every time: no release covers it. */
  readonly always?: true;
  readonly origin?: { readonly chat?: string; readonly why?: string; readonly program?: string };
}
/** A change that ran through a release (#164). */
interface Run {
  readonly id: string;
  readonly at: number;
  readonly title: Title;
  readonly choices: readonly string[];
  readonly input: string;
  readonly answer: string;
  readonly failed: boolean;
}
interface Release extends ActiveRelease {
  readonly scope: string;
  readonly sameKind?: { readonly title: Title; readonly choices: readonly string[] };
  /** Of a plan: the chat, as the assistant names it. */
  readonly chat?: string;
  /** A plan has none; `latest` holds the newest ones. */
  readonly runs?: {
    readonly count: number;
    readonly failed: number;
    readonly latest: readonly Run[];
  };
}
interface Answer extends Omit<ApprovalsAnswer, "waiting" | "releases"> {
  readonly waiting: readonly Request[];
  readonly releases: readonly Release[];
  /** How long everything of one kind may be allowed; 0: not now, a plan waits or runs. */
  readonly sameMinutes: number;
}
type Title = { readonly en: string; readonly de: string };
type Lang = "en" | "de";
type Said = { readonly tone: "good" | "bad" | "info"; readonly text: string };
type Send = (url: string, method?: string, body?: unknown) => Promise<Response>;

const API = "/api/approvals";
const PUSH_API = "/api/push";
const EVERY_MS = 3000;
/** A longer text shows its start; the rest unfolds. */
const LONG_LINES = 8;
const LONG_TEXT = 500;
const ORIGIN = ["chat", "why", "program"] as const;
/** A plan says why in its text already, as its purpose. */
const PLAN = "custoshome.plan.propose";

const WORDS = {
  en: {
    lead: "Nothing happens until you allow it.",
    none: "Nothing is waiting for you.",
    gone: "This request was answered or has run out. Nothing else is waiting for you.",
    where: (app: string, system: string) => `${app} · ${system}`,
    origin: (app: string) => `What ${app} says about itself, not checked`,
    chat: "Chat",
    why: "Why",
    program: "Program",
    unsaid: "not given",
    more: "Show everything",
    less: "Show less",
    steps: "Planned steps",
    same: (minutes: number) => `Allow all of this kind for ${minutes} min`,
    sameHelp: (app: string, what: string, deletes: boolean) =>
      `Only for ${app}, in all its chats, and only ${what}.${deletes ? " Deletes without asking until then." : ""}`,
    sameOthers: (n: number) =>
      n === 1
        ? "The other one that waits is allowed too."
        : `The ${n} others that wait are allowed too.`,
    sameSaid: (minutes: number) =>
      `Allowed. For ${minutes} minutes you are not asked about this kind of change.`,
    wider: (system: string) => `Allow more in ${system}`,
    widerButton: (minutes: number) => `Any change for ${minutes} min`,
    widerHelp: (system: string) =>
      `Covers every change in ${system}, from all chats. Deleting is still asked every time.`,
    until: (time: string) => `until ${time}`,
    anyChange: "Any change except deleting",
    plan: (text: string) => `Plan: ${text}`,
    ran: (n: number, failed: number) =>
      `${n === 1 ? "1 change" : `${n} changes`} without asking${failed ? `, ${failed} failed` : ""}`,
    ranNone: "Nothing has run without asking yet.",
    ranNewest: (n: number) => `The newest ${n} are listed here.`,
    failed: "Failed",
    thisDevice: "This device",
    on: "On",
    off: "Off",
    turnOn: "Switch on",
    turnOff: "Switch off",
    since: (date: string) => `since ${date}`,
    fileMissing: (app: string) =>
      `${app} could not send the file itself. Drop it here or choose it; then you can allow this.`,
    fileChoose: "Choose a file",
    fileOther: "Choose another file",
    fileSending: "Uploading …",
    fileKinds: (kinds: string, size: string) => `${kinds ? `${kinds}, at` : "At"} most ${size}`,
    fileTooLarge: (size: string) => `This file is too large. At most ${size} is possible.`,
    fileWrongKind: (kinds: string) => `This file does not fit. Only ${kinds} is possible.`,
    fileFull: "Too many files are waiting already. Answer the other requests first.",
    fileFailed: "The file did not arrive. Please try again.",
  },
  de: {
    lead: "Es passiert nichts, bis du es zulässt.",
    none: "Gerade wartet nichts auf dich.",
    gone: "Diese Anfrage ist beantwortet oder abgelaufen. Sonst wartet nichts auf dich.",
    where: (app: string, system: string) => `${app} · ${system}`,
    origin: (app: string) => `Eigene Angaben von ${app}, nicht geprüft`,
    chat: "Chat",
    why: "Warum",
    program: "Programm",
    unsaid: "nicht angegeben",
    more: "Alles zeigen",
    less: "Weniger zeigen",
    steps: "Geplante Schritte",
    same: (minutes: number) => `${minutes} Min. alles dieser Art zulassen`,
    sameHelp: (app: string, what: string, deletes: boolean) =>
      `Nur für ${app}, in allen Chats, und nur ${what}.${deletes ? " So lange wird ohne Rückfrage gelöscht." : ""}`,
    sameOthers: (n: number) =>
      n === 1
        ? "Die andere wartende Anfrage dieser Art wird mit zugelassen."
        : `Die ${n} anderen wartenden Anfragen dieser Art werden mit zugelassen.`,
    sameSaid: (minutes: number) =>
      `Zugelassen. ${minutes} Minuten lang wirst du bei Änderungen dieser Art nicht mehr gefragt.`,
    wider: (system: string) => `Mehr erlauben: ${system}`,
    widerButton: (minutes: number) => `${minutes} Min. jede Änderung`,
    widerHelp: (system: string) =>
      `Gilt für jede Änderung in diesem System (${system}), aus allen Chats. Vor dem Löschen wirst du trotzdem jedes Mal gefragt.`,
    until: (time: string) => `bis ${time}`,
    anyChange: "Jede Änderung außer Löschen",
    plan: (text: string) => `Plan: ${text}`,
    ran: (n: number, failed: number) =>
      `${n === 1 ? "1 Änderung" : `${n} Änderungen`} ohne Rückfrage${failed ? `, ${failed} fehlgeschlagen` : ""}`,
    ranNone: "Bisher ist nichts ohne Rückfrage durchgelaufen.",
    ranNewest: (n: number) => `Hier stehen die neuesten ${n}.`,
    failed: "Fehlgeschlagen",
    thisDevice: "Dieses Gerät",
    on: "An",
    off: "Aus",
    turnOn: "Einschalten",
    turnOff: "Ausschalten",
    since: (date: string) => `seit ${date}`,
    fileMissing: (app: string) =>
      `${app} konnte die Datei nicht selbst schicken. Zieh sie hier hinein oder wähl sie aus, dann kannst du zulassen.`,
    fileChoose: "Datei auswählen",
    fileOther: "Andere Datei auswählen",
    fileSending: "Wird hochgeladen …",
    fileKinds: (kinds: string, size: string) =>
      `${kinds ? `${kinds}, höchstens` : "Höchstens"} ${size}`,
    fileTooLarge: (size: string) => `Diese Datei ist zu groß. Möglich sind höchstens ${size}.`,
    fileWrongKind: (kinds: string) => `Diese Datei passt nicht. Möglich ist nur ${kinds}.`,
    fileFull: "Es warten schon zu viele Dateien. Beantworte zuerst die anderen Anfragen.",
    fileFailed: "Die Datei ist nicht angekommen. Bitte versuch es noch einmal.",
  },
};

/** Choices packages use for their actions, in words; any other shows as the package names it. */
const CHOICES: Readonly<Record<string, Title>> = {
  add: { en: "Add", de: "Hinzufügen" },
  create: { en: "Create", de: "Anlegen" },
  update: { en: "Change", de: "Ändern" },
  edit: { en: "Change", de: "Ändern" },
  save: { en: "Save", de: "Speichern" },
  delete: { en: "Delete", de: "Löschen" },
  remove: { en: "Delete", de: "Löschen" },
  enable: { en: "Switch on", de: "Einschalten" },
  disable: { en: "Switch off", de: "Ausschalten" },
  run: { en: "Run", de: "Ausführen" },
  area: { en: "Areas", de: "Bereiche" },
  floor: { en: "Floors", de: "Stockwerke" },
  label: { en: "Labels", de: "Labels" },
  entity: { en: "Entities", de: "Entitäten" },
  device: { en: "Devices", de: "Geräte" },
  automation: { en: "Automations", de: "Automationen" },
  script: { en: "Scripts", de: "Skripte" },
  scene: { en: "Scenes", de: "Szenen" },
};
const inWords = (choice: string, lang: Lang) =>
  (Object.hasOwn(CHOICES, choice) ? CHOICES[choice] : undefined)?.[lang] ??
  (/^[a-z]+(_[a-z]+)+$/u.test(choice) ? choice.replaceAll("_", " ") : choice);
const DELETES = new Set(["delete", "remove", "DELETE"]);

/** `1.2 MB`, `1,2 MB`. */
const sizeInWords = (bytes: number, lang: Lang) => {
  const mb = bytes / 1024 / 1024;
  const n = new Intl.NumberFormat(lang, { maximumFractionDigits: mb >= 1 ? 1 : 0 });
  return mb >= 1 ? `${n.format(mb)} MB` : `${n.format(Math.max(1, bytes / 1024))} KB`;
};

/** "Set up many entries at once (Delete, Areas)". */
const kindInWords = (title: Title, choices: readonly string[], lang: Lang) =>
  choices.length
    ? `${title[lang]} (${choices.map((c) => inWords(c, lang)).join(", ")})`
    : title[lang];

const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));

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

  // The request a notification opened comes into view once.
  const wanted = location.hash.slice(1);
  const shown = useRef("");
  useEffect(() => {
    if (!wanted || !answer || shown.current === wanted) return;
    shown.current = wanted;
    document.getElementById(wanted)?.scrollIntoView({ block: "nearest" });
  }, [answer, wanted]);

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
    const allowed: Said = {
      tone: "good",
      text: t("workbench.approvals.allowed", { app: nameOf(r.app) }),
    };
    void act(
      key,
      `${API}/${encodeURIComponent(how === "kind" ? `${r.id}~kind` : r.id)}`,
      "POST",
      { allow: how !== "deny", ...(typeof how === "number" ? { releaseMinutes: how } : {}) },
      how === "deny"
        ? { tone: "info", text: t("workbench.approvals.denied") }
        : how === "kind"
          ? { tone: "good", text: w.sameSaid(answer?.sameMinutes ?? 0) }
          : allowed,
    );
  };
  const releaseInWords = (r: Release) =>
    r.sameKind
      ? kindInWords(r.sameKind.title, r.sameKind.choices, lang)
      : r.scope === "custoshome.plan"
        ? w.plan(r.scopeTitle[lang])
        : w.anyChange;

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
      {failed && <Notice tone="bad">{t("workbench.approvals.load-failed")}</Notice>}
      {said && (
        <div className="ch-ap__said">
          <Notice tone={said.tone}>{said.text}</Notice>
        </div>
      )}

      <section aria-labelledby={`${id}-waiting`}>
        <SectionTitle id={`${id}-waiting`}>{t("workbench.approvals.waiting")}</SectionTitle>
        {answer?.waiting.length === 0 && (
          <p className="ch-ap__quiet">{wanted && !said ? w.gone : w.none}</p>
        )}
        {answer?.waiting.map((r) => (
          <RequestCard
            key={r.id}
            request={r}
            texts={texts}
            lang={lang}
            app={nameOf(r.app)}
            now={now}
            busy={busy}
            minutes={r.deletes || r.reads || r.always ? [] : answer.releaseMinutes}
            sameMinutes={r.sameKind ? answer.sameMinutes : 0}
            others={
              answer.waiting.filter(
                (o) => o !== r && o.sameKind && o.sameKind.id === r.sameKind?.id,
              ).length
            }
            onReply={(key, how) => {
              reply(r, key, how);
            }}
            onFile={async (file) => {
              const url = `${API}/${encodeURIComponent(r.id)}/file?name=${encodeURIComponent(file.name)}`;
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
        ))}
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

type Reply = "allow" | "deny" | "kind" | number;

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

function RequestCard({
  request,
  texts,
  lang,
  app,
  now,
  busy,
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
  readonly now: number;
  readonly busy: string | null;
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
  const [open, setOpen] = useState(false);
  const [whole, setWhole] = useState(false);
  const [wider, setWider] = useState(false);
  const system = request.scopeTitle[lang];
  const choices = request.sameKind?.choices ?? [];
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
  const long =
    overview === undefined &&
    (preview.length > LONG_TEXT || preview.split("\n").length > LONG_LINES);
  const answerButton = (how: Reply, label: string, more: Record<string, unknown> = {}) => (
    <Button
      key={String(how)}
      busy={busy === `${request.id}:${String(how)}`}
      disabled={busy !== null}
      {...more}
      onClick={() => {
        onReply(`${request.id}:${String(how)}`, how);
      }}
    >
      {label}
    </Button>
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
      <p className="ch-ap__where">
        <span>{w.where(app, system)}</span>
        <span>{t("workbench.approvals.left", { minutes: minutesLeft(request.until, now) })}</span>
      </p>
      <h3 id={`${id}-title`}>{request.title[lang]}</h3>
      {(request.deletes || choices.length > 0) && (
        <p className="ch-ap__marks">
          {request.deletes && !choices.some((c) => DELETES.has(c)) && (
            <Tag tone="warn">{t("workbench.approvals.deletes")}</Tag>
          )}
          {choices.map((c) => (
            <Tag key={c} {...(DELETES.has(c) ? { tone: "warn" as const } : {})}>
              {inWords(c, lang)}
            </Tag>
          ))}
        </p>
      )}
      <div className="ch-ap__origin">
        <p className="ch-ap__quiet">{w.origin(app)}</p>
        <dl>
          {ORIGIN.filter((k) => k !== "why" || request.tool !== PLAN).map((k) => (
            <div key={k}>
              <dt>{w[k]}</dt>
              {origin?.[k] ? (
                <dd>
                  <bdi>{origin[k]}</bdi>
                </dd>
              ) : (
                <dd className="ch-ap__unsaid">{w.unsaid}</dd>
              )}
            </div>
          ))}
        </dl>
      </div>
      <p className={`ch-ap__preview${long && !whole ? " ch-ap__preview--start" : ""}`}>
        {overview ?? preview}
      </p>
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
      {overview !== undefined && (
        <Fold
          label={w.steps}
          open={whole}
          onToggle={() => {
            setWhole(!whole);
          }}
        >
          <p className="ch-ap__preview">{preview}</p>
        </Fold>
      )}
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
      <Fold
        label={t("workbench.approvals.input", { app })}
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
      >
        <code className="ch-ap__tool">{request.tool}</code>
        <pre className="ch-ap__input">{request.input}</pre>
      </Fold>
      <div className="ch-ap__answers">
        {answerButton("deny", t("workbench.approvals.deny"))}
        {answerButton("allow", t("workbench.approvals.allow"), {
          kind: "primary",
          ...(file && (sending || !file.given) ? { disabled: true } : {}),
        })}
      </div>
      {sameMinutes > 0 && (
        <div className="ch-ap__same">
          {answerButton("kind", w.same(sameMinutes), { "aria-describedby": `${id}-same` })}
          <p id={`${id}-same`} className="ch-ap__quiet">
            {w.sameHelp(
              app,
              `${system}: ${kindInWords(request.title, choices, lang)}`,
              request.deletes,
            )}
            {others > 0 && ` ${w.sameOthers(others)}`}
          </p>
        </div>
      )}
      {minutes.length > 0 && (
        <Fold
          label={w.wider(system)}
          open={wider}
          onToggle={() => {
            setWider(!wider);
          }}
        >
          <div className="ch-ap__answers">
            {minutes.map((m) => answerButton(m, w.widerButton(m)))}
          </div>
          <p className="ch-ap__quiet">{w.widerHelp(system)}</p>
        </Fold>
      )}
    </article>
  );
}

function Fold({
  label,
  open,
  onToggle,
  children,
}: {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="ch-ap__fold">
      <Disclosure shape="row" open={open} onToggle={onToggle} controls={id}>
        {label}
      </Disclosure>
      <div id={id} hidden={!open}>
        {children}
      </div>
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
