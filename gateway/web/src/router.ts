/**
 * Links inside the Workbench and "My account" open without loading the page again; the back button follows. Other
 * links (sign-in, setting up the second factor) load as usual.
 */
import { useSyncExternalStore } from "react";
import { APPROVALS_BASE, MY_CALLS_BASE, WORKBENCH_BASE, isAccountPage } from "../../src/areas.ts";

const listeners = new Set<() => void>();
let where = { pathname: location.pathname, search: location.search, hash: location.hash };
const tell = () => {
  where = { pathname: location.pathname, search: location.search, hash: location.hash };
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
    const under = (base: string) => url.pathname === base || url.pathname.startsWith(`${base}/`);
    const inside =
      under(WORKBENCH_BASE) ||
      under(APPROVALS_BASE) ||
      under(MY_CALLS_BASE) ||
      isAccountPage(url.pathname);
    if (url.origin !== location.origin || !inside) return;
    event.preventDefault();
    go(url.pathname + url.search);
  });
}

/** In the shape `usePageBelow` of basis-app asks for. */
export const router = { base: "/", go, useLocation: useWhere, start: () => () => undefined };
