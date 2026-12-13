import { createRequire } from "node:module";

/** The name and version CustosHome shows, in one place for the server, the MCP endpoint and the packages. */
export const NAME = "CustosHome";

/**
 * The version of this build: in the image `CUSTOSHOME_VERSION`, set from the build argument `APP_VERSION` of the
 * shared image workflow (#50); otherwise the version in package.json.
 */
export const VERSION: string =
  process.env.CUSTOSHOME_VERSION?.trim() ||
  (createRequire(import.meta.url)("../package.json") as { version: string }).version;
