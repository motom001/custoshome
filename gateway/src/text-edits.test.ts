import { describe, expect, it } from "vitest";
import { type LineChange, applyEdits, isCompose } from "./text-edits.ts";

const compose = `services:
  web:
    image: ghcr.io/demo/web:1.4.0
    environment:
      DB_PASSWORD: made-up-pass
    ports:
      - 8080:80
  cache:
    image: valkey:8
`;
/** `-3 text`, `+3 text`, ` 3 text`, `…`. */
const short = (changes: LineChange[]) =>
  changes.map((c) =>
    c.kind === "gap" ? "…" : `${{ same: " ", removed: "-", added: "+" }[c.kind]}${c.line}${c.text}`,
  );

describe("changes of a text file (#192)", () => {
  it("replaces exact places and shows their lines, passwords around them hidden", () => {
    const { after, changes } = applyEdits(compose, [
      { old: "valkey:8", new: "valkey:9\n    restart: always" },
      { old: "web:1.4.0", new: "web:1.5.0" },
    ]);
    expect(after).toBe(
      compose.replace("1.4.0", "1.5.0").replace("valkey:8", "valkey:9\n    restart: always"),
    );
    expect(short(changes)).toEqual([
      " 1services:",
      " 2  web:",
      "-3    image: ghcr.io/demo/web:1.4.0",
      "+3    image: ghcr.io/demo/web:1.5.0",
      " 4    environment:",
      "…",
      " 6    ports:",
      " 7      - 8080:80",
      " 8  cache:",
      "-9    image: valkey:8",
      "+9    image: valkey:9",
      "+10    restart: always",
      " 10",
    ]);
    const next = applyEdits(compose, [{ old: "    ports:\n", new: "" }]);
    expect(short(next.changes)).toEqual([
      " 3    image: ghcr.io/demo/web:1.4.0",
      " 4    environment:",
      " 5      DB_PASSWORD: (hidden)",
      "-6    ports:",
      " 7      - 8080:80",
    ]);
  });

  it("takes two places on one line together, and works on every line, first and last", () => {
    const two = applyEdits("a b c\nd", [
      { old: "c", new: "3" },
      { old: "a", new: "1" },
    ]);
    expect(two.after).toBe("1 b 3\nd");
    expect(short(two.changes)).toEqual(["-1a b c", "+11 b 3", " 2d"]);
    expect(short(applyEdits("a\nb", [{ old: "b", new: "x\ny" }]).changes)).toEqual([
      " 1a",
      "-2b",
      "+2x",
      "+3y",
    ]);
    expect(short(applyEdits("a\r\nb\r\n", [{ old: "a", new: "x\u202ey" }]).changes)).toEqual([
      "-1a",
      "+1x‹U+202E›y",
      " 2b",
    ]);
    // The same as replacing by hand, whatever the places are.
    const text = Array.from({ length: 40 }, (_, i) => `line${i}.`).join("\n");
    for (let i = 0; i < 39; i++) {
      const edits = [
        { old: `line${i}.\n`, new: i % 2 ? "" : "new\nlines\n" },
        { old: `line${i + 1}.`, new: "end" },
      ];
      const { after, changes } = applyEdits(text, edits);
      expect(after).toBe(edits.reduce((t, e) => t.replace(e.old, e.new), text));
      const [old, now] = [text.split("\n"), after.split("\n")];
      for (const c of changes)
        if (c.kind !== "gap") expect((c.kind === "added" ? now : old)[c.line - 1]).toBe(c.text);
    }
  });

  it("refuses what does not fit exactly one place, and tells nothing about hidden text", () => {
    const why = (...edits: { old: string; new: string }[]) => {
      try {
        applyEdits(compose, edits);
        return "it worked";
      } catch (error) {
        return (error as Error).message;
      }
    };
    const unknown = why({ old: "nothing like it", new: "x" });
    expect(unknown).toContain("exactly once");
    expect(why({ old: "image:", new: "x" })).toBe(unknown);
    // Right or wrong: the same answer.
    expect(why({ old: "DB_PASSWORD: made-up", new: "x" })).toBe(unknown);
    expect(why({ old: "DB_PASSWORD: (hidden)", new: "x" })).toBe(unknown);
    expect(why({ old: "valkey:8", new: "(hidden)" })).toContain("stands for a password");
    expect(why({ old: "valkey:8", new: "a" }, { old: "key:8", new: "b" })).toContain("same place");
    expect(why({ old: "valkey:8", new: "valkey:8" })).toContain("change nothing");
  });

  it("knows compose files", () => {
    for (const yes of ["compose.yaml", "web/docker-compose.yml", "a/docker-compose.prod.yml"])
      expect(isCompose(yes), yes).toBe(true);
    for (const no of ["decompose.yml", "compose/readme.md", "notes.yaml"])
      expect(isCompose(no), no).toBe(false);
  });
});
