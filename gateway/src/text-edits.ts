import { createHmac, randomBytes } from "node:crypto";
import { HIDDEN, hideSecretsInText } from "@basis-app/server";
import { hashOf } from "./input-hash.ts";
import { toolOf } from "./uploads.ts";

/**
 * Changes of a text file that come with the call itself (#192): exact places, old text and new text. Reading a file
 * hides its passwords, so a whole file sent back would overwrite them; that is why only the places come.
 *
 * - The person sees the changed lines with the request. They are only in memory and never in a log: compose files hold
 *   passwords. What the log, the request and its list get instead of the texts is a fingerprint.
 * - Each change is asked by itself: no release and no plan covers it.
 */
export interface Edit {
  old: string;
  new: string;
}

/** One line for the person; `gap`: lines between two places are left out. */
export type LineChange =
  { kind: "same" | "removed" | "added"; line: number; text: string } | { kind: "gap" };

export class EditProblem extends Error {}

export const EDITS_MAX = 50;
export const EDIT_CHARS = 10_000;
/** The input that holds the texts. */
export const EDITS_INPUT = "edits";
/** Longer than a request waits and its yes counts. */
const KEPT_MS = 16 * 60_000;
const LINES_BEFORE = 3;
const LINES_AFTER = 1;

/** The new text and the lines that differ. Throws an `EditProblem` when an edit does not fit exactly one place. */
export function applyEdits(
  before: string,
  edits: readonly Edit[],
): { after: string; changes: LineChange[] } {
  // Only what reading shows can be named: otherwise "found" or "not found" would give away a password bit by bit.
  const shown = hideSecretsInText(before);
  const once = (text: string, part: string) => {
    const at = text.indexOf(part);
    return at >= 0 && text.indexOf(part, at + 1) < 0 ? at : -1;
  };
  const places = edits.map((edit, i) => {
    if (edit.new.includes(HIDDEN) && !before.includes(HIDDEN))
      throw new EditProblem(
        `Edit ${i + 1}: "${HIDDEN}" stands for a password that is not shown. Name a shorter part of the text without it.`,
      );
    const at = once(shown, edit.old) < 0 ? -1 : once(before, edit.old);
    if (at < 0)
      throw new EditProblem(
        `Edit ${i + 1}: the old text must be in the file exactly once, as reading shows it. Add more of the text around it.`,
      );
    return { at, end: at + edit.old.length, text: edit.new };
  });
  places.sort((a, b) => a.at - b.at);
  if (places.some((p, i) => i > 0 && p.at < places[i - 1]!.end))
    throw new EditProblem("Two edits change the same place.");

  const applied = (from: number, to: number) => {
    let out = "";
    let done = from;
    for (const p of places)
      if (p.at >= from && p.end <= to) {
        out += before.slice(done, p.at) + p.text;
        done = p.end;
      }
    return out + before.slice(done, to);
  };
  const after = applied(0, before.length);
  if (after === before) throw new EditProblem("These edits change nothing.");

  // Whole lines around each place; places on the same lines belong together.
  const blocks: { from: number; to: number }[] = [];
  for (const p of places) {
    const from = p.at === 0 ? 0 : before.lastIndexOf("\n", p.at - 1) + 1;
    const next = before.indexOf("\n", p.end);
    const to = next < 0 ? before.length : next;
    const last = blocks.at(-1);
    if (last && from <= last.to) last.to = to;
    else blocks.push({ from, to });
  }
  const all = before.split("\n");
  const crlf = before.includes("\r\n");
  const say = (text: string) => visible(crlf ? text.replace(/\r$/u, "") : text);
  const changes: LineChange[] = [];
  /** Lines of the old text said so far, and how many more lines the new text has by then. */
  let said = 0;
  let more = 0;
  const same = (from: number, to: number) => {
    for (let n = Math.max(from, said); n < Math.min(to, all.length); n++) {
      changes.push({ kind: "same", line: n + 1, text: say(hideSecretsInText(all[n]!)) });
      said = n + 1;
    }
  };
  for (const [i, block] of blocks.entries()) {
    const old = before.slice(block.from, block.to).split("\n");
    const now = applied(block.from, block.to).split("\n");
    const grown = now.length - old.length;
    let start = before.slice(0, block.from).split("\n").length - 1;
    while (old.length && now.length && old[0] === now[0]) {
      old.shift();
      now.shift();
      start++;
    }
    while (old.length && now.length && old.at(-1) === now.at(-1)) {
      old.pop();
      now.pop();
    }
    if (!old.length && !now.length) continue;
    if (changes.length && start - LINES_BEFORE > said) changes.push({ kind: "gap" });
    same(start - LINES_BEFORE, start);
    for (const text of old) changes.push({ kind: "removed", line: ++start, text: say(text) });
    let at = start - old.length + more;
    for (const text of now) changes.push({ kind: "added", line: ++at, text: say(text) });
    said = start;
    more += grown;
    const next = blocks[i + 1];
    const until = next ? before.slice(0, next.from).split("\n").length - 1 : all.length;
    same(start, Math.min(start + LINES_AFTER, until));
  }
  return { after, changes };
}

