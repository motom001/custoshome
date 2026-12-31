/** "My account" → Notifications (#194): of this device, and the person's other devices. */
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Button, Notice, Tag } from "@basis-app/ui";
import { type PushAnswer, type Texts, browserPush, deviceName } from "@basis-app/workbench";
import { WORDS, type Answer, type Said } from "./approvals.ts";
import { API, langOf, useSend } from "./useApprovals.ts";

const PUSH_API = "/api/push";
const ignore = () => undefined;

/** The id the server gives a device: the SHA-256 of its address at the push service. */
async function deviceIdOf(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function Row({
  name,
  about,
  children,
}: {
  readonly name: ReactNode;
  readonly about?: string;
  readonly children?: ReactNode;
}) {
  return (
    <li>
      <span className="ch-ap__row-text">
        <span>{name}</span>
        {about && <span className="ch-ap__quiet">{about}</span>}
      </span>
      {children}
    </li>
  );
}

/** Notifications of this device, and the person's other devices. */
export function Notifications({ texts }: { readonly texts: Texts }) {
  const t = texts.t;
  const lang = langOf(texts);
  const send = useSend(texts);
  const [localOnly, setLocalOnly] = useState(false);
  const w = WORDS[lang];
  const push = useMemo(() => browserPush(), []);
  const [answer, setAnswer] = useState<PushAnswer | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const support = push.support();

  const load = useCallback(async () => {
    const response = await send(PUSH_API);
    if (!response.ok) throw new Error(String(response.status));
    const endpoint = push.support() === "yes" ? await push.endpoint() : null;
    setHere(endpoint ? await deviceIdOf(endpoint) : null);
    setAnswer((await response.json()) as PushAnswer);
  }, [push, send]);
  useEffect(() => {
    load().catch(() => undefined);
    void send(API).then(async (response) => {
      if (response.ok) setLocalOnly(((await response.json()) as Answer).localOnly);
    }, ignore);
  }, [load, send]);

  const act = async (key: string, work: () => Promise<Said | null>) => {
    setBusy(key);
    setSaid(null);
    try {
      setSaid(await work());
      await load();
    } catch {
      setSaid({ tone: "bad", text: t("workbench.approvals.failed") });
    } finally {
      setBusy(null);
    }
  };
  const ok = (response: Response) => {
    if (!response.ok) throw new Error(String(response.status));
    return response;
  };
  const remove = async (device: string) => {
    ok(await send(`${PUSH_API}/${encodeURIComponent(device)}`, "DELETE"));
    return null;
  };
  const turnOn = async (): Promise<Said | null> => {
    const subscription = await push.subscribe(answer!.publicKey);
    if (!subscription) return { tone: "info", text: t("workbench.approvals.push.denied") };
    ok(await send(PUSH_API, "POST", subscription));
    return null;
  };
  const turnOff = async () => {
    await push.unsubscribe();
    return remove(here!);
  };
  const test = async (): Promise<Said> => {
    const result = (await ok(await send(`${PUSH_API}/test`, "POST", {})).json()) as {
      failed: number;
    };
    return result.failed
      ? { tone: "bad", text: t("workbench.approvals.push.test-failed") }
      : { tone: "good", text: t("workbench.approvals.push.tested") };
  };
  if (!answer) return null;
  const on = here !== null && answer.devices.some((d) => d.id === here);
  const button = (
    key: string,
    label: string,
    work: () => Promise<Said | null>,
    primary = false,
  ) => (
    <Button
      small
      {...(primary ? { kind: "primary" as const } : {})}
      busy={busy === key}
      disabled={busy !== null}
      onClick={() => void act(key, work)}
    >
      {label}
    </Button>
  );
  const nameOf = (userAgent: string) => {
    const { browser, system } = deviceName(userAgent);
    return [browser, system].filter(Boolean).join(", ") || t("workbench.approvals.push.unknown");
  };
  const date = new Intl.DateTimeFormat(texts.language, { dateStyle: "medium" });

  return (
    <div className="ch-ap ch-push">
      <p className="ch-ap__quiet">{t("workbench.approvals.push.lead")}</p>
      {localOnly && <Notice tone="warn">{t("workbench.approvals.push.local-only")}</Notice>}
      {support !== "yes" ? (
        <Notice tone="info">{t(`workbench.approvals.push.${support}`)}</Notice>
      ) : (
        push.permission() === "denied" && (
          <Notice tone="warn">{t("workbench.approvals.push.denied")}</Notice>
        )
      )}
      {said && <Notice tone={said.tone}>{said.text}</Notice>}
      <ul className="ch-ap__rows">
        {support === "yes" && push.permission() !== "denied" && (
          <Row
            name={
              <>
                {w.thisDevice}{" "}
                <Tag {...(on ? { tone: "good" as const } : {})}>{on ? w.on : w.off}</Tag>
              </>
            }
          >
            {on ? button("off", w.turnOff, turnOff) : button("on", w.turnOn, turnOn, true)}
          </Row>
        )}
        {answer.devices
          .filter((d) => d.id !== here)
          .map((d) => (
            <Row key={d.id} name={nameOf(d.userAgent)} about={w.since(date.format(d.createdAt))}>
              {button(d.id, t("workbench.approvals.push.remove"), () => remove(d.id))}
            </Row>
          ))}
      </ul>
      {answer.devices.length > 0 && (
        <p>{button("test", t("workbench.approvals.push.test"), test)}</p>
      )}
    </div>
  );
}
