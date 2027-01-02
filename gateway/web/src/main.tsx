/** Start of the Workbench page of CustosHome: the building blocks and the Workbench of basis-app. */
import "@basis-app/ui/tokens.css";
import "@basis-app/ui/parts.css";
import "@basis-app/ui/three-columns.css";
import "@basis-app/ui/app-bar.css";
import "@basis-app/ui/dialog.css";
import "@basis-app/ui/picker.css";
import "@basis-app/workbench/workbench.css";
import "@basis-app/workbench/health.css";
import "@basis-app/workbench/versions.css";
import "@basis-app/workbench/services.css";
import "@basis-app/workbench/errors.css";
import "@basis-app/workbench/log.css";
import "@basis-app/workbench/packages.css";
import "@basis-app/workbench/rights.css";
import "@basis-app/workbench/ai-assistants.css";
import "@basis-app/workbench/api-keys.css";
import "@basis-app/workbench/tools.css";
import "@basis-app/workbench/calls.css";
import "@basis-app/workbench/account.css";
import "@basis-app/workbench/users.css";
import "@basis-app/workbench/backup.css";
import "@basis-app/workbench/maintenance.css";
import "./custoshome.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { browserReachability, confirmingFetch, watchedFetch, watchPage } from "@basis-app/ui";
import "@basis-app/ui/setup.css";
import { SETUP_PAGE } from "../../src/areas.ts";
import { App } from "./App.tsx";
import { Setup } from "./Setup.tsx";
import { startRouter } from "./router.ts";

// A bar on top says when CustosHome is away, back, or running in a newer version than this page. Every request of the
// page goes through it.
const version = document.querySelector<HTMLMetaElement>('meta[name="custoshome-version"]')?.content;
const reachability = browserReachability({
  clientVersion: version ? decodeURIComponent(version) : null,
});
// Where the server wants the person to confirm or to sign in again, the window of the Workbench asks, and the request
// goes out once more: everything set and typed on the page stays.
window.fetch = confirmingFetch(watchedFetch(reachability, window.fetch.bind(window)));
watchPage(reachability, { assetsPath: "/workbench/assets/" });
// Also for a person who stays on the page and does nothing: look once a minute while it is visible.
setInterval(() => {
  if (document.visibilityState === "visible" && reachability.state.stage !== "down")
    void reachability.check();
}, 60_000);

// The first start has no account and no Workbench yet.
const setup = window.location.pathname === SETUP_PAGE;
if (!setup) startRouter();
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>{setup ? <Setup /> : <App reachability={reachability} />}</StrictMode>,
  );
