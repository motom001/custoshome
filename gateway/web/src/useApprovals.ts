/**
 * The state of "Approvals" (#149, #194): what waits, what runs without asking, what is done, and the answers. The list
 * and the page beside it share it, as the other areas of the Workbench do.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirmingFetch, maintenanceChanged } from "@basis-app/ui";
import { type Texts, countsChangedOnChange } from "@basis-app/workbench";
import type { Denied } from "./AfterDeny.tsx";
import {
  RESULTS,
  WORDS,
  type Answer,
  type Lang,
  type Past,
  type Release,
  type Reply,
  type Request,
  type Said,
  type Send,
  appInWords,
  byChat,
  headline,
  isKey,
  releaseIdOf,
} from "./approvals.ts";

export const API = "/api/approvals";
/** What the list can show. What waits is always there; "open" shows nothing else, and the page starts with it. */
export const FILTERS = ["all", "open", "runs", ...RESULTS] as const;
export interface Wanted {
  readonly filter: (typeof FILTERS)[number];
  readonly chat: string;
  readonly search: string;
}
const START: Wanted = { filter: "open", chat: "", search: "" };

const EVERY_MS = 3000;
const DONE_EVERY_MS = 10_000;

export const langOf = (texts: Texts): Lang => (texts.language.startsWith("de") ? "de" : "en");

