/** What the page "Found" gets from `/api/discovery` (ADR 0002): plain types, shared by server and browser. */
export interface Suggestion {
  key: string;
  package: string;
  name: string;
  description: string;
  sign: { type: string; value: string; name: string };
  finding: { type: string; value: string; source: string; finder: string; where: string };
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
  unknown: Array<{ key: string; type: string; value: string; source: string; where: string }>;
  known: Array<{ package: string; name: string; where: string }>;
  hidden: Suggestion[];
}
