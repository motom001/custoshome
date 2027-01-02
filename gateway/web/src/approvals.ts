/** What the page "Approvals" and its cards share: what the server sends, the words, and choices in words. */
import {
  type ActiveRelease,
  type ApprovalsAnswer,
  type WaitingApproval,
  deviceName,
} from "@basis-app/workbench";

export interface Request extends WaitingApproval {
  /** An admin may end the questions for good; `times`: how often they allowed the same lately. */
  readonly lasting?: { readonly times: number };
  readonly overview?: string;
  readonly sameKind?: { readonly id: string; readonly choices: readonly string[] };
  /** This request waits for a file the person adds (#162); `given`: the one they added. */
  readonly file?: {
    readonly maxBytes: number;
    readonly endings: readonly string[];
    readonly given?: { readonly name: string; readonly bytes: number };
  };
  /** The lines it changes in a text file (#192); null: the server no longer knows them. */
  readonly changes?: readonly LineChange[] | null;
  /** Asked every time: no release covers it. */
  readonly always?: true;
  /** Which rights on what (#172). */
  readonly table?: readonly RightsTable[];
  /** It departs from its assistant's plan. */
  readonly departs?: true;
  /** The systems the plan may read. */
  readonly reading?: readonly Title[];
  /** A plan that takes the place of the running one. */
  readonly replaces?: boolean;
  /** Of a plan, as the assistant puts it. */
  readonly purpose?: string;
  readonly steps?: readonly Step[];
  /** Of a plan that allows its steps with exactly these inputs only: of a program with an API key. */
  readonly exact?: true;
  /** What happened in the same chat within a day (#173). */
  readonly hint?: Hint;
  /** What the assistant says about itself; nobody checked it. */
  readonly origin?: { readonly chat?: string; readonly why?: string; readonly program?: string };
}
export type LineChange =
  | {
      readonly kind: "same" | "removed" | "added";
      readonly line: number;
      readonly text: string;
    }
  | { readonly kind: "gap" };
type Outcome = "allowed" | "denied" | "expired";
/** What became of a request: allowed, but it did not work, is a result of its own (#194). */
export const RESULTS = ["allowed", "denied", "failed", "expired"] as const;
export type Result = (typeof RESULTS)[number];
export const RESULT_TONE = {
  allowed: "good",
  denied: "bad",
  failed: "bad",
  expired: "muted",
} as const;
export interface Hint {
  readonly why: "denied" | "same-denied" | "no-chat" | "first" | "known" | "some";
  readonly allowed: number;
  readonly denied: number;
  /** Newest first. */
  readonly latest: readonly (Named & {
    readonly id: string;
    readonly outcome: Outcome;
    readonly at?: number;
  })[];
}
/** What a headline is made from. */
export type Named = Pick<Request, "tool" | "title" | "preview" | "purpose">;
/** A request that was answered or has run out (#173). */
export interface Past extends Named {
  readonly id: string;
  readonly app: string | null;
  readonly scopeTitle: Title;
  readonly chat?: string;
  readonly table?: readonly RightsTable[];
  readonly departs?: true;
  readonly deletes: boolean;
  readonly until: number;
  readonly outcome: Outcome;
  readonly at?: number;
  /** Who answered, when it was somebody else who answers for the same API key. */
  readonly by?: string;
  /** The user agent it was answered with. */
  readonly device?: string;
  readonly how?: {
    readonly minutes?: number;
    readonly release?: string;
    /** The release covers one kind of change only. */
    readonly kind?: true;
    readonly along?: true;
    readonly always?: true;
    readonly locked?: true;
  };
  readonly plan?: string;
  readonly runs?: Runs;
  /** How the one call went that the yes was about (#194). */
  readonly own?: Run;
  /** The plan or the release still goes on. */
  readonly open?: true;
}
export type Right = "C" | "R" | "U" | "D" | "X";
export interface RightsRow {
  readonly title: Title;
  readonly choices: readonly string[];
  readonly rights: readonly Right[];
  /** The plan that runs allows it already. */
  readonly allowed?: true;
}
export interface RightsTable {
  readonly system: Title;
  readonly rows: readonly RightsRow[];
}
interface Step {
  readonly title: Title;
  readonly system: Title;
  readonly rights: readonly Right[];
  readonly text: string;
  /** When it is taken, as the caller puts it. */
  readonly when?: string;
}
/** A change that ran through a release (#164), or any call of a plan (#173). */
export interface Run {
  readonly id: string;
  readonly at: number;
  readonly title: Title;
  readonly choices: readonly string[];
  readonly input: string;
  readonly answer: string;
  readonly failed: boolean;
  readonly rights?: readonly Right[];
  /** Allowed by the plan, but not one of its steps. */
  readonly extra?: true;
  /** What it was about, by name. */
  readonly target?: string;
  /** The input that named it. */
  readonly targetBy?: string;
  /** There was nothing to change. */
  readonly unchanged?: true;
}
export interface Runs {
  readonly count: number;
  readonly failed: number;
  /** The newest ones, newest first. */
  readonly latest: readonly Run[];
}
export interface Release extends ActiveRelease {
  readonly scope: string;
  readonly sameKind?: { readonly title: Title; readonly choices: readonly string[] };
  /** Of a plan: the chat, as the assistant names it. */
  readonly chat?: string;
  readonly runs?: Runs;
}
export interface Answer extends Omit<ApprovalsAnswer, "waiting" | "releases"> {
  readonly waiting: readonly Request[];
  readonly releases: readonly Release[];
  /** How long everything of one kind may be allowed; 0: not now, a plan waits or runs. */
  readonly sameMinutes: number;
  /** Assistants this person stopped (#174). */
  readonly locks?: readonly AccessLock[];
  /** Maintenance mode, and whether this person may switch it. */
  readonly maintenance?: { readonly on: boolean; readonly may: boolean };
}
export interface AccessLock {
  readonly id: string;
  readonly app: string | null;
  readonly since: number;
}
export type Title = { readonly en: string; readonly de: string };
export type Lang = "en" | "de";
export type Said = { readonly tone: "good" | "bad" | "info"; readonly text: string };
export type Send = (url: string, method?: string, body?: unknown) => Promise<Response>;
export type Reply = "allow" | "deny" | "kind" | "always" | number;
/** Who allowed the same this often is offered to end the questions without looking for it. */
export const OFTEN = 3;

