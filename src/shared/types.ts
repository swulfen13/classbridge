import type { AnyLang, Lang } from "./langs";

/** One sentence of the teacher. First sent without translations, then again (same id) with them. */
export interface Caption {
  id: string;
  de: string;
  t: Partial<Record<Lang, string>>;
  at: number;
}

/** Teacher → students. */
export type DownMessage =
  | { type: "caption"; caption: Caption }
  | { type: "interim"; text: string }
  /** Answer to a hello, so late joiners and reconnects catch up. */
  | { type: "state"; captions: Caption[] }
  | { type: "end" };

/** Student → teacher. `student` is a random id for this visit; the teacher UI never shows it. */
export type UpMessage =
  | { type: "hello"; student: string; lang: Lang }
  | { type: "bye"; student: string }
  | { type: "unclear"; student: string; captionId: string; on: boolean }
  | { type: "question"; student: string; id: string; lang: Lang; text: string }
  | { type: "sign"; student: string; id: string; gloss: string; de: string };

export type BusStatus = "connecting" | "open" | "lost" | "closed";

export interface Bus<Out, In> {
  send(message: Out): Promise<void>;
  /** Only messages that passed validation arrive here. Returns the unsubscribe function. */
  onMessage(cb: (message: In) => void): () => void;
  /** Called at once with the current status, then on every change. */
  onStatus(cb: (status: BusStatus) => void): () => void;
  close(): void;
}
export type TeacherBus = Bus<DownMessage, UpMessage>;
export type StudentBus = Bus<UpMessage, DownMessage>;

export type TranslateError = "not_configured" | "rate_limited" | "failed";
export type TranslateResult =
  | { ok: true; t: Partial<Record<AnyLang, string>> }
  | { ok: false; error: TranslateError };
/** `context` = the last few German sentences, oldest first, to resolve pronouns. */
export type Translate = (req: { text: string; from: AnyLang; to: AnyLang[]; context?: string[] }) => Promise<TranslateResult>;

/** "download" = Chrome must fetch a language pack first, which needs a click by the teacher. */
export type LangSupport = "ready" | "download" | "unavailable";
export interface Translator {
  /** Cloud if configured, otherwise (or if the cloud fails) on the device. */
  translate: Translate;
  /** Whether German → lang and lang → German both work right now. */
  support(lang: Lang): Promise<LangSupport>;
  /** Call from a click handler. Progress 0..1. Resolves to the new support state. */
  download(lang: Lang, onProgress: (p: number) => void): Promise<LangSupport>;
}

/** A school term found in a sentence, with its checked translation from the open glossary. */
export interface TermHit {
  /** As written in the sentence, e.g. "Brüche". */
  surface: string;
  /** Dictionary form, e.g. "der Bruch". */
  de: string;
  translation: string;
  /** One short sentence in easy German. */
  simple: string;
}

export interface TeacherCaption extends Caption {
  /** How many different students marked this sentence "not understood". */
  unclear: number;
}

export type InboxItem =
  | { kind: "question"; id: string; at: number; lang: Lang; original: string; de: string | null; /** Translation was tried and did not work. */ failed?: boolean }
  | { kind: "sign"; id: string; at: number; gloss: string; de: string };

export interface TeacherState {
  code: string;
  status: BusStatus;
  students: number;
  langs: Partial<Record<Lang, number>>;
  captions: TeacherCaption[];
  interim: string;
  inbox: InboxItem[];
  translateError: TranslateError | null;
  ended: boolean;
}

export interface TeacherRoom {
  readonly state: TeacherState;
  /** Calls back at once and after every change. */
  subscribe(cb: (state: TeacherState) => void): () => void;
  /** A finished sentence. Resolves once the translated version went out (or failed). */
  say(text: string): Promise<void>;
  /** Live text while the teacher is still speaking. Throttled. */
  interim(text: string): void;
  dismiss(inboxId: string): void;
  end(): void;
  close(): void;
}

export interface SentItem {
  id: string;
  kind: "question" | "sign";
  text: string;
  at: number;
}

export interface StudentState {
  status: BusStatus;
  lang: Lang;
  captions: Caption[];
  interim: string;
  /** Caption ids this student marked as not understood. */
  unclear: ReadonlySet<string>;
  sent: SentItem[];
  ended: boolean;
}

export interface StudentRoom {
  readonly state: StudentState;
  subscribe(cb: (state: StudentState) => void): () => void;
  setLang(lang: Lang): void;
  toggleUnclear(captionId: string): void;
  ask(text: string): void;
  sign(sign: { gloss: string; de: string }): void;
  close(): void;
}
