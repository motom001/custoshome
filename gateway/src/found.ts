/** What the page "Found" gets from `/api/discovery` (ADR 0002): plain types, shared by server and browser. */
export interface Suggestion {
  key: string;
  package: string;
  name: string;
  description: string;
  /** German name and description, when the catalogue has them. */
  de: { name: string; description: string } | null;
  sign: { type: string; value: string; name: string };
  finding: { type: string; value: string; source: string; finder: string; where: string };
  /** true: something answered at `finding.where`; false: nothing answered; null: not tried (no or no private address). */
  reachable: boolean | null;
  /** The addresses CustosHome knocked on, in order. */
  tried: string[];
  /** The finder's state line, e.g. Docker's "Up 2 hours (healthy)". */
  status?: string;
  installed: boolean;
  hint: boolean;
  /** The address to enter, from the installed package's patterns; null until it is installed. */
  values: Record<string, string> | null;
}

export interface DiscoveryView {
  searched: string;
  finders: Array<{ package: string; ok: boolean; text: string }>;
  catalogue: { ok: boolean; error?: string };
  suggested: Suggestion[];
  maybe: Suggestion[];
  /** Findings no package knows; `hidden` ones were set aside ("not now"). */
  unknown: Array<{
    key: string;
    type: string;
    value: string;
    source: string;
    where: string;
    hidden: boolean;
  }>;
  /**
   * Findings that are only hints (a MAC address, an open port) and fit no package, counted per finder (#109): one
   * by one they would bury the rest, and that no package knows a network card says little.
   */
  quiet: Array<{ finder: string; name: string; type: string; count: number }>;
  known: Array<{ package: string; name: string; where: string }>;
  hidden: Suggestion[];
}