/** A longer text shows its start; the rest unfolds. */
export const LONG_LINES = 8;
export const LONG_TEXT = 500;
export const ORIGIN = ["chat", "why", "program"] as const;
/** A plan says why in its text already, as its purpose. */
export const PLAN = "custoshome.plan.propose";

export const WORDS = {
  en: {
    lead: "Nothing happens until you allow it.",
    none: "Nothing is waiting for you.",
    leadNone: "As soon as an AI assistant wants to change something, its request stands here.",
    waits: (n: number) => (n === 1 ? "1 request waits for you" : `${n} requests wait for you`),
    filter: {
      all: "All",
      open: "Open",
      runs: "Running",
      allowed: "Allowed",
      denied: "Denied",
      failed: "Failed",
      expired: "Ran out",
    },
    search: "Search requests",
    setUpPush: "Set up notifications",
    gone: "This request is no longer kept. Answered requests stay for three days.",
    at: (i: number, n: number) => (n === 1 ? "The only request" : `Request ${i} of ${n}`),
    before: "Previous request",
    next: "Next request",
    from: (chat: string) => `chat “${chat}”`,
    noChat: "names no chat",
    claimed: (app: string) => `In the words of ${app}, not checked`,
    action: "What",
    rights: { C: "create", R: "read", U: "change", D: "delete", X: "run" },
    onTop: "new",
    already: "allowed already",
    deletesAny: "Deleting holds for every entry of its kind.",
    departs: "Not in the plan you allowed",
    departsWhy: (app: string) =>
      `A text ${app} read may have led it astray. If you deny it, the plan ends.`,
    departsExact: "If you deny it, the plan ends.",
    replaces: (app: string) => `${app} changes its running plan`,
    replacesWhy: "If you deny it, the old plan ends too.",
    alsoReads: (systems: string) => `Reading in ${systems} is part of it.`,
    once: "Holds for this one time only.",
    details: "Details",
    stepCount: (n: number) => (n === 1 ? "1 planned step" : `${n} planned steps`),
    stepsLead: "Expected, in any order:",
    when: (text: string) => `When, as stated: ${text}`,
    exactRows:
      "Your yes allows exactly these steps with exactly these inputs, also more than once. Anything else asks you again.",
    covers: "What your yes allows",
    coversRows:
      "Everything marked in the table: as often as needed, in any order and for any entry",
    coversAsked: "Reading you want to be asked about only where the plan names it",
    coversNot: "Any other action asks you again",
    ends: "It holds until the plan is finished, at most 2 hours.",
    notEvery: "Stop asking every time …",
    allowDelete: "Allow deleting",
    done: (what: string) => `Allowed: ${what}`,
    origin: (app: string) => `What ${app} says about itself, not checked`,
    chat: "Chat",
    why: "Why",
    program: "Program",
    unsaid: "not given",
    more: "Show everything",
    less: "Show less",
    same: (minutes: number) => `Allow all of this kind for ${minutes} min`,
    sameHelp: (app: string, what: string, deletes: boolean) =>
      `Only for ${app}, in all its chats, and only ${what}.${deletes ? " Deletes without asking until then." : ""}`,
    sameOthers: (n: number) =>
      n === 1
        ? "The other one that waits is allowed too."
        : `The ${n} others that wait are allowed too.`,
    sameSaid: (minutes: number) =>
      `Allowed. For ${minutes} minutes you are not asked about this kind of change.`,
    always: "Always allow without asking",
    alwaysHelp: (app: string, what: string) =>
      `Changes the rights of ${app}: ${what} then runs without asking, for every entry and until you take it back under “Rights”.`,
    alwaysOften: (n: number) => `You have allowed this ${n} times lately.`,
    alwaysSaid: (app: string) => `Allowed. ${app} no longer asks you about this.`,
    forGood: "for good",
    wider: (system: string) => `Allow more in ${system}`,
    widerButton: (minutes: number) => `Any change for ${minutes} min`,
    widerHelp: (system: string) =>
      `Covers every change in ${system}, from all chats. Deleting is still asked every time.`,
    until: (time: string) => `until ${time}`,
    anyChange: "Any change except deleting",
    plan: (text: string) => `Plan: ${text}`,
    doneNone: "Nothing yet. Answered requests stay here for three days.",
    doneFailed: "The answered requests cannot be loaded right now.",
    doneKept: "Requests stay here for three days.",
    doneNoMatch: "No request matches.",
    allChats: "All chats",
    outcomes: "Outcome",
    outcome: { allowed: "Allowed", denied: "Denied", expired: "Ran out" },
    nobody: "Nobody answered",
    by: (name: string) => `by ${name}`,
    forMinutes: (n: number) => `for ${n} min`,
    along: "along with another request",
    withLock: "by locking the access",
    enough: "Is that enough, or stop more?",
    deniedMeans: "This action will not run.",
    onlyThis: "Done, only this request",
    onlyThisNext: (n: number) =>
      n === 1 ? "Only this one, on to the next" : `Only this one, on to the next ${n}`,
    mayAskAgain: (app: string) =>
      `Otherwise ${app} may go on asking, also for the same thing again.`,
    lock: (app: string) => `Lock the access of ${app}`,
    lockAll: "Stops all your chats, not only this one.",
    lockKey: "Stops every call with this key.",
    lockHelp:
      "Its plans, releases and waiting requests end too. You can unlock it later without connecting it again.",
    locked: (app: string) => `${app} is locked. What has run already stays as it is.`,
    isLocked: (app: string) => `${app} is locked`,
    isLockedHelp: (since: string) => `Since ${since}. No call gets through.`,
    unlock: "Unlock",
    unlocked: "Unlocked. Calls get through again.",
    stopAll: "Switch on maintenance mode",
    stopAllHelp: "Every AI assistant and API key stands still, everyone else is signed out.",
    stopAsk: "Stop everything?",
    stopWhat: [
      "No AI assistant and no API key gets through any more.",
      "Everyone else is signed out.",
      "You stay signed in on this device.",
      "A call that is already running still finishes.",
    ],
    stopLasts:
      "It stays on until you end it, also after a restart. The systems of your home go on as usual.",
    stopNow: "Stop everything",
    back: "Back",
    allStopped: "Maintenance mode is on",
    allStoppedHelp: "No AI assistant and no API key gets through. Only admins can sign in.",
    endStop: "End maintenance",
    stopEnded: "Maintenance has ended. AI assistants and API keys get through again.",
    today: "Today",
    yesterday: "Yesterday",
    planOver: "Plan over",
    releaseOver: "Release over",
    carriedOut: "Carried out",
    nothingToChange: "Nothing to change",
    unchanged: "nothing to change",
    soFar: (n: number, failed: number) =>
      `Plan, ${n === 1 ? "1 call" : `${n} calls`} so far${failed ? `, ${failed} failed` : ""}`,
    wentWell: (n: number, failed: number) =>
      n === 0
        ? "no calls"
        : `${n === 1 ? "1 call" : `${n} calls`}, ${failed ? `${failed} failed` : "all went well"}`,
    ranUnasked: "Carried out without asking",
    doesNow: (app: string) => `What ${app} is doing`,
    allowedNow: "What is allowed",
    allowedThen: "What was allowed",
    askedFor: "What was asked for",
    andMore: (n: number) => `and ${n} more`,
    inChat: (chat: string) => `in chat “${chat}”`,
    newest: "To the newest",
    times: (n: number) => `${n} times`,
    did: (app: string) => `What ${app} did`,
    didNothing: (app: string) => `${app} has done nothing with it.`,
    extra: "not one of the steps, but allowed",
    noChatGroup: "No chat named",
    hint: {
      denied: "Denied in this chat before",
      "same-denied": "You denied this action before",
      "no-chat": "No chat named",
      first: "First request in 24 hours",
      known: "Known chat",
      some: "This chat so far",
    },
    hintTag: {
      denied: "Denied before",
      "same-denied": "Denied before",
      first: "First request",
      known: "Known",
    },
    hintCount: (allowed: number, denied: number) =>
      `In the last 24 hours: ${allowed} allowed, ${denied} denied.`,
    hintNoChat: (app: string) => `${app} did not say which chat this comes from.`,
    hintElsewhere: "You denied the same action within the last 24 hours, in another chat.",
    hintUnchecked: (app: string) =>
      `Matched by the chat name ${app} gives. It is not checked: another chat could give the same one.`,
    ranNewest: (n: number) => `The newest ${n} are listed here.`,
    failed: "Failed",
    thisDevice: "This device",
    on: "On",
    off: "Off",
    turnOn: "Switch on",
    turnOff: "Switch off",
    since: (date: string) => `since ${date}`,
    lines: "What changes in the file",
    lineRemoved: "Old",
    lineAdded: "New",
    lineGap: "Lines in between stay as they are",
    linesLost: "The changed lines can no longer be shown. Please deny this request.",
    fileMissing: (app: string) =>
      `${app} could not send the file itself. Drop it here or choose it; then you can allow this.`,
    fileChoose: "Choose a file",
    fileOther: "Choose another file",
    fileSending: "Uploading …",
    fileKinds: (kinds: string, size: string) => `${kinds ? `${kinds}, at` : "At"} most ${size}`,
    fileTooLarge: (size: string) => `This file is too large. At most ${size} is possible.`,
    fileWrongKind: (kinds: string) => `This file does not fit. Only ${kinds} is possible.`,
    fileFull: "Too many files are waiting already. Answer the other requests first.",
    fileFailed: "The file did not arrive. Please try again.",
  },
  de: {
    lead: "Es passiert nichts, bis du es zulässt.",
    none: "Gerade wartet nichts auf dich.",
    leadNone: "Sobald ein KI-Assistent etwas ändern will, steht seine Anfrage hier.",
    waits: (n: number) => (n === 1 ? "1 Anfrage wartet auf dich" : `${n} Anfragen warten auf dich`),
    filter: {
      all: "Alle",
      open: "Offen",
      runs: "Läuft",
      allowed: "Zugelassen",
      denied: "Abgelehnt",
      failed: "Fehlgeschlagen",
      expired: "Abgelaufen",
    },
    search: "Rückfragen durchsuchen",
    setUpPush: "Mitteilungen einrichten",
    gone: "Diese Anfrage gibt es hier nicht mehr. Beantwortete Anfragen bleiben drei Tage stehen.",
    at: (i: number, n: number) => (n === 1 ? "Einzige Anfrage" : `Anfrage ${i} von ${n}`),
    before: "Vorige Anfrage",
    next: "Nächste Anfrage",
    from: (chat: string) => `Chat „${chat}“`,
    noChat: "kein Chat angegeben",
    claimed: (app: string) => `Eigene Angaben von ${app}, nicht geprüft`,
    action: "Was",
    rights: { C: "Anlegen", R: "Lesen", U: "Ändern", D: "Löschen", X: "Ausführen" },
    onTop: "neu",
    already: "schon erlaubt",
    deletesAny: "Löschen gilt für jeden Eintrag dieser Art.",
    departs: "Nicht im zugelassenen Plan",
    departsWhy: (app: string) =>
      `Vielleicht hat ein gelesener Text ${app} umgelenkt. Lehnst du ab, endet der Plan.`,
    departsExact: "Lehnst du ab, endet der Plan.",
    replaces: (app: string) => `${app} ändert den laufenden Plan`,
    replacesWhy: "Lehnst du ab, endet auch der alte Plan.",
    alsoReads: (systems: string) => `Lesen in ${systems} gehört dazu.`,
    once: "Gilt nur für dieses eine Mal.",
    details: "Details",
    stepCount: (n: number) => (n === 1 ? "1 Schritt geplant" : `${n} Schritte geplant`),
    stepsLead: "Voraussichtlich, die Reihenfolge ist frei:",
    when: (text: string) => `Wann, laut Angabe: ${text}`,
    exactRows:
      "Dein Ja erlaubt genau diese Schritte mit genau diesen Eingaben, auch mehrmals. Alles andere fragt neu.",
    covers: "Was dein Ja erlaubt",
    coversRows:
      "Alles, was in der Tabelle markiert ist: beliebig oft, in jeder Reihenfolge und für jeden Eintrag",
    coversAsked: "Lesen, das auf Rückfrage steht, nur wo der Plan es nennt",
    coversNot: "Jede andere Aktion fragt neu",
    ends: "Gilt, bis der Plan fertig ist, höchstens 2 Stunden.",
    notEvery: "Nicht jedes Mal fragen …",
    allowDelete: "Löschen zulassen",
    done: (what: string) => `Zugelassen: ${what}`,
    origin: (app: string) => `Eigene Angaben von ${app}, nicht geprüft`,
    chat: "Chat",
    why: "Warum",
    program: "Programm",
    unsaid: "nicht angegeben",
    more: "Alles zeigen",
    less: "Weniger zeigen",
    same: (minutes: number) => `${minutes} Min. alles dieser Art zulassen`,
    sameHelp: (app: string, what: string, deletes: boolean) =>
      `Nur für ${app}, in allen Chats, und nur ${what}.${deletes ? " So lange wird ohne Rückfrage gelöscht." : ""}`,
    sameOthers: (n: number) =>
      n === 1
        ? "Die andere wartende Anfrage dieser Art wird mit zugelassen."
        : `Die ${n} anderen wartenden Anfragen dieser Art werden mit zugelassen.`,
    sameSaid: (minutes: number) =>
      `Zugelassen. ${minutes} Minuten lang wirst du bei Änderungen dieser Art nicht mehr gefragt.`,
    always: "Immer ohne Rückfrage erlauben",
    alwaysHelp: (app: string, what: string) =>
      `Ändert die Berechtigung von ${app}: ${what} läuft dann ohne Rückfrage, für jeden Eintrag und bis du es unter „Berechtigungen“ zurücknimmst.`,
    alwaysOften: (n: number) => `Das hast du in letzter Zeit schon ${n}-mal zugelassen.`,
    alwaysSaid: (app: string) => `Zugelassen. ${app} fragt dich dafür nicht mehr.`,
    forGood: "für immer",
    wider: (system: string) => `Mehr erlauben: ${system}`,
    widerButton: (minutes: number) => `${minutes} Min. jede Änderung`,
    widerHelp: (system: string) =>
      `Gilt für jede Änderung in diesem System (${system}), aus allen Chats. Vor dem Löschen wirst du trotzdem jedes Mal gefragt.`,
    until: (time: string) => `bis ${time}`,
    anyChange: "Jede Änderung außer Löschen",
    plan: (text: string) => `Plan: ${text}`,
    doneNone: "Noch nichts. Beantwortete Anfragen bleiben hier drei Tage stehen.",
    doneFailed: "Die erledigten Anfragen lassen sich gerade nicht laden.",
    doneKept: "Anfragen bleiben hier drei Tage stehen.",
    doneNoMatch: "Keine Anfrage passt dazu.",
    allChats: "Alle Chats",
    outcomes: "Ergebnis",
    outcome: { allowed: "Zugelassen", denied: "Abgelehnt", expired: "Abgelaufen" },
    nobody: "Niemand hat geantwortet",
    by: (name: string) => `von ${name}`,
    forMinutes: (n: number) => `für ${n} Min.`,
    along: "mit einer anderen Anfrage",
    withLock: "mit der Sperre",
    enough: "Reicht das, oder mehr stoppen?",
    deniedMeans: "Diese Aktion wird nicht ausgeführt.",
    onlyThis: "Fertig, nur diese Anfrage",
    onlyThisNext: (n: number) =>
      n === 1 ? "Nur diese, weiter zur nächsten" : `Nur diese, weiter zu den nächsten ${n}`,
    mayAskAgain: (app: string) =>
      `Sonst darf ${app} weiter fragen, auch noch einmal nach derselben Sache.`,
    lock: (app: string) => `Zugang von ${app} sperren`,
    lockAll: "Trifft alle deine Chats, nicht nur diesen.",
    lockKey: "Stoppt jeden Aufruf mit diesem Schlüssel.",
    lockHelp:
      "Auch Pläne, Freigaben und wartende Anfragen enden. Später wieder freigeben geht, ohne neu zu verbinden.",
    locked: (app: string) => `${app} ist gesperrt. Was schon ausgeführt wurde, bleibt bestehen.`,
    isLocked: (app: string) => `${app} ist gesperrt`,
    isLockedHelp: (since: string) => `Seit ${since}. Kein Aufruf kommt durch.`,
    unlock: "Wieder freigeben",
    unlocked: "Wieder freigegeben. Aufrufe kommen wieder durch.",
    stopAll: "Wartungsmodus einschalten",
    stopAllHelp:
      "Alle KI-Assistenten und API-Schlüssel stehen still, alle anderen werden abgemeldet.",
    stopAsk: "Alles anhalten?",
    stopWhat: [
      "Kein KI-Assistent und kein API-Schlüssel kommt mehr durch.",
      "Alle anderen Personen werden abgemeldet.",
      "Du bleibst auf diesem Gerät angemeldet.",
      "Ein Aufruf, der schon läuft, wird noch fertig.",
    ],
    stopLasts:
      "Er bleibt an, bis du ihn beendest, auch nach einem Neustart. Die Systeme in deinem Zuhause laufen normal weiter.",
    stopNow: "Alles anhalten",
    back: "Zurück",
    allStopped: "Der Wartungsmodus ist an",
    allStoppedHelp:
      "Kein KI-Assistent und kein API-Schlüssel kommt durch. Nur Admins können sich anmelden.",
    endStop: "Wartung beenden",
    stopEnded: "Die Wartung ist beendet. KI-Assistenten und API-Schlüssel kommen wieder durch.",
    today: "Heute",
    yesterday: "Gestern",
    planOver: "Plan beendet",
    releaseOver: "Freigabe beendet",
    carriedOut: "Ausgeführt",
    nothingToChange: "Nichts zu ändern",
    unchanged: "nichts zu ändern",
    soFar: (n: number, failed: number) =>
      `Plan, bisher ${n === 1 ? "1 Aufruf" : `${n} Aufrufe`}${failed ? `, ${failed} fehlgeschlagen` : ""}`,
    wentWell: (n: number, failed: number) =>
      n === 0
        ? "keine Aufrufe"
        : `${n === 1 ? "1 Aufruf" : `${n} Aufrufe`}, ${failed ? `${failed} fehlgeschlagen` : "alle gelungen"}`,
    ranUnasked: "Ohne Rückfrage ausgeführt",
    doesNow: (app: string) => `Was ${app} gerade tut`,
    allowedNow: "Was erlaubt ist",
    allowedThen: "Was erlaubt war",
    askedFor: "Was angefragt war",
    andMore: (n: number) => `und ${n} weitere`,
    inChat: (chat: string) => `im Chat „${chat}“`,
    newest: "Zum Neuesten",
    times: (n: number) => `${n}-mal`,
    did: (app: string) => `Was ${app} getan hat`,
    didNothing: (app: string) => `${app} hat damit nichts getan.`,
    extra: "stand nicht in den Schritten, aber erlaubt",
    noChatGroup: "Kein Chat genannt",
    hint: {
      denied: "In diesem Chat schon abgelehnt",
      "same-denied": "Diese Aktion hast du schon abgelehnt",
      "no-chat": "Kein Chat genannt",
      first: "Erste Anfrage in 24 Stunden",
      known: "Bekannter Chat",
      some: "Bisher in diesem Chat",
    },
    hintTag: {
      denied: "Schon abgelehnt",
      "same-denied": "Schon abgelehnt",
      first: "Erste Anfrage",
      known: "Bekannt",
    },
    hintCount: (allowed: number, denied: number) =>
      `In den letzten 24 Stunden: ${allowed} zugelassen, ${denied} abgelehnt.`,
    hintNoChat: (app: string) => `${app} hat nicht gesagt, aus welchem Chat das kommt.`,
    hintElsewhere:
      "Dieselbe Aktion hast du in den letzten 24 Stunden in einem anderen Chat abgelehnt.",
    hintUnchecked: (app: string) =>
      `Zugeordnet nach dem Chatnamen, den ${app} angibt. Geprüft ist er nicht: Ein anderer Chat könnte denselben nennen.`,
    ranNewest: (n: number) => `Hier stehen die neuesten ${n}.`,
    failed: "Fehlgeschlagen",
    thisDevice: "Dieses Gerät",
    on: "An",
    off: "Aus",
    turnOn: "Einschalten",
    turnOff: "Ausschalten",
    since: (date: string) => `seit ${date}`,
    lines: "Was sich in der Datei ändert",
    lineRemoved: "Alt",
    lineAdded: "Neu",
    lineGap: "Zeilen dazwischen bleiben, wie sie sind",
    linesLost: "Die geänderten Zeilen lassen sich nicht mehr zeigen. Bitte lehne die Anfrage ab.",
    fileMissing: (app: string) =>
      `${app} konnte die Datei nicht selbst schicken. Zieh sie hier hinein oder wähl sie aus, dann kannst du zulassen.`,
    fileChoose: "Datei auswählen",
    fileOther: "Andere Datei auswählen",
    fileSending: "Wird hochgeladen …",
    fileKinds: (kinds: string, size: string) =>
      `${kinds ? `${kinds}, höchstens` : "Höchstens"} ${size}`,
    fileTooLarge: (size: string) => `Diese Datei ist zu groß. Möglich sind höchstens ${size}.`,
    fileWrongKind: (kinds: string) => `Diese Datei passt nicht. Möglich ist nur ${kinds}.`,
    fileFull: "Es warten schon zu viele Dateien. Beantworte zuerst die anderen Anfragen.",
    fileFailed: "Die Datei ist nicht angekommen. Bitte versuch es noch einmal.",
  },
};

