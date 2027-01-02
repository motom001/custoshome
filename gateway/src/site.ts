import { readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { WORKBENCH_BASE } from "./areas.ts";
import { VERSION } from "./version.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/** The file; null when there is none at this address, or a folder. */
function read(file: string) {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

/** The built page (`gateway/web/dist`): one page for every address, and its files under `/workbench/assets/`. */
export function siteFiles(folder: string) {
  const site = resolve(folder);
  const answer = (body: string | Buffer<ArrayBuffer>, type: string, cache: string) =>
    new Response(body, {
      headers: {
        "content-type": type,
        "cache-control": cache,
        "x-content-type-options": "nosniff",
      },
    });
  return {
    /** A built file, which holds no data; null for every other address. */
    asset(path: string): Response | null {
      if (!path.startsWith(`${WORKBENCH_BASE}/assets/`)) return null;
      const file = normalize(join(site, path.slice(WORKBENCH_BASE.length)));
      const body = file.startsWith(`${site}/`) ? read(file) : null;
      if (!body) return new Response("Not found", { status: 404 });
      return answer(
        body,
        TYPES[extname(file)] ?? "application/octet-stream",
        "public, max-age=31536000, immutable",
      );
    },
    /** The page carries the version it belongs to, so an open one notices that a newer CustosHome runs. */
    page(): Response {
      const html = readFileSync(join(site, "index.html"), "utf8").replace(
        "<head>",
        () => `<head><meta name="custoshome-version" content="${encodeURIComponent(VERSION)}">`,
      );
      return answer(html, TYPES[".html"]!, "no-cache");
    },
  };
}
