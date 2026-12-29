/**
 * How many approvals wait for the person signed in, kept current while the page is open (#154): for the count in the
 * navigation and the title of the tab. It also asks while the tab is in the background, since that is when the title
 * helps; browsers then slow it down to about once a minute.
 */
import { useEffect, useState } from "react";

const VISIBLE_MS = 5_000;
const HIDDEN_MS = 15_000;
/** Asking counts as using the session. A page nobody touched for a day stops, so that a forgotten tab still signs out. */
const UNUSED_MS = 24 * 60 * 60_000;

/** `null` until the first answer. */
export function useWaitingApprovals(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    let asking = false;
    let used = Date.now();
    const ask = async () => {
      if (asking) return;
      asking = true;
      clearTimeout(timer);
      let signedOut = false;
      try {
        const response = await fetch("/api/approvals", {
          credentials: "same-origin",
          headers: { accept: "application/json" },
        });
        signedOut = response.status === 401 || response.status === 403;
        if (response.ok && !ended)
          setCount(((await response.json()) as { waiting: unknown[] }).waiting.length);
      } catch {
        // Not reachable: keep the count; the connection bar says so.
      }
      asking = false;
      if (ended || signedOut || Date.now() - used > UNUSED_MS) return;
      timer = setTimeout(
        () => void ask(),
        document.visibilityState === "visible" ? VISIBLE_MS : HIDDEN_MS,
      );
    };
    const touched = () => {
      used = Date.now();
    };
    const back = () => {
      if (document.visibilityState !== "visible") return;
      touched();
      void ask();
    };
    void ask();
    addEventListener("pointerdown", touched);
    addEventListener("keydown", touched);
    addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      ended = true;
      clearTimeout(timer);
      removeEventListener("pointerdown", touched);
      removeEventListener("keydown", touched);
      removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
  return count;
}