/** Choices packages use for their actions, in words; any other shows as the package names it. */
const CHOICES: Readonly<Record<string, Title>> = {
  add: { en: "Add", de: "Hinzufügen" },
  create: { en: "Create", de: "Anlegen" },
  update: { en: "Change", de: "Ändern" },
  edit: { en: "Change", de: "Ändern" },
  save: { en: "Save", de: "Speichern" },
  delete: { en: "Delete", de: "Löschen" },
  remove: { en: "Delete", de: "Löschen" },
  enable: { en: "Switch on", de: "Einschalten" },
  disable: { en: "Switch off", de: "Ausschalten" },
  run: { en: "Run", de: "Ausführen" },
  area: { en: "Areas", de: "Bereiche" },
  floor: { en: "Floors", de: "Stockwerke" },
  label: { en: "Labels", de: "Labels" },
  entity: { en: "Entities", de: "Entitäten" },
  device: { en: "Devices", de: "Geräte" },
  automation: { en: "Automations", de: "Automationen" },
  script: { en: "Scripts", de: "Skripte" },
  scene: { en: "Scenes", de: "Szenen" },
};
/** What several things are called together, by the input that named them. */
const TOGETHER: Readonly<Record<string, Title>> = {
  repo: { en: "repositories", de: "Repositories" },
  repository: { en: "repositories", de: "Repositories" },
  domain: { en: "domains", de: "Domains" },
  container: { en: "containers", de: "Container" },
  device: { en: "devices", de: "Geräte" },
  area: { en: "areas", de: "Bereiche" },
  entity_id: { en: "entities", de: "Entitäten" },
};
/** "7 repositories"; undefined where nobody knows what they are. */
export const manyInWords = (count: number, by: string | undefined, lang: Lang) =>
  by && Object.hasOwn(TOGETHER, by) ? `${count} ${TOGETHER[by]![lang]}` : undefined;

