/**
 * The first start: language, your account, public address, summary, and the person is signed in. The parts are those of
 * every app of the family; only the address is CustosHome's own question, because AI assistants reach it there. Nothing
 * is made before "Set up now".
 */
import { useEffect, useState } from "react";
import {
  AccountStep,
  LanguageStep,
  SETUP_SUMMARY,
  SETUP_TEXTS_DE,
  SETUP_TEXTS_EN,
  type AccountAnswers,
  SetupField,
  SetupFlow,
  SetupForm,
  SetupFrame,
  SetupRun,
  SetupSummaryPart,
  useSetup,
} from "@basis-app/ui";
import { SETUP_API } from "../../src/areas.ts";
import { LOGO_SVG } from "../../src/logo.ts";

type Step = "language" | "account" | "address";
type Language = "en" | "de";
interface Answers {
  language: Language;
  account: AccountAnswers;
  address: string;
}

const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "de", name: "Deutsch" },
];

const WORDS = {
  en: {
    ...SETUP_TEXTS_EN,
    address: "Public address",
    addressLead:
      "Your AI assistant reaches CustosHome at this address. It is filled in with the address you opened just now.",
    addressHint:
      "The https address of your reverse proxy, for example https://custoshome.example.org. Claude in the browser and on the phone needs https; at home, an address like http://192.168.1.10:3000 does for looking around.",
    addressWrong: "Please enter an address like https://custoshome.example.org, without a path.",
  },
  de: {
    ...SETUP_TEXTS_DE,
    address: "Öffentliche Adresse",
    addressLead:
      "Unter dieser Adresse erreicht dein KI-Assistent CustosHome. Eingetragen ist die Adresse, die du gerade geöffnet hast.",
    addressHint:
      "Die https-Adresse deines Reverse Proxys, zum Beispiel https://custoshome.example.org. Claude im Browser und auf dem Handy braucht https; zum Umsehen zu Hause reicht eine Adresse wie http://192.168.1.10:3000.",
    addressWrong: "Bitte gib eine Adresse wie https://custoshome.example.org ein, ohne Pfad.",
  },
};

const fits = (address: string) => {
  try {
    const url = new URL(address.trim());
    return /^https?:$/u.test(url.protocol) && url.pathname === "/" && !url.search && !url.hash;
  } catch {
    return false;
  }
};

