/**
 * Workbench → Encryption (#142): the state of the key, the emergency sheet with key and emergency code, and what is
 * sealed with the key. Talks to `/api/encryption` (`encryptionRoutes` of `@basis-app/server`). After the first
 * emergency sheet the server switches the nightly backup on.
 */
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Button, ConfirmLink, Notice, SectionTitle } from "@basis-app/ui";
import { PageHead } from "@basis-app/workbench";

const WORDS = {
  en: {
    title: "Encryption",
    lead: "CustosHome seals tokens, passwords and backups with one key. The key lies in the data folder and on your emergency sheet, never in a backup.",
    loadError: "Could not load the state of the key.",
    sheet: "Emergency sheet",
    sheetLead:
      "One page as PDF with the key and an emergency code. Without the key nobody can open a backup, not even you. The code lets you set a new password when nobody can sign in any more.",
    keep: "Print it or put it into your password manager, not next to the backups. Every download makes a new emergency code; the code of the sheet before stops working.",
    never: "No emergency sheet downloaded yet. The nightly backup starts once you have it.",
    outdated: "Your last emergency sheet holds another key. Download a new one.",
    used: "The emergency code of the last sheet was used and no longer works. Download a new one.",
    last: (at: string, by: string) => `Last downloaded ${at} by ${by}.`,
    download: "Download emergency sheet",
    downloading: "Preparing …",
    downloaded: "The emergency sheet is downloaded. Keep it in a safe place.",
    toBackup: "To the backup",
    fresh: "Please confirm first that it is you.",
    confirm: "Confirm sign-in",
    failed: "That did not work. Please try again.",
    internet: "Allow the emergency code from the internet too",
    internetHelp: (address: string) =>
      `Otherwise ${address} works only from the home network. After a wrong code everyone waits 30 seconds.`,
    key: "Key",
    state: "State",
    fingerprint: "Fingerprint",
    file: "File",
    sealed: "What is encrypted",
    kind: "What",
    count: "Number",
    unreadable: "Not readable",
    enterAgain: "These values cannot be read with the key in place. Enter them again:",
  },
  de: {
    title: "Verschlüsselung",
    lead: "CustosHome verschlüsselt Token, Passwörter und Sicherungen mit einem Schlüssel. Er liegt im Datenordner und steht auf deinem Notfallblatt, nie in einer Sicherung.",
    loadError: "Der Zustand des Schlüssels ließ sich nicht laden.",
    sheet: "Notfallblatt",
    sheetLead:
      "Eine Seite als PDF mit dem Schlüssel und einem Notfallcode. Ohne den Schlüssel kann niemand eine Sicherung öffnen, auch du nicht. Mit dem Code setzt du ein neues Passwort, wenn sich niemand mehr anmelden kann.",
    keep: "Druck es aus oder leg es in deinen Passwortmanager, nicht neben die Sicherungen. Jedes Herunterladen erzeugt einen neuen Notfallcode; der Code des Blatts davor gilt dann nicht mehr.",
    never:
      "Noch kein Notfallblatt heruntergeladen. Die nächtliche Sicherung beginnt, sobald du es hast.",
    outdated:
      "Auf deinem letzten Notfallblatt steht ein anderer Schlüssel. Lade ein neues herunter.",
    used: "Der Notfallcode des letzten Blatts wurde benutzt und gilt nicht mehr. Lade ein neues herunter.",
    last: (at: string, by: string) => `Zuletzt heruntergeladen ${at} von ${by}.`,
    download: "Notfallblatt herunterladen",
    downloading: "Wird vorbereitet …",
    downloaded: "Das Notfallblatt ist heruntergeladen. Bewahre es an einem sicheren Ort auf.",
    toBackup: "Zur Sicherung",
    fresh: "Bitte bestätige zuerst, dass du es bist.",
    confirm: "Anmeldung bestätigen",
    failed: "Das hat nicht geklappt. Bitte versuche es noch einmal.",
    internet: "Den Notfallcode auch aus dem Internet erlauben",
    internetHelp: (address: string) =>
      `Sonst geht ${address} nur aus dem Heimnetz. Nach einem falschen Code ist die Eingabe 30 Sekunden gesperrt.`,
    key: "Schlüssel",
    state: "Zustand",
    fingerprint: "Fingerabdruck",
    file: "Datei",
    sealed: "Was verschlüsselt ist",
    kind: "Was",
    count: "Anzahl",
    unreadable: "Nicht lesbar",
    enterAgain: "Diese Werte sind mit dem jetzigen Schlüssel nicht lesbar. Gib sie neu ein:",
  },
};

/** What this page reads of `GET /api/encryption`. */
interface Status {
  state: "ready" | "missing" | "lost" | "wrong";
  stateText: string;
  fingerprint: string | null;
  file: string;
  kinds: { id: string; label: string; count: number; unreadable: number }[];
  issues: {
    kind: string;
    label: string;
    ref: string;
    title: string | null;
    where: string | null;
  }[];
  sheet: {
    downloadedAt: number | null;
    by: string | null;
    current: boolean;
    codeUsedAt: number | null;
  };
  emergency?: { internet: boolean };
}

const API = "/api/encryption";

