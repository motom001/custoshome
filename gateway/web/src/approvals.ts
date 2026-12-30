/** What the page "Approvals" and its cards share: what the server sends, the words, and choices in words. */
import type { ActiveRelease, ApprovalsAnswer, WaitingApproval } from "@basis-app/workbench";

export interface Request extends WaitingApproval {
  readonly overview?: string;
  readonly sameKind?: { readonly id: string; readonly choices: readonly string[] };
  /** This request waits for a file the person adds (#162); `given`: the one they added. */
  readonly file?: {
    readonly maxBytes: number;
    readonly endings: readonly string[];
    readonly given?: { readonly name: string; readonly bytes: number };
  };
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
  /** What the assistant says about itself; nobody checked it. */
  readonly origin?: { readonly chat?: string; readonly why?: string; readonly program?: string };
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
}
/** A change that ran through a release (#164). */
export interface Run {
  readonly id: string;
  readonly at: number;
  readonly title: Title;
  readonly choices: readonly string[];
  readonly input: string;
  readonly answer: string;
  readonly failed: boolean;
}
export interface Release extends ActiveRelease {
  readonly scope: string;
  readonly sameKind?: { readonly title: Title; readonly choices: readonly string[] };
  /** Of a plan: the chat, as the assistant names it. */
  readonly chat?: string;
  /** A plan has none; `latest` holds the newest ones. */
  readonly runs?: {
    readonly count: number;
    readonly failed: number;
    readonly latest: readonly Run[];
  };
}
export interface Answer extends Omit<ApprovalsAnswer, "waiting" | "releases"> {
  readonly waiting: readonly Request[];
  readonly releases: readonly Release[];
  /** How long everything of one kind may be allowed; 0: not now, a plan waits or runs. */
  readonly sameMinutes: number;
}
export type Title = { readonly en: string; readonly de: string };
export type Lang = "en" | "de";
export type Said = { readonly tone: "good" | "bad" | "info"; readonly text: string };
export type Send = (url: string, method?: string, body?: unknown) => Promise<Response>;
export type Reply = "allow" | "deny" | "kind" | number;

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
    gone: "This request was answered or has run out. Nothing else is waiting for you.",
    at: (i: number, n: number) => (n === 1 ? "The only request" : `Request ${i} of ${n}`),
    before: "Previous request",
    next: "Next request",
    vanished: "The request before this one was answered elsewhere or has run out.",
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
    replaces: (app: string) => `${app} changes its running plan`,
    replacesWhy: "If you deny it, the old plan ends too.",
    alsoReads: (systems: string) => `Reading in ${systems} is part of it.`,
    once: "Holds for this one time only.",
    details: "Details",
    stepCount: (n: number) => (n === 1 ? "1 planned step" : `${n} planned steps`),
    stepsLead: "Expected, in any order:",
    covers: "What your yes allows",
    coversRows:
      "Everything marked in the table: as often as needed, in any order and for any entry",
    coversAsked: "Reading you want to be asked about only where the plan names it",
    coversNot: "Any other action asks you again",
    ends: "It holds until the plan is finished, at most 2 hours.",
    notEvery: "Stop asking every time …",
    allowDelete: "Allow deleting",
    done: (what: string) => `Allowed: ${what}`,
    refused: (what: string) => `Denied: ${what}`,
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
    wider: (system: string) => `Allow more in ${system}`,
    widerButton: (minutes: number) => `Any change for ${minutes} min`,
    widerHelp: (system: string) =>
      `Covers every change in ${system}, from all chats. Deleting is still asked every time.`,
    until: (time: string) => `until ${time}`,
    anyChange: "Any change except deleting",
    plan: (text: string) => `Plan: ${text}`,
    ran: (n: number, failed: number) =>
      `${n === 1 ? "1 change" : `${n} changes`} without asking${failed ? `, ${failed} failed` : ""}`,
    ranNone: "Nothing has run without asking yet.",
    ranNewest: (n: number) => `The newest ${n} are listed here.`,
    failed: "Failed",
    thisDevice: "This device",
    on: "On",
    off: "Off",
    turnOn: "Switch on",
    turnOff: "Switch off",
    since: (date: string) => `since ${date}`,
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
    gone: "Diese Anfrage ist beantwortet oder abgelaufen. Sonst wartet nichts auf dich.",
    at: (i: number, n: number) => (n === 1 ? "Einzige Anfrage" : `Anfrage ${i} von ${n}`),
    before: "Vorige Anfrage",
    next: "Nächste Anfrage",
    vanished: "Die Anfrage davor wurde anderswo beantwortet oder ist abgelaufen.",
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
    replaces: (app: string) => `${app} ändert den laufenden Plan`,
    replacesWhy: "Lehnst du ab, endet auch der alte Plan.",
    alsoReads: (systems: string) => `Lesen in ${systems} gehört dazu.`,
    once: "Gilt nur für dieses eine Mal.",
    details: "Details",
    stepCount: (n: number) => (n === 1 ? "1 Schritt geplant" : `${n} Schritte geplant`),
    stepsLead: "Voraussichtlich, die Reihenfolge ist frei:",
    covers: "Was dein Ja erlaubt",
    coversRows:
      "Alles, was in der Tabelle markiert ist: beliebig oft, in jeder Reihenfolge und für jeden Eintrag",
    coversAsked: "Lesen, das auf Rückfrage steht, nur wo der Plan es nennt",
    coversNot: "Jede andere Aktion fragt neu",
    ends: "Gilt, bis der Plan fertig ist, höchstens 2 Stunden.",
    notEvery: "Nicht jedes Mal fragen …",
    allowDelete: "Löschen zulassen",
    done: (what: string) => `Zugelassen: ${what}`,
    refused: (what: string) => `Abgelehnt: ${what}`,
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
    wider: (system: string) => `Mehr erlauben: ${system}`,
    widerButton: (minutes: number) => `${minutes} Min. jede Änderung`,
    widerHelp: (system: string) =>
      `Gilt für jede Änderung in diesem System (${system}), aus allen Chats. Vor dem Löschen wirst du trotzdem jedes Mal gefragt.`,
    until: (time: string) => `bis ${time}`,
    anyChange: "Jede Änderung außer Löschen",
    plan: (text: string) => `Plan: ${text}`,
    ran: (n: number, failed: number) =>
      `${n === 1 ? "1 Änderung" : `${n} Änderungen`} ohne Rückfrage${failed ? `, ${failed} fehlgeschlagen` : ""}`,
    ranNone: "Bisher ist nichts ohne Rückfrage durchgelaufen.",
    ranNewest: (n: number) => `Hier stehen die neuesten ${n}.`,
    failed: "Fehlgeschlagen",
    thisDevice: "Dieses Gerät",
    on: "An",
    off: "Aus",
    turnOn: "Einschalten",
    turnOff: "Ausschalten",
    since: (date: string) => `seit ${date}`,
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

export const minutesLeft = (until: number, now: number) =>
  Math.max(1, Math.ceil((until - now) / 60_000));

/** What a line of the table acts on: "Areas" where the choices say it, otherwise the action itself. */
export const rowInWords = ({ title, choices }: RightsRow, lang: Lang) =>
  choices.length > 0 && choices.every((c) => Object.hasOwn(CHOICES, c))
    ? choices.map((c) => inWords(c, lang)).join(", ")
    : kindInWords(title, choices, lang);

const HEADLINE_MAX = 90;
/** What a call does, where one short line says it. */
export const inOneLine = (r: Request) =>
  r.tool !== PLAN && r.preview && r.preview.length <= HEADLINE_MAX && !r.preview.includes("\n")
    ? r.preview
    : undefined;
/** The headline of a request: the purpose of a plan, what a call does, otherwise the name of its tool. */
export const headline = (r: Request, lang: Lang) => r.purpose ?? inOneLine(r) ?? r.title[lang];