/** Characters nobody sees, or that turn the text around, are named. */
const visible = (text: string) =>
  text.replace(
    /(?!\t)[\p{Cc}\p{Cf}\u2028\u2029]/gu,
    (c) => `‹U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}›`,
  );

/** Whoever writes a compose file decides what runs on the server. */
export const isCompose = (path: string) => /(?:^|\/)(?:docker-)?compose[^/]*\.ya?ml$/iu.test(path);

type Look = (input: Record<string, unknown>) => Promise<LineChange[] | { problem: string }>;

export class TextEdits {
  private readonly clock: () => number;
  /** So that nobody can guess what stands in a file by its fingerprint; a new one after every start. */
  private readonly key = randomBytes(32);
  private readonly looks = new Map<string, Look>();
  private readonly readers = new Set<string>();
  private readonly kept = new Map<string, { changes: LineChange[]; until: number }>();

  constructor(clock: () => number) {
    this.clock = clock;
  }

  fingerprint(content: string | Uint8Array): string {
    return createHmac("sha256", this.key).update(content).digest("hex").slice(0, 12);
  }

  /** A tool that changes a text file, or null when it goes. */
  target(tool: string, look: Look | null): void {
    if (look) this.looks.set(tool, look);
    else this.looks.delete(tool);
  }

  /** A tool whose answer is the content of a file. */
  reader(tool: string, on: boolean): void {
    if (on) this.readers.add(tool);
    else this.readers.delete(tool);
  }

  takes(tool: string): boolean {
    return this.looks.has(toolOf(tool));
  }

  reads(tool: string): boolean {
    return this.readers.has(toolOf(tool));
  }

  /** What would change, before the person is asked. */
  look(tool: string, input: Record<string, unknown>): ReturnType<Look> {
    return this.looks.get(toolOf(tool))!(input);
  }

  /** The input as the log, the request and everything else but the tool itself see it. */
  withoutTexts(input: Record<string, unknown>): Record<string, unknown> {
    const edits = input[EDITS_INPUT];
    return edits === undefined
      ? input
      : {
          ...input,
          [EDITS_INPUT]: `${Array.isArray(edits) ? edits.length : "?"} (${this.fingerprint(hashOf(edits))})`,
        };
  }

  keep(call: string, changes: LineChange[]): void {
    const now = this.clock();
    for (const [key, k] of this.kept) if (k.until <= now) this.kept.delete(key);
    this.kept.set(call, { changes, until: now + KEPT_MS });
  }

  /** null: not known any more, for example after a restart. */
  changesOf(call: string | undefined): LineChange[] | null {
    const kept = this.kept.get(call ?? "");
    return kept && kept.until > this.clock() ? kept.changes : null;
  }
}
