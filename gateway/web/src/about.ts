/** What CustosHome says about itself and sends along, for the last two entries of the menu under the name. */
import {
  type AboutApp,
  collectDetails,
  createPageTrail,
  installErrorReporter,
} from "@basis-app/workbench";
import { MANUAL_URL, REPOSITORY, SUPPORT_URL } from "../../src/areas.ts";

const NAME = "CustosHome";
const meta = document.querySelector<HTMLMetaElement>('meta[name="custoshome-version"]')?.content;
/** The version the page belongs to; the server writes it into the page. */
export const VERSION = meta ? decodeURIComponent(meta) : "";
const source = `https://github.com/${REPOSITORY}`;

const TEXT = {
  en: "One secured gateway between your AI assistant and the systems of your home. It runs at your place and decides at every call whether the assistant may make it.",
  de: "Ein gesichertes Tor zwischen deinem KI-Assistenten und den Systemen deines Zuhauses. Es läuft bei dir und entscheidet bei jedem Aufruf, ob der Assistent ihn machen darf.",
};

export const aboutApp = (language: "en" | "de"): AboutApp => ({
  name: NAME,
  version: VERSION,
  text: TEXT[language],
  licence: "Apache-2.0",
  source,
  manual: MANUAL_URL.replace("{lang}", language),
  releases: `${source}/releases`,
  support: SUPPORT_URL,
});

/** Errors of the page go to the Workbench by themselves. */
const reporter = installErrorReporter({
  version: VERSION,
  area: () => window.location.pathname.slice(1),
});
/** The last pages, without ids; the person sees them before sending. */
export const trail = createPageTrail();
export const reportDetails = () =>
  collectDetails({
    app: { name: NAME, version: VERSION },
    pages: trail.pages(),
    errors: reporter.recent(),
  });