export function useSend(texts: Texts): Send {
  return useCallback<Send>(
    (url, method = "GET", body) =>
      // A change asks the person to confirm it is them where the server wants that, and then goes out again.
      (method === "GET" ? fetch : confirmingFetch())(url, {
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
}

export function useApprovals({
  texts,
  visible,
  narrow,
  entry,
  hash,
  open,
}: {
  readonly texts: Texts;
  readonly visible: boolean;
  /** A phone: the list or one request. */
  readonly narrow: boolean;
  /** The request that is open. */
  readonly entry: string | undefined;
  /** The request a notification leads to. */
  readonly hash: string;
  /** Opens a request in the place of the address before. */
  readonly open: (id: string) => void;
}) {
  const t = texts.t;
  const lang = langOf(texts);
  const w = WORDS[lang];
  const send = useSend(texts);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState<readonly Past[] | null>(null);
  const [doneFailed, setDoneFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  // After a no the page asks whether that is enough (#174).
  const [denied, setDenied] = useState<Denied | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Kept here, so that on a phone the way back from a request leads to the same list; who leaves the page starts anew.
  const [wanted, setWanted] = useState(START);
  useEffect(() => {
    if (!visible) setWanted(START);
  }, [visible]);
  const counted = useMemo(() => countsChangedOnChange(), []);

  const loadDone = useCallback(async () => {
    try {
      const response = await send(`${API}/done`);
      if (!response.ok) throw new Error(String(response.status));
      setDone(((await response.json()) as { done: Past[] }).done);
      setDoneFailed(false);
    } catch {
      setDoneFailed(true);
    }
  }, [send]);
  const known = useRef<readonly string[]>([]);
  const load = useCallback(async (): Promise<Answer | null> => {
    try {
      const response = await send(API);
      if (!response.ok) throw new Error(String(response.status));
      const next = (await response.json()) as Answer;
      // One that is gone was answered or ran out: first the list has it, then it leaves the ones that wait.
      const ids = next.waiting.map((r) => r.id);
      if (known.current.some((id) => !ids.includes(id))) await loadDone();
      known.current = ids;
      setAnswer(next);
      setNow(Date.now());
      setFailed(false);
      counted(next.waiting.length);
      return next;
    } catch {
      setFailed(true);
      return null;
    }
  }, [counted, loadDone, send]);

  useEffect(() => {
    if (!visible) return;
    const shown = (work: () => Promise<unknown>) => () => {
      if (document.visibilityState !== "hidden") void work();
    };
    const [look, lookDone] = [shown(load), shown(loadDone)];
    const both = () => {
      look();
      lookDone();
    };
    both();
    document.addEventListener("visibilitychange", both);
    const timers = [setInterval(look, EVERY_MS), setInterval(lookDone, DONE_EVERY_MS)];
    return () => {
      document.removeEventListener("visibilitychange", both);
      timers.forEach(clearInterval);
    };
  }, [load, loadDone, visible]);

  const waiting = useMemo(() => byChat(answer?.waiting ?? []), [answer]);

  // Opens what is meant: the request of the notification; beside the list always the first one that waits; on a phone
  // only when it is the only one, and once, so that the way back leads to the list.
  const started = useRef(false);
  useEffect(() => {
    if (!visible) {
      started.current = false;
      return;
    }
    if (entry === undefined && hash) {
      started.current = true;
      open(hash);
      return;
    }
    if (!answer) return;
    const first = waiting[0];
    if (entry === undefined && first && (!narrow || (!started.current && waiting.length === 1)))
      open(first.id);
    started.current = true;
  }, [answer, entry, hash, narrow, open, visible, waiting]);

  /** The request that came by itself after an answer, where a tap may still be meant for the one before. */
  const [byItself, setByItself] = useState<string | null>(null);
  const stays = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (entry === stays.current) return;
    stays.current = entry;
    setSaid(null);
    setDenied(null);
  }, [entry]);
  /** On to the next one that waits; without one, the answered one stays and shows what became of it. */
  const next = (from: readonly Request[], after: number) => {
    const to = from[after] ?? from[0];
    if (!to) return;
    stays.current = to.id;
    setByItself(to.id);
    open(to.id);
  };

  const act = async (
    key: string,
    url: string,
    method: string,
    body: unknown,
    good: Said | null,
  ): Promise<Answer | null> => {
    setBusy(key);
    setSaid(null);
    let worked = false;
    let problem = t("workbench.approvals.failed");
    try {
      const response = await send(url, method, body);
      worked = response.ok;
      if (!worked) {
        const sent = (await response.json().catch(() => null)) as { error?: string } | null;
        problem = sent?.error ?? problem;
      }
    } catch {
      // Not reachable: said below.
    }
    if (worked) await loadDone();
    const after = await load();
    setSaid(worked ? good : { tone: "bad", text: problem });
    setBusy(null);
    return worked ? (after ?? answer) : null;
  };

  const nameOf = (app: string | null) =>
    app === null ? t("workbench.approvals.assistant") : appInWords(app, lang);

  return {
    answer,
    waiting,
    releases: answer?.releases ?? [],
    failed,
    done,
    doneFailed,
    busy,
    said,
    denied,
    now,
    byItself,
    wanted,
    /** A chat or a word is looked for in everything, not only in what waits. */
    want: (change: Partial<Wanted>) => {
      setWanted((was) => {
        const next = { ...was, ...change };
        const looks = change.chat || change.search;
        return looks && next.filter === "open" ? { ...next, filter: "all" } : next;
      });
    },
    nameOf,
    reply: async (r: Request, key: string, how: Reply) => {
      const what = headline(r, lang);
      const at = waiting.findIndex((o) => o.id === r.id);
      const after = await act(
        key,
        how === "always"
          ? `${API}/${encodeURIComponent(r.id)}/always`
          : `${API}/${encodeURIComponent(how === "kind" ? `${r.id}~kind` : r.id)}`,
        "POST",
        { allow: how !== "deny", ...(typeof how === "number" ? { releaseMinutes: how } : {}) },
        how === "deny"
          ? null
          : how === "kind"
            ? { tone: "good", text: w.sameSaid(answer?.sameMinutes ?? 0) }
            : { tone: "good", text: how === "always" ? w.alwaysSaid(nameOf(r.app)) : w.done(what) },
      );
      if (!after) return;
      if (how === "deny") setDenied({ id: r.id, what, app: nameOf(r.app), byKey: isKey(r.app) });
      else
        next(
          byChat(after.waiting).filter((o) => o.id !== r.id),
          at,
        );
    },
    /** Enough with the no. */
    onlyThis: () => {
      setDenied(null);
      next(waiting, 0);
    },
    lock: async (what: Denied) => {
      const good = { tone: "info", text: w.locked(what.app) } as const;
      if (await act("lock", `${API}/${encodeURIComponent(what.id)}/lock`, "POST", {}, good))
        setDenied(null);
    },
    unlock: (id: string) =>
      act(id, `${API}/locks/${encodeURIComponent(id)}`, "DELETE", undefined, {
        tone: "good",
        text: w.unlocked,
      }),
    stopAll: async () => {
      if (!(await act("stop", "/api/maintenance/on", "POST", { lockNow: true }, null))) return;
      setDenied(null);
      maintenanceChanged();
    },
    endStop: async () => {
      await act("end", "/api/maintenance/off", "POST", {}, { tone: "good", text: w.stopEnded });
      maintenanceChanged();
    },
    endRelease: (r: Release) =>
      act(r.id, `${API}/releases/${encodeURIComponent(r.id)}`, "DELETE", undefined, {
        tone: "good",
        text: t("workbench.approvals.release.ended"),
      }),
    /** Where a release stands in the list: with the request that gave it, as long as that is kept. */
    placeOf: (r: Release) => done?.find((p) => releaseIdOf(p) === r.id)?.id ?? r.id,
    addFile: async (id: string, file: File) => {
      const url = `${API}/${encodeURIComponent(id)}/file?name=${encodeURIComponent(file.name)}`;
      const { status } = await fetch(url, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      });
      await load();
      return status;
    },
  };
}
export type ApprovalsView = ReturnType<typeof useApprovals>;
