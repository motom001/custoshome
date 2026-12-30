/** The list "Current": what waits, by chat (#173). */
import { Tag } from "@basis-app/ui";
import { Chips } from "./RequestCard.tsx";
import {
  HINT_TONE,
  WORDS,
  type Hint,
  type Lang,
  type Request,
  chatOf,
  grouped,
  headline,
  rightsOf,
  systemsOf,
} from "./approvals.ts";

/** The mark that says most stands beside the name of the chat. */
const ORDER = ["denied", "same-denied", "first", "known"] as const;
const markOf = (requests: readonly Request[]) =>
  ORDER.find((why) => requests.some((r) => r.hint?.why === (why satisfies Hint["why"])));

export function RequestList({
  waiting,
  chosen,
  lang,
  left,
  onChoose,
}: {
  readonly waiting: readonly Request[];
  readonly chosen: string | undefined;
  readonly lang: Lang;
  readonly left: (until: number) => string;
  readonly onChoose: (id: string) => void;
}) {
  const w = WORDS[lang];
  return (
    <ul className="ch-ap__groups">
      {grouped(waiting, chatOf).map(([chat, requests]) => {
        const mark = markOf(requests);
        return (
          <li key={chat}>
            <p className="ch-ap__group">
              <strong>{chat ? <bdi>{chat}</bdi> : w.noChatGroup}</strong>
              {mark && (
                <Tag small tone={HINT_TONE[mark]}>
                  {w.hintTag[mark]}
                </Tag>
              )}
            </p>
            {requests.map((r) => (
              <button
                key={r.id}
                type="button"
                className="ch-ap__item"
                aria-current={r.id === chosen}
                onClick={() => {
                  onChoose(r.id);
                }}
              >
                <span className="ch-ap__item-head">
                  <strong>
                    <bdi>{headline(r, lang)}</bdi>
                  </strong>
                  <span className="ch-ap__quiet">{left(r.until)}</span>
                </span>
                <span className="ch-ap__item-more">
                  <span className="ch-ap__quiet">{systemsOf(r, lang)}</span>
                  <Chips rights={rightsOf(r)} lang={lang} />
                </span>
              </button>
            ))}
          </li>
        );
      })}
    </ul>
  );
}
