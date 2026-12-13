/** Start of the Workbench page of CustosHome: the building blocks and the Workbench of basis-app. */
import "@basis-app/ui/tokens.css";
import "@basis-app/ui/parts.css";
import "@basis-app/ui/three-columns.css";
import "@basis-app/workbench/workbench.css";
import "@basis-app/workbench/packages.css";
import "@basis-app/workbench/rights.css";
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
