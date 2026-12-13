/**
 * Links inside the Workbench open without loading the page again; the back button follows. Other links (sign-in,
 * account) load as usual.
 */
import { useSyncExternalStore } from "react";
import { WORKBENCH_BASE } from "../../src/areas.ts";

const listeners = new Set<() => void>();
let where = { pathname: location.pathname, search: location.search };
const tell = () => {
  where = { pathname: location.pathname, search: location.search };
  for (const listener of listeners) listener();
};

export function go(path: string, replace = false) {
  const url = new URL(path, location.href);
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  tell();
}

export function useWhere() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => where,
  );
}

export function startRouter() {
  addEventListener("popstate", tell);
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.("a[href]");
    if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download"))
      return;
    const url = new URL(link.href);
    const inside = url.pathname === WORKBENCH_BASE || url.pathname.startsWith(`${WORKBENCH_BASE}/`);
    if (url.origin !== location.origin || !inside) return;
    event.preventDefault();
    go(url.pathname + url.search);
  });
}