/** A choice the page has words for; any other is a detail for experts. */
export const isPlainChoice = (choice: string) => Object.hasOwn(CHOICES, choice);
export const inWords = (choice: string, lang: Lang) =>
  (Object.hasOwn(CHOICES, choice) ? CHOICES[choice] : undefined)?.[lang] ??
  (/^[a-z]+(_[a-z]+)+$/u.test(choice) ? choice.replaceAll("_", " ") : choice);
export const DELETES = new Set(["delete", "remove", "DELETE"]);

/** `1.2 MB`, `1,2 MB`. */
export const sizeInWords = (bytes: number, lang: Lang) => {
  const mb = bytes / 1024 / 1024;
  const n = new Intl.NumberFormat(lang, { maximumFractionDigits: mb >= 1 ? 1 : 0 });
  return mb >= 1 ? `${n.format(mb)} MB` : `${n.format(Math.max(1, bytes / 1024))} KB`;
};

/** "Set up many entries at once (Delete, Areas)". */
export const kindInWords = (title: Title, choices: readonly string[], lang: Lang) =>
  choices.length
    ? `${title[lang]} (${choices.map((c) => inWords(c, lang)).join(", ")})`
    : title[lang];

/** "GitHub: Create a ruleset" beside "GitHub" is "Create a ruleset". */
export function withoutSystem(title: string, systems: readonly string[]): string {
  const name = systems.map((s) => `${s.split(": ")[0]!}: `).find((n) => title.startsWith(n));
  return name ? title.slice(name.length) : title;
}

