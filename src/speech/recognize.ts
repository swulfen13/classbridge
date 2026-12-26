/** Web Speech API wrapper: keeps listening through Chrome's automatic session ends and cuts long speech into sentences. */

export type RecognizerState = "idle" | "listening" | "denied" | "unsupported" | "error";
/** Whether speech can be turned into text on this computer. "download" = Chrome needs a language pack first. */
export type LocalSpeech = "ready" | "download" | "unavailable";

interface LocalOptions {
  langs: string[];
  processLocally: true;
  quality: "dictation";
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly [index: number]: { readonly transcript: string };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onstart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
interface RecognitionClass {
  new (): Recognition;
  available?(options: LocalOptions): Promise<string>;
  install?(options: LocalOptions): Promise<boolean>;
}

const recognitionClass = (): RecognitionClass | undefined => {
  const g = globalThis as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition;
};

export const canRecognize = (): boolean => recognitionClass() !== undefined;

const localOptions = (lang: string): LocalOptions => ({ langs: [lang], processLocally: true, quality: "dictation" });

export async function localSpeech(lang: string): Promise<LocalSpeech> {
  try {
    const status = await recognitionClass()?.available?.(localOptions(lang));
    if (status === "available") return "ready";
    return status === "downloadable" || status === "downloading" ? "download" : "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Fetches Chrome's speech pack. Call from a click handler. */
export async function installLocalSpeech(lang: string): Promise<LocalSpeech> {
  try {
    await recognitionClass()?.install?.(localOptions(lang));
  } catch {
    // Reported through the status below.
  }
  return localSpeech(lang);
}

/** More words than this without a pause get cut. */
const MAX_WORDS = 24;
const MIN_WORDS = 8;
/** The recogniser still rewrites the newest words, so they are never cut off early. */
const UNSTABLE_WORDS = 5;
const CLAUSE_START = /^(und|aber|oder|weil|dass|wenn|dann|denn|also|sondern|damit|danach|and|but|because|so|then)$/i;

const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);
/** "3. Mai" and "z. B." do not end a sentence. */
const endsSentence = (word: string): boolean => /[.!?…]["“”»)]*$/.test(word) && !/^(\d+|\p{L}|Dr|Nr|Hr|Fr|bzw|usw|ca|vgl)\.$/iu.test(word);

/** How many of `words` make up the next caption, or 0 to wait for more. The last `unstable` words are left alone. */
function cutAt(words: string[], unstable: number): number {
  const stable = words.length - unstable;
  for (let i = 0; i < Math.min(stable, MAX_WORDS); i++) if (endsSentence(words[i])) return i + 1;
  if (words.length <= MAX_WORDS) return 0;
  const limit = Math.min(stable, MAX_WORDS);
  for (let i = limit; i >= MIN_WORDS; i--) if (/[,;:]$/.test(words[i - 1]) || CLAUSE_START.test(words[i])) return i;
  return limit;
}

/** Cuts finished text into caption-sized sentences. */
export function splitSentences(text: string): string[] {
  let words = wordsOf(text);
  const out: string[] = [];
  while (words.length) {
    const n = cutAt(words, 0) || words.length;
    out.push(words.slice(0, n).join(" "));
    words = words.slice(n);
  }
  return out;
}

const bare = (word: string | undefined): string => (word ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Drops the words that already went out as a caption. The recogniser may have rewritten them meanwhile
 * ("drei Zehntel" → "3/10"), so look for the last sent word near its old position instead of only counting.
 */
function withoutSent(words: string[], sent: string[]): string[] {
  if (!sent.length) return words;
  const last = bare(sent.at(-1));
  const before = bare(sent.at(-2));
  const shifts = [0, -1, 1, -2, 2, -3, 3].map((shift) => sent.length + shift);
  const at =
    shifts.find((n) => bare(words[n - 1]) === last && bare(words[n - 2]) === before) ??
    shifts.find((n) => bare(words[n - 1]) === last) ??
    sent.length;
  return words.slice(at);
}

const HEALTHY_MS = 1000;
const MAX_FAILURES = 8;

export interface Recognizer {
  start(): void;
  stop(): void;
  /** True only while audio is really processed on this computer. Read it again after every onState. */
  readonly onDevice: boolean;
}

export function createRecognizer(opts: {
  lang: string;
  continuous: boolean;
  onInterim(text: string): void;
  onFinal(text: string): void;
  onState(state: RecognizerState): void;
}): Recognizer {
  const Recognition = recognitionClass();
  if (!Recognition) return { start: () => opts.onState("unsupported"), stop: () => {}, onDevice: false };

  let wanted = false;
  /** start() was called while the previous session was still shutting down. */
  let restart = false;
  let session: Recognition | null = null;
  let opening = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let local = false;
  let localBroken = false;
  let state: RecognizerState = "idle";

  const setState = (next: RecognizerState) => {
    if (next === state) return;
    state = next;
    opts.onState(next);
  };
  const giveUp = (reason: RecognizerState) => {
    wanted = false;
    setState(reason);
  };

  function listen() {
    const rec = new Recognition!();
    session = rec;
    rec.lang = opts.lang;
    rec.continuous = opts.continuous;
    rec.interimResults = true;
    if (local) rec.processLocally = true;

    let startedAt = 0;
    let heard = false;
    let failed = false;
    /** Results before this index are final and done. */
    let done = 0;
    /** Words of the still open result that already went out because the speaker did not pause. */
    let sent: string[] = [];
    let open: string[] = [];

    const emit = (words: string[]) => {
      const text = words.join(" ");
      opts.onFinal(sent.length ? text : capitalize(text));
    };
    const finish = (words: string[]) => {
      const rest = withoutSent(words, sent);
      if (rest.length) for (const sentence of opts.continuous ? splitSentences(rest.join(" ")) : [rest.join(" ")]) emit(wordsOf(sentence));
      // Several results can cover what was cut off early.
      sent = words.length + 3 < sent.length ? sent.slice(words.length) : [];
    };

    rec.onstart = () => {
      startedAt = Date.now();
      if (wanted) setState("listening");
    };
    rec.onresult = ({ results }) => {
      heard = true;
      for (; done < results.length && results[done].isFinal; done++) finish(wordsOf(results[done][0].transcript));
      const words: string[] = [];
      for (let i = done; i < results.length; i++) words.push(...wordsOf(results[i][0].transcript));
      open = withoutSent(words, sent);
      if (opts.continuous)
        for (let n = cutAt(open, UNSTABLE_WORDS); n; n = cutAt(open, UNSTABLE_WORDS)) {
          const sentence = open.slice(0, n);
          emit(sentence);
          sent = [...sent, ...sentence];
          open = open.slice(n);
        }
      const text = open.join(" ");
      opts.onInterim(sent.length ? text : capitalize(text));
    };
    rec.onerror = ({ error }) => {
      if (error === "no-speech" || error === "aborted") return;
      failed = true;
      if (local && (error === "service-not-allowed" || error === "language-not-supported")) {
        // Never switch to the cloud silently: stop, so the next click is a fresh decision with an honest hint.
        localBroken = true;
        local = false;
        giveUp("error");
      } else if (error === "not-allowed" || error === "service-not-allowed") giveUp("denied");
      else if (error !== "network" || !opts.continuous) giveUp("error");
    };
    rec.onend = () => {
      session = null;
      // Chrome can end without a final result. Do not lose what was already on screen.
      if (open.length) {
        const rest = open;
        open = [];
        for (const sentence of opts.continuous ? splitSentences(rest.join(" ")) : [rest.join(" ")]) emit(wordsOf(sentence));
        opts.onInterim("");
      }
      if (!wanted) return;
      if (!opts.continuous && !restart) {
        wanted = false;
        setState("idle");
        return;
      }
      const healthy = restart || (!failed && (heard || (startedAt > 0 && Date.now() - startedAt >= HEALTHY_MS)));
      restart = false;
      failures = healthy ? 0 : failures + 1;
      if (failures >= MAX_FAILURES) giveUp("error");
      else timer = setTimeout(listen, healthy ? 50 : Math.min(5000, 250 * 2 ** failures));
    };
    try {
      rec.start();
    } catch {
      session = null;
      giveUp("error");
    }
  }

  return {
    start() {
      if (wanted) return;
      wanted = true;
      failures = 0;
      clearTimeout(timer);
      // A session that is still shutting down starts the next one from its onend.
      restart = session !== null;
      if (session || opening) return;
      if (!Recognition.available || localBroken) return listen();
      opening = true;
      void localSpeech(opts.lang).then((status) => {
        opening = false;
        local = status === "ready";
        if (wanted) listen();
      });
    },
    stop() {
      if (!wanted) return;
      wanted = false;
      clearTimeout(timer);
      session?.stop();
      setState("idle");
    },
    get onDevice() {
      return local;
    },
  };
}