export function Setup() {
  const [closed, setClosed] = useState(false);
  /** The server refused an answer: only another one helps, not trying again. */
  const [refused, setRefused] = useState(false);
  const [minLength, setMinLength] = useState(10);
  /** False when `CUSTOSHOME_PUBLIC_URL` says it. */
  const [askAddress, setAskAddress] = useState(true);
  const [tried, setTried] = useState(false);

  const [flow] = useState(() => {
    const made: SetupFlow<Answers, Step, "create", { password: string }> = new SetupFlow({
      empty: () => ({
        language: navigator.language.toLowerCase().startsWith("de") ? "de" : "en",
        account: { name: "", email: "" },
        address: window.location.origin,
      }),
      noSecrets: () => ({ password: "" }),
      steps: () => stepsNow.list,
      stages: [
        {
          id: "create",
          steps: ["account", "address"],
          run: async () => {
            setRefused(false);
            const { language, account, address } = made.get().answers;
            const words = WORDS[language];
            const { password } = made.secrets;
            if (!password) throw new Error(words.firstPasswordAgain);
            const answer = await fetch(SETUP_API, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...account, password, locale: language, publicUrl: address }),
            }).catch(() => null);
            if (answer?.ok) return;
            const { error = "other" } = ((await answer?.json().catch(() => null)) ?? {}) as {
              error?: string;
            };
            if (error === "done") {
              setClosed(true);
              throw new Error(words.firstClosed);
            }
            setRefused(answer?.status === 422);
            const known: Readonly<Record<string, string>> = {
              ...words.firstProblem,
              address: words.addressWrong,
            };
            throw new Error(known[error] ?? words.firstProblem.other);
          },
        },
      ],
      interruptedText: () => WORDS[made.get().answers.language].firstInterrupted,
      storage: window.sessionStorage,
      storageKey: "custoshome:setup",
    });
    return made;
  });
  const { answers, view, visited, problems, run } = useSetup(flow);
  const words = WORDS[answers.language];

  useEffect(() => {
    void fetch(SETUP_API)
      .then((r) => r.json() as Promise<{ open: boolean; minLength?: number; askAddress?: boolean }>)
      .then((s) => {
        if (s.minLength) setMinLength(s.minLength);
        if (s.askAddress === false) {
          stepsNow.list = ["language", "account"];
          setAskAddress(false);
        }
        if (s.open === false && !flow.get().run) setClosed(true);
      })
      .catch(() => {});
  }, [flow]);
  useEffect(() => {
    document.documentElement.lang = answers.language;
    document.title = `${words.setUp} · CustosHome`;
  }, [answers.language, words]);

  const order: readonly Step[] = askAddress ? ALL : ["language", "account"];
  const labels = {
    language: words.language,
    account: words.account,
    address: words.address,
    [SETUP_SUMMARY]: words.summary,
  };
  const steps = [...order, SETUP_SUMMARY as typeof SETUP_SUMMARY].map((id) => {
    const before = id === SETUP_SUMMARY ? order : order.slice(0, order.indexOf(id));
    const reachable = !run && before.every((s) => visited.includes(s));
    return {
      id,
      label: labels[id],
      done: id !== SETUP_SUMMARY && visited.includes(id),
      onOpen: reachable ? () => flow.open(id) : undefined,
      locked: words.firstLocked,
    };
  });
  const brand = (
    <>
      <img
        src={`data:image/svg+xml,${encodeURIComponent(LOGO_SVG)}`}
        alt=""
        width={32}
        height={32}
      />
      CustosHome
    </>
  );
  const frame = { brand, steps, current: run ? SETUP_SUMMARY : view, texts: words };
  const leave = (href: string) => {
    flow.clear();
    window.location.assign(href);
  };

  if (closed)
    return (
      <SetupFrame {...frame} title={words.firstClosed} lead={words.firstClosedLead}>
        <SetupForm texts={words} nextLabel={words.firstSignIn} onNext={() => leave("/signin")} />
      </SetupFrame>
    );
  if (run?.finished)
    return (
      <SetupFrame {...frame} title={words.firstDone} lead={words.firstDoneLead}>
        <SetupForm texts={words} nextLabel={words.firstOpen} onNext={() => leave("/workbench")} />
      </SetupFrame>
    );
  if (run) {
    const failed = run.stages.create.state === "failed";
    return (
      <SetupFrame
        {...frame}
        title={failed ? words.failed : words.running}
        lead={failed ? words.failedLead : words.runningLead}
      >
        <SetupRun
          texts={words}
          run={run}
          label={() => words.firstStage}
          onRetry={() => void flow.run()}
          onChange={(stage) => () => flow.changeStage(stage)}
          onlyChange={() => (refused ? words.change : undefined)}
        />
      </SetupFrame>
    );
  }
  if (view === "language")
    return (
      <SetupFrame
        {...frame}
        title={words.language}
        lead={words.firstLead}
        notice={<p className="ba-setup__problems">{words.first}</p>}
      >
        <LanguageStep
          texts={words}
          languages={LANGUAGES}
          value={answers.language}
          onNext={(language) => {
            flow.answer((a) => ({ ...a, language: language === "de" ? "de" : "en" }));
            flow.next("language");
          }}
        />
      </SetupFrame>
    );
  if (view === "account")
    return (
      <SetupFrame {...frame} title={words.account} lead={words.accountLead}>
        <AccountStep
          texts={words}
          value={answers.account}
          password={flow.secrets.password}
          minLength={minLength}
          onType={(account) => flow.answer((a) => ({ ...a, account }))}
          onBack={() => void flow.back("account")}
          onNext={(password) => {
            flow.setSecrets({ password });
            flow.next("account");
          }}
        />
      </SetupFrame>
    );
  if (view === "address") {
    const good = fits(answers.address);
    return (
      <SetupFrame {...frame} title={words.address} lead={words.addressLead}>
        <SetupForm
          texts={words}
          onBack={() => void flow.back("address")}
          onNext={() => {
            setTried(true);
            if (good) flow.next("address");
          }}
        >
          <SetupField
            texts={words}
            label={words.address}
            hint={words.addressHint}
            error={tried && !good ? words.addressWrong : undefined}
            fits={good}
          >
            <input
              name="address"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              value={answers.address}
              onChange={(e) => {
                const address = e.target.value;
                flow.answer((a) => ({ ...a, address }));
              }}
            />
          </SetupField>
        </SetupForm>
      </SetupFrame>
    );
  }
  const open = flow.notVisited();
  const part = (step: Step) => ({
    texts: words,
    title: labels[step],
    problems: problems[step],
    onChange: () => flow.change(step),
  });
  return (
    <SetupFrame {...frame} title={words.summary} lead={words.summaryLead}>
      <SetupForm
        texts={words}
        onBack={() => void flow.back(SETUP_SUMMARY)}
        nextLabel={words.setUp}
        disabled={open.length > 0}
        onNext={() => void flow.run()}
      >
        {open.length > 0 && <p>{words.notLooked(open.map((s) => labels[s]).join(", "))}</p>}
        <SetupSummaryPart {...part("language")}>
          <p>{LANGUAGES.find((l) => l.code === answers.language)?.name}</p>
        </SetupSummaryPart>
        <SetupSummaryPart {...part("account")}>
          <p>{[answers.account.name, answers.account.email].filter(Boolean).join(" · ")}</p>
        </SetupSummaryPart>
        {askAddress && (
          <SetupSummaryPart {...part("address")}>
            <p>{answers.address}</p>
          </SetupSummaryPart>
        )}
      </SetupForm>
    </SetupFrame>
  );
}

const ALL: readonly Step[] = ["language", "account", "address"];
/** The steps of this start; the server says whether the address is asked for. */
const stepsNow = { list: ALL };
