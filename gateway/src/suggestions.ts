import type { McpTool } from "@basis-app/server";
import type { Discovery, DiscoveryView, Suggestion } from "./discovery.ts";

/** The package that hears the home network (mDNS and SSDP) in the registry. */
const NETWORK_FINDER = "network_discovery";
/** At most this many lines per list, so that a busy network does not flood the assistant. */
const MAX = 60;

/**
 * The page "Found" for the assistant (#107): which packages CustosHome suggests for what it found, and what it found
 * that no package knows. It only reads; it installs nothing and gives no setting values.
 */
export function suggestionsTool(
  discovery: Discovery,
): McpTool<{ again?: boolean; hidden?: boolean }> {
  return {
    name: "custoshome.gateway.suggestions",
    title: { en: "Suggested packages", de: "Vorgeschlagene Pakete" },
    description:
      "Tells which packages CustosHome suggests for the systems it found in the home (Docker containers, devices " +
      "that announce themselves over mDNS or SSDP, MAC addresses of known makers), with the address it found, and " +
      'lists the findings no package knows yet. The same as the Workbench page "Found". Use it to recommend ' +
      "packages to add; to tell what an unknown device is, combine its address with the device lists of the router " +
      "(FRITZ!Box, Omada) and with network_discovery.mdns.list. Installing stays with the admin in the Workbench.",
    kind: "read",
    inputSchema: {
      type: "object",
      properties: {
        again: {
          type: "boolean",
          description:
            "Search again now instead of using the last search (asks every finder, takes a few seconds).",
        },
        hidden: {
          type: "boolean",
          description: 'Also list the suggestions the admin set aside ("not now").',
        },
      },
      additionalProperties: false,
    },
    summary: (input) => ({ again: !!input.again, hidden: !!input.hidden }),
    run: async (input) => {
      const view = await discovery.view(!!input.again);
      return { text: describe(view, !!input.hidden), data: dataOf(view, !!input.hidden) };
    },
  };
}

const where = (s: Suggestion) => s.finding.where || "address unknown";

function line(s: Suggestion): string {
  const reach =
    s.reachable === true ? "answers" : s.reachable === false ? "did not answer" : "not checked";
  const found = `${s.sign.name || s.finding.value} (${s.finding.type}, ${where(s)}, ${reach}, found by ${s.finding.finder})`;
  return `- ${s.name} [${s.package}]${s.installed ? " (installed, not yet set up for this address)" : ""}: ${found}`;
}

function list(title: string, lines: string[]): string[] {
  if (!lines.length) return [];
  const more = lines.length > MAX ? [`- … and ${lines.length - MAX} more`] : [];
  return [title, ...lines.slice(0, MAX), ...more];
}

/** The answer for the assistant: short lines, the suggestions first. */
export function describe(view: DiscoveryView, hidden = false): string {
  const out: string[] = [`Last search: ${view.searched}.`];
  if (!view.catalogue.ok)
    out.push(`The catalogue could not be read: ${view.catalogue.error ?? "unknown error"}.`);
  const failed = view.finders.filter((f) => !f.ok);
  out.push(
    view.finders.length
      ? `Finders: ${view.finders.map((f) => `${f.package}${f.ok ? "" : " (failed)"}`).join(", ")}.`
      : "Finders: none installed.",
  );
  for (const f of failed) out.push(`- ${f.package}: ${f.text}`);
  if (!view.finders.some((f) => f.package === NETWORK_FINDER))
    out.push(
      `Devices that announce themselves over mDNS or SSDP are not searched: the package ${NETWORK_FINDER} is not ` +
        "installed (it needs CustosHome in the network of the host).",
    );
  out.push(
    ...list("Suggested packages:", view.suggested.map(line)),
    ...list("Maybe (a weaker sign, such as the maker of a network card):", view.maybe.map(line)),
    ...list(
      "Found, but no package knows it:",
      view.unknown
        .filter((u) => hidden || !u.hidden)
        .map((u) => `- ${u.value} (${u.type}${u.where ? `, ${u.where}` : ""}, from ${u.source})`),
    ),
    ...list(
      "Only hints that fit no package (read the finder's own list for the single devices):",
      view.quiet.map(
        (q) =>
          `- ${q.name} [${q.finder}]: ${q.count} ${q.type === "mac" ? "MAC address" : "open port"}${q.count === 1 ? "" : "s"}`,
      ),
    ),
    ...list(
      "Already connected:",
      view.known.map((k) => `- ${k.name} [${k.package}]${k.where ? `: ${k.where}` : ""}`),
    ),
    ...(hidden ? list("Set aside by the admin:", view.hidden.map(line)) : []),
  );
  if (!view.suggested.length && !view.maybe.length) out.push("Nothing new to suggest.");
  return out.join("\n");
}

/** The structured answer: the view without the hidden parts unless asked, and without German texts. */
function dataOf(view: DiscoveryView, hidden: boolean): Record<string, unknown> {
  const plain = (s: Suggestion) => ({
    package: s.package,
    name: s.name,
    description: s.description,
    installed: s.installed,
    sign: s.sign,
    finding: s.finding,
    reachable: s.reachable,
    ...(s.status ? { status: s.status } : {}),
  });
  return {
    searched: view.searched,
    finders: view.finders,
    catalogue: view.catalogue,
    suggested: view.suggested.slice(0, MAX).map(plain),
    maybe: view.maybe.slice(0, MAX).map(plain),
    unknown: view.unknown
      .filter((u) => hidden || !u.hidden)
      .slice(0, MAX)
      .map(({ type, value, source, where }) => ({ type, value, source, where })),
    quiet: view.quiet,
    known: view.known.slice(0, MAX),
    ...(hidden ? { hidden: view.hidden.slice(0, MAX).map(plain) } : {}),
  };
}
