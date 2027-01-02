/** Who asks for what: the purpose of a plan as a quote, as nobody checked it; what a call does as a plain headline. */
import { Quote } from "@basis-app/ui";
import { WORDS, type Lang, type Named, headline } from "./approvals.ts";

export function Who({
  app,
  chat,
  lang,
}: {
  readonly app: string;
  readonly chat: string | undefined;
  readonly lang: Lang;
}) {
  const w = WORDS[lang];
  return (
    <>
      <strong>{app}</strong>
      {chat ? (
        <>
          {" "}
          <bdi>{w.inChat(chat)}</bdi>
        </>
      ) : (
        <>
          , <span className="ch-ap__unsaid">{w.noChat}</span>
        </>
      )}
    </>
  );
}

export function Asked({
  request,
  chat,
  app,
  lang,
  id,
}: {
  readonly request: Named;
  readonly chat: string | undefined;
  readonly app: string;
  readonly lang: Lang;
  /** Names the card. */
  readonly id?: string;
}) {
  const who = <Who app={app} chat={chat} lang={lang} />;
  const what = <bdi>{headline(request, lang)}</bdi>;
  if (request.purpose !== undefined)
    return (
      <Quote from={who}>
        <span id={id}>{what}</span>
      </Quote>
    );
  return (
    <div>
      <p className="ch-ap__who">{who}</p>
      <h3 id={id}>{what}</h3>
    </div>
  );
}