/** "netcup: Home: Change a DNS record": a title that begins with its package does not name it twice. */
export const inSystem = (system: string, what: string) => {
  const [name] = system.split(": ");
  return `${system}: ${what.startsWith(`${name!}: `) ? what.slice(name!.length + 2) : what}`;
};

export const minutesLeft = (until: number, now: number) =>
  Math.max(1, Math.ceil((until - now) / 60_000));

/** What a line of the table acts on: "Areas" where the choices say it, otherwise the action itself. */
export const rowInWords = ({ title, choices }: RightsRow, lang: Lang) =>
  choices.length > 0 && choices.every((c) => Object.hasOwn(CHOICES, c))
    ? choices.map((c) => inWords(c, lang)).join(", ")
    : kindInWords(title, choices, lang);

const HEADLINE_MAX = 90;
/** What a call does, where one short line says it. */
export const inOneLine = (r: Named) =>
  r.tool !== PLAN && r.preview && r.preview.length <= HEADLINE_MAX && !r.preview.includes("\n")
    ? r.preview
    : undefined;
/** The headline of a request: the purpose of a plan, what a call does, otherwise the name of its tool. */
export const headline = (r: Named, lang: Lang) => r.purpose ?? inOneLine(r) ?? r.title[lang];

export const HINT_TONE = {
  denied: "bad",
  "same-denied": "warn",
  "no-chat": "warn",
  first: "warn",
  known: "good",
  some: undefined,
} as const satisfies Record<Hint["why"], "bad" | "warn" | "good" | undefined>;
/** How the server names an API key in a request; the page says it in the language of the person. */
const KEY = "API key ";
export const isKey = (app: string | null) => app?.startsWith(KEY) === true;
export const appInWords = (app: string, lang: Lang) =>
  lang === "de" && isKey(app) ? `API-Schlüssel ${app.slice(KEY.length)}` : app;