export function EncryptionPage({
  texts,
  narrow,
  here,
  backupHref,
}: {
  readonly texts: Parameters<typeof PageHead>[0]["texts"];
  readonly narrow: boolean;
  /** The address of this page, to come back to after confirming the sign-in. */
  readonly here: string;
  readonly backupHref: string;
}) {
  const language = texts.language === "de" ? "de" : "en";
  const w = WORDS[language];
  const [status, setStatus] = useState<Status | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<ReactNode>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(API, { headers: { "accept-language": language } });
      if (!r.ok) throw new Error(String(r.status));
      setStatus((await r.json()) as Status);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [language]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Sends a request that needs a fresh sign-in; says what went wrong, else hands the answer on. */
  const ask = async (
    path: string,
    init: RequestInit,
    then: (r: Response) => Promise<ReactNode>,
  ) => {
    setBusy(true);
    setSaid(null);
    try {
      const r = await fetch(`${API}${path}`, {
        ...init,
        headers: { "accept-language": language, ...init.headers },
      });
      if (r.ok) {
        setSaid(await then(r));
        await load();
        return;
      }
      const answer = (await r.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      setSaid(
        answer?.error === "freshSignIn" ? (
          <Notice tone="warn">
            {w.fresh}{" "}
            <ConfirmLink
              href={`/signin/fresh?next=${encodeURIComponent(here)}`}
              onConfirmed={() => setSaid(null)}
            >
              {w.confirm}
            </ConfirmLink>
          </Notice>
        ) : (
          <Notice tone="bad">{answer?.message ?? w.failed}</Notice>
        ),
      );
    } catch {
      setSaid(<Notice tone="bad">{w.failed}</Notice>);
    } finally {
      setBusy(false);
    }
  };

  const download = () =>
    ask("/sheet", {}, async (r) => {
      const name = /filename="([^"]+)"/u.exec(r.headers.get("content-disposition") ?? "")?.[1];
      const url = URL.createObjectURL(await r.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name ?? "emergency-sheet.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return (
        <Notice tone="good">
          {w.downloaded} <a href={backupHref}>{w.toBackup}</a>
        </Notice>
      );
    });

  const allowInternet = (internet: boolean) =>
    ask(
      "/emergency",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ internet }),
      },
      async () => null,
    );

  const sheet = status?.sheet;
  const warning = !sheet
    ? null
    : sheet.downloadedAt === null
      ? w.never
      : !sheet.current
        ? w.outdated
        : sheet.codeUsedAt !== null
          ? w.used
          : null;
  const when = (at: number) =>
    new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(at);

  return (
    <div className="ba-wb-page ch-encryption">
      <PageHead title={w.title} narrow={narrow} texts={texts}>
        <p>{w.lead}</p>
      </PageHead>
      {failed && <Notice tone="bad">{w.loadError}</Notice>}
      {status && sheet && (
        <>
          <section aria-labelledby="emergency-sheet">
            <SectionTitle id="emergency-sheet">{w.sheet}</SectionTitle>
            {warning && <Notice tone="warn">{warning}</Notice>}
            <p>{w.sheetLead}</p>
            <p className="ch-encryption__quiet">{w.keep}</p>
            {sheet.downloadedAt !== null && (
              <p className="ch-encryption__quiet">
                {w.last(when(sheet.downloadedAt), sheet.by ?? "–")}
              </p>
            )}
            <Button
              kind="primary"
              busy={busy}
              busyText={w.downloading}
              disabled={status.state !== "ready"}
              onClick={() => void download()}
            >
              {w.download}
            </Button>
            <div aria-live="polite">{said}</div>
            {status.emergency && (
              <>
                <label className="ch-encryption__check">
                  <input
                    type="checkbox"
                    checked={status.emergency.internet}
                    disabled={busy}
                    onChange={(e) => void allowInternet(e.currentTarget.checked)}
                  />
                  {w.internet}
                </label>
                <p className="ch-encryption__quiet">
                  {w.internetHelp(`${window.location.origin}/emergency`)}
                </p>
              </>
            )}
          </section>
          <section aria-labelledby="encryption-key">
            <SectionTitle id="encryption-key">{w.key}</SectionTitle>
            <dl className="ch-encryption__facts">
              <dt>{w.state}</dt>
              <dd>{status.stateText}</dd>
              <dt>{w.fingerprint}</dt>
              <dd>{status.fingerprint ?? "–"}</dd>
              <dt>{w.file}</dt>
              <dd>{status.file}</dd>
            </dl>
          </section>
          <section aria-labelledby="encryption-sealed">
            <SectionTitle id="encryption-sealed">{w.sealed}</SectionTitle>
            <table className="ch-encryption__table">
              <thead>
                <tr>
                  <th scope="col">{w.kind}</th>
                  <th scope="col">{w.count}</th>
                  <th scope="col">{w.unreadable}</th>
                </tr>
              </thead>
              <tbody>
                {status.kinds.map((k) => (
                  <tr key={k.id}>
                    <th scope="row">{k.label}</th>
                    <td>{k.count}</td>
                    <td>{k.unreadable}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {status.issues.length > 0 && (
              <>
                <Notice tone="warn">{w.enterAgain}</Notice>
                <ul>
                  {status.issues.map((i) => (
                    <li key={`${i.kind} ${i.ref}`}>
                      {[i.label, i.title, i.where].filter(Boolean).join(" · ")}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
