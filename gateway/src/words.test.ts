import { readFileSync, readdirSync } from "node:fs";
import { parseSync } from "vite";
import { expect, it } from "vitest";

/**
 * German is complete: wherever the code writes texts as `{ en: {…}, de: {…} }`, both languages have the same keys. Read
 * from the source, so a new list of texts is checked without being named here.
 */

/** As much of the syntax tree as this needs. */
interface Node {
  readonly type: string;
  readonly start: number;
  readonly name?: string;
  readonly value?: unknown;
  readonly key?: Node;
  readonly argument?: Node;
  readonly expression?: Node;
  readonly properties?: readonly Node[];
}
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

/** The object behind `as const` or `satisfies …`. */
function objectIn(value: unknown): Node | null {
  if (!isNode(value)) return null;
  if (value.type === "ObjectExpression") return value;
  return /^TS(?:As|Satisfies)Expression$/u.test(value.type) ? objectIn(value.expression) : null;
}
const keyOf = (p: Node) => p.key?.name ?? String(p.key?.value);

/** `a`, `b`, `b.c` …; `...LOG_TEXTS_EN` and `...LOG_TEXTS_DE` count as the same. */
const keysOf = (object: Node, before = ""): string[] =>
  object.properties!.flatMap((p) => {
    if (p.type === "SpreadElement")
      return [`${before}...${(p.argument?.name ?? "").replace(/_(?:EN|DE)$/u, "")}`];
    const inner = objectIn(p.value);
    const key = before + keyOf(p);
    return [key, ...(inner ? keysOf(inner, `${key}.`) : [])];
  });

function pairsIn(file: string, code: string) {
  const pairs: { where: string; en: string[]; de: string[] }[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    if (!isNode(node)) return;
    if (node.type === "ObjectExpression") {
      const [en, de] = ["en", "de"].map((language) => {
        const texts = node.properties!.find((p) => p.type === "Property" && keyOf(p) === language);
        const object = objectIn(texts?.value);
        return object && keysOf(object).toSorted();
      });
      const line = code.slice(0, node.start).split("\n").length;
      if (en && de) pairs.push({ where: `${file}:${line}`, en, de });
    }
    Object.values(node).forEach(walk);
  };
  const { program, errors } = parseSync(file, code);
  expect(errors, file).toEqual([]);
  walk(program);
  return pairs;
}

it("has every text in both languages", () => {
  const pairs = ["../src/", "../web/src/"].flatMap((folder) => {
    const dir = new URL(folder, import.meta.url);
    return readdirSync(dir)
      .filter((file) => /\.tsx?$/u.test(file) && !file.includes(".test."))
      .flatMap((file) => pairsIn(file, readFileSync(new URL(file, dir), "utf8")));
  });
  expect(pairs.length).toBeGreaterThan(5);
  for (const { where, en, de } of pairs) expect(de, where).toEqual(en);
});

it("notices a text that one language lacks", () => {
  const code = `const W = { en: { a: "", b: { c: "" } }, de: { a: "", b: {} } } as const;`;
  expect(pairsIn("demo.ts", code)).toEqual([
    { where: "demo.ts:1", en: ["a", "b", "b.c"], de: ["a", "b"] },
  ]);
});