export const RIGHTS = ["C", "R", "U", "D", "X"] as const;
/** Every right a request asks for, without what its plan has already. */
export const rightsOf = (r: Pick<Request, "table">) => {
  const all = new Set(
    (r.table ?? []).flatMap((t) => t.rows.flatMap((x) => (x.allowed ? [] : x.rights))),
  );
  return RIGHTS.filter((right) => all.has(right));
};
export const systemsOf = (r: Pick<Request, "table" | "scopeTitle">, lang: Lang) =>
  r.table?.length ? r.table.map((t) => t.system[lang]).join(", ") : r.scopeTitle[lang];

/** "iPhone, Safari". */
export function deviceInWords(userAgent: string): string {
  const { browser, system } = deviceName(userAgent);
  const own = /iPhone|iPad/u.exec(userAgent)?.[0] ?? system;
  return [own, browser].filter(Boolean).join(", ");
}

/** The same several times in a row is one line: one list of runs per line, in their order. */
export function inRows(runs: readonly Run[]): [Run, ...Run[]][] {
  const of = (r: Run) =>
    JSON.stringify([r.title.en, r.choices, r.rights, r.failed, r.extra, r.unchanged]);
  const rows: [Run, ...Run[]][] = [];
  for (const run of runs) {
    const row = rows.at(-1);
    if (row && of(row[0]) === of(run)) row.push(run);
    else rows.push([run]);
  }
  return rows;
}

/** In groups, in the order the first of each came. */
export function grouped<T>(all: readonly T[], nameOf: (one: T) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const one of all) {
    const name = nameOf(one);
    const group = out.get(name);
    if (group) group.push(one);
    else out.set(name, [one]);
  }
  return [...out];
}
export const chatOf = (r: Request) => r.origin?.chat ?? "";
/** Requests of one chat stand together. */
export const byChat = (waiting: readonly Request[]) =>
  grouped(waiting, chatOf).flatMap(([, requests]) => requests);

export const whenOf = (p: Past) => p.at ?? p.until;
/** The plan or the release a yes started. */
export const releaseIdOf = (p: Past) =>
  p.outcome === "allowed" ? (p.plan ?? p.how?.release) : undefined;
export const resultOf = (p: Past): Result =>
  p.outcome === "allowed" && (p.own?.failed || (p.runs?.failed ?? 0) > 0) ? "failed" : p.outcome;
export const releaseInWords = (r: Release, lang: Lang) =>
  r.sameKind
    ? kindInWords(r.sameKind.title, r.sameKind.choices, lang)
    : r.scope === "custoshome.plan"
      ? WORDS[lang].plan(r.scopeTitle[lang])
      : WORDS[lang].anyChange;
