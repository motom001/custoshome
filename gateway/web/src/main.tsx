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
import "@basis-app/workbench/approvals.css";
import "@basis-app/workbench/users.css";
import "@basis-app/workbench/web-access.css";
import "@basis-app/workbench/backup.css";
import "./custoshome.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { startRouter } from "./router.ts";

startRouter();
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
