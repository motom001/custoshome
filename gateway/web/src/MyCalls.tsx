/**
 * "My calls" in the work area: what the AI assistants and API keys of the person signed in did. The list is the one of
 * the area Calls; the page beside it says in a few words what happened, with the technical details folded away. What a
 * call did step by step stands in the Workbench.
 */
import { useMemo, useState } from "react";
import { Facts, Notice, Tag } from "@basis-app/ui";
import { PageHead, type Texts, useCalls } from "@basis-app/workbench";
import type { CallInWords } from "../../src/my-calls.ts";
import { Fold } from "./Fold.tsx";
import { langOf } from "./useApprovals.ts";

type View = ReturnType<typeof useCalls>;
type Call = NonNullable<View["calls"]>[number];

/** As `IN_WORDS` of the server; its file would bring server code into the page. */
const IN_WORDS: typeof import("../../src/my-calls.ts").IN_WORDS = "custoshome:words";
const TONE = {
  ok: "good",
  confirmed: "good",
  previewed: "info",
  refused: "warn",
  failed: "bad",
} as const;

const inWords = (call: Call) => call.input[IN_WORDS] as CallInWords | undefined;

/** The own calls, each named in the language of the page instead of by its technical name. */
export function useMyCalls(texts: Texts, visible: boolean) {
  const view = useCalls({ api: "/api/my", visible });
  const lang = langOf(texts);
  const { calls, found } = view;
  const named = useMemo(() => {
    const name = (c: Call): Call => {
      const words = inWords(c);
      return words?.tool ? { ...c, tool: `${words.system[lang]}: ${words.tool[lang]}` } : c;
    };
    return {
      calls: calls && calls.map(name),
      found: found && { ...found, calls: found.calls.map(name) },
    };
  }, [calls, found, lang]);
  const technical = useMemo(
    () => new Map([...(calls ?? []), ...(found?.calls ?? [])].map((c) => [c.seq, c.tool])),
    [calls, found],
  );
  return { list: { ...view, ...named } as View, technical };
}
export type MyCallsView = ReturnType<typeof useMyCalls>;

export function MyCallPage({
  view: { list, technical },
  texts,
  entry,
  narrow,
}: {
  readonly view: MyCallsView;
  readonly texts: Texts;
  readonly entry?: string;
  readonly narrow: boolean;
}) {
  const t = texts.t;
  const lang = langOf(texts);
  const [open, setOpen] = useState(false);
  const is = (c: Call) => String(c.seq) === entry;
  const call = list.calls?.find(is) ?? list.found?.calls.find(is);
  if (!call)
    return (
      <div className="ch-ap">
        <PageHead
          title={t("workbench.calls.title")}
          texts={texts}
          narrow={narrow}
          over={t("custoshome.my-area")}
        >
          <p>{t("workbench.calls.lead")}</p>
        </PageHead>
        {entry !== undefined && list.calls && (
          <Notice tone="warn">{t("workbench.calls.gone")}</Notice>
        )}
      </div>
    );
  const words = inWords(call);
  const input = Object.entries(call.input).filter(([key]) => key !== IN_WORDS);
  const number = (n: number) => n.toLocaleString(texts.language, { maximumFractionDigits: 1 });
  const said = call.answer ?? call.preview;
  return (
    <div className="ch-ap">
      <article className="ch-ap__card">
        <div className="ch-ap__body">
          <p className="ch-ap__who">
            <strong>{call.who.name}</strong>{" "}
            <Tag small tone={TONE[call.result]}>
              {t(`workbench.calls.result.${call.result}`)}
            </Tag>
          </p>
          <h3>
            <bdi>{words?.tool?.[lang] ?? call.tool}</bdi>
          </h3>
          {call.result === "refused" && (
            <Notice tone="warn">{t("custoshome.my-calls.refused")}</Notice>
          )}
          {call.result === "failed" && (
            <Notice tone="bad">
              {call.why
                ? t("workbench.calls.error", { error: call.why })
                : t("workbench.calls.why.none")}
            </Notice>
          )}
          {said && <p className="ch-my__said">{said}</p>}
          <Facts
            rows={[
              {
                label: t("workbench.calls.when"),
                value: new Date(call.at).toLocaleString(texts.language, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              },
              {
                label: t("custoshome.my-calls.system"),
                value: words?.system[lang] ?? call.package,
              },
              {
                label: t("workbench.calls.who"),
                value: `${call.who.name} (${t(`workbench.calls.kind.${call.who.kind}`)})`,
              },
              {
                label: t("custoshome.my-calls.by-admin"),
                value: words?.byAdmin ? t("custoshome.my-calls.by-admin.yes") : null,
              },
            ]}
          />
        </div>
        <Fold
          label={t("custoshome.my-calls.details")}
          open={open}
          onToggle={() => {
            setOpen(!open);
          }}
        >
          <Facts
            rows={[
              { label: t("custoshome.my-calls.tool"), value: technical.get(call.seq) ?? call.tool },
              {
                label: t("workbench.calls.ms"),
                value:
                  call.ms === null
                    ? null
                    : call.ms < 1000
                      ? `${number(call.ms)} ms`
                      : `${number(call.ms / 1000)} s`,
              },
              ...input.map(([label, value]) => ({
                label,
                value: typeof value === "string" ? value : JSON.stringify(value),
              })),
            ]}
          />
        </Fold>
      </article>
    </div>
  );
}
