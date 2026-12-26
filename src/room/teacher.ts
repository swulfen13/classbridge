import { randomId } from "../bus/core";
import { LIMITS } from "../bus/validate";
import { isLang, type AnyLang, type Lang } from "../shared/langs";
import type {
  Caption,
  DownMessage,
  InboxItem,
  TeacherBus,
  TeacherCaption,
  TeacherRoom,
  TeacherState,
  Translate,
  TranslateResult,
  UpMessage,
} from "../shared/types";
import { createStore } from "./store";

/** A student who says hello every 20 s may miss two of them before counting as gone. */
const GONE_MS = 50_000;
const SWEEP_MS = 5000;
const STATE_DELAY_MS = 500;
const RETRY_MS = 3000;
const INTERIM_MS = 1000;
const STATE_CAPTIONS = 20;
/** Supabase rejects messages above 256 KB. */
const STATE_BYTES = 200_000;
const BACKFILL_CAPTIONS = 5;
const CONTEXT_CAPTIONS = 3;
const KEEP_CAPTIONS = 200;
const KEEP_INBOX = 50;
const KEEP_IDS = 500;
const MINUTE = 60_000;
const PER_MINUTE = { question: 5, sign: 20 };

/** The inbox is oldest first. */
export function createTeacherRoom(opts: {
  code: string;
  bus: TeacherBus;
  translate: Translate;
  now?: () => number;
}): TeacherRoom {
  const { bus, translate, now = () => Date.now() } = opts;
  const store = createStore<TeacherState>({
    code: opts.code,
    status: "connecting",
    students: 0,
    langs: {},
    captions: [],
    interim: "",
    inbox: [],
    translateError: null,
    ended: false,
  });

  let closed = false;
  let wasLost = false;
  /** Student id → language and time of the last hello. */
  const present = new Map<string, { lang: Lang; at: number }>();
  /** Caption id → students who marked it. */
  const marks = new Map<string, Set<string>>();
  /** Languages that just appeared in the room and need the last captions translated. */
  const newLangs = new Set<Lang>();
  /** Question and sign ids already accepted. */
  const knownIds = new Set<string>();
  /** "question:<student>" or "sign:<student>" → times within the last minute. */
  const recent = new Map<string, number[]>();

  let stateTimer: ReturnType<typeof setTimeout> | undefined;
  let interimTimer: ReturnType<typeof setTimeout> | undefined;
  let interimBusy = false;
  let sentInterim = "";
  const sweepTimer = setInterval(sweep, SWEEP_MS);

  // --- sending -----------------------------------------------------------------------------------

  /** If a message could not go out, students catch up from a full `state` as soon as sending works again. */
  async function send(message: DownMessage) {
    if (closed) return;
    try {
      await bus.send(message);
    } catch {
      scheduleState(RETRY_MS);
    }
  }

  /** `state` goes to everybody, so many students joining together share one. */
  function scheduleState(delay = STATE_DELAY_MS) {
    if (closed || stateTimer !== undefined) return;
    stateTimer = setTimeout(() => {
      stateTimer = undefined;
      backfill();
      void send({ type: "state", captions: recentCaptions() });
      if (store.get().ended) void send({ type: "end" });
    }, delay);
  }

  function recentCaptions(): Caption[] {
    let captions = store.get().captions.slice(-STATE_CAPTIONS).map(toWire);
    while (captions.length > 1 && new TextEncoder().encode(JSON.stringify(captions)).length > STATE_BYTES) {
      captions = captions.slice(1);
    }
    return captions;
  }

  // --- translation -------------------------------------------------------------------------------

  async function run(text: string, from: AnyLang, to: AnyLang[], context: string[]): Promise<TranslateResult> {
    try {
      return await translate({ text, from, to, context });
    } catch {
      return { ok: false, error: "failed" };
    }
  }

  /** The sentences just before `index`, by default the latest ones. */
  const contextBefore = (index = store.get().captions.length) =>
    store.get().captions.slice(Math.max(0, index - CONTEXT_CAPTIONS), index).map((c) => c.de);

  /** Adds translations to one caption. Its place in the list never changes, however long this takes. */
  async function fill(id: string, to: Lang[]): Promise<boolean> {
    const { captions } = store.get();
    const index = captions.findIndex((c) => c.id === id);
    if (index < 0) return false;
    const result = await run(captions[index]!.de, "de", to, contextBefore(index));
    if (!closed) store.set({ translateError: result.ok ? null : result.error });
    if (!result.ok || closed) return false;
    const t: Caption["t"] = {};
    for (const [lang, text] of Object.entries(result.t)) {
      if (isLang(lang) && text) t[lang] = text.slice(0, LIMITS.translation);
    }
    patchCaption(id, (c) => ({ ...c, t: { ...c.t, ...t } }));
    return true;
  }

  function backfill() {
    const langs = [...newLangs].filter((lang) => store.get().langs[lang]);
    newLangs.clear();
    for (const caption of store.get().captions.slice(-BACKFILL_CAPTIONS)) {
      const missing = langs.filter((lang) => !caption.t[lang]);
      // Resent as one shared `state` instead of five messages to the whole class.
      if (missing.length > 0) void fill(caption.id, missing).then((ok) => ok && scheduleState());
    }
  }

  function patchCaption(id: string, change: (c: TeacherCaption) => TeacherCaption) {
    store.set({ captions: store.get().captions.map((c) => (c.id === id ? change(c) : c)) });
  }

  // --- speaking ----------------------------------------------------------------------------------

  async function sayOne(de: string) {
    const { captions } = store.get();
    // Strictly increasing, because students sort by it.
    const at = Math.max(now(), (captions.at(-1)?.at ?? 0) + 1);
    const caption: TeacherCaption = { id: randomId(), de, t: {}, at, unclear: 0 };
    const all = [...captions, caption];
    for (const dropped of all.slice(0, -KEEP_CAPTIONS)) marks.delete(dropped.id);
    store.set({ captions: all.slice(-KEEP_CAPTIONS) });

    const first = send({ type: "caption", caption: toWire(caption) });
    sweep();
    const langs = Object.keys(store.get().langs) as Lang[];
    if (langs.length === 0) return first;
    if (!(await fill(caption.id, langs))) return;
    const translated = store.get().captions.find((c) => c.id === caption.id);
    if (translated) await send({ type: "caption", caption: toWire(translated) });
  }

  /** At most one interim per second and never two on the way, so a slow network does not pile them up. */
  function pumpInterim() {
    if (closed || interimBusy || interimTimer !== undefined || store.get().interim === sentInterim) return;
    sentInterim = store.get().interim;
    interimBusy = true;
    interimTimer = setTimeout(() => {
      interimTimer = undefined;
      pumpInterim();
    }, INTERIM_MS);
    // A lost interim needs no repair, the next one or the caption replaces it.
    bus
      .send({ type: "interim", text: sentInterim })
      .catch(() => {})
      .finally(() => {
        interimBusy = false;
        pumpInterim();
      });
  }

  /** Students clear theirs when the caption (or the end) arrives, so nothing is sent for it. */
  function clearInterim() {
    sentInterim = "";
    store.set({ interim: "" });
  }

  // --- students ----------------------------------------------------------------------------------

  function updateRoster() {
    const langs: TeacherState["langs"] = {};
    for (const { lang } of present.values()) langs[lang] = (langs[lang] ?? 0) + 1;
    store.set({ students: present.size, langs });
  }

  function sweep() {
    const time = now();
    let changed = false;
    for (const [student, { at }] of present) {
      if (time - at <= GONE_MS) continue;
      present.delete(student);
      changed = true;
    }
    if (changed) updateRoster();
    for (const [key, times] of recent) if (time - times.at(-1)! > MINUTE) recent.delete(key);
  }

  function hello(student: string, lang: Lang) {
    sweep();
    const known = present.get(student);
    const newInRoom = !store.get().langs[lang];
    present.set(student, { lang, at: now() });
    if (known?.lang === lang) return;
    updateRoster();
    if (newInRoom) newLangs.add(lang);
    if (!known || newInRoom) scheduleState();
  }

  function markUnclear(student: string, captionId: string, on: boolean) {
    if (!store.get().captions.some((c) => c.id === captionId)) return;
    const students = marks.get(captionId) ?? new Set();
    marks.set(captionId, students);
    if (students.has(student) === on) return;
    if (on) students.add(student);
    else students.delete(student);
    patchCaption(captionId, (c) => ({ ...c, unclear: students.size }));
  }

  /** False for a repeated delivery and for a student who floods the inbox. */
  function accept(kind: "question" | "sign", student: string, id: string): boolean {
    if (knownIds.has(id)) return false;
    const key = `${kind}:${student}`;
    const times = (recent.get(key) ?? []).filter((at) => now() - at < MINUTE);
    if (times.length >= PER_MINUTE[kind]) return false;
    recent.set(key, [...times, now()]);
    knownIds.add(id);
    if (knownIds.size > KEEP_IDS) knownIds.delete(knownIds.values().next().value!);
    return true;
  }

  const addToInbox = (item: InboxItem) => store.set({ inbox: [...store.get().inbox, item].slice(-KEEP_INBOX) });

  async function question({ student, id, lang, text }: Extract<UpMessage, { type: "question" }>) {
    if (!text.trim() || !accept("question", student, id)) return;
    const isGerman = lang === "de-simple";
    addToInbox({ kind: "question", id, at: now(), lang, original: text, de: isGerman ? text : null });
    if (isGerman) return;
    const result = await run(text, lang, ["de"], contextBefore());
    if (closed) return;
    // A failure belongs to this question. `translateError` is about the teacher's own sentences.
    const de = (result.ok && result.t.de) || null;
    const change = de ? { de } : { failed: true };
    store.set({ inbox: store.get().inbox.map((i) => (i.kind === "question" && i.id === id ? { ...i, ...change } : i)) });
  }

  bus.onMessage((message) => {
    if (closed) return;
    switch (message.type) {
      case "hello":
        hello(message.student, message.lang);
        break;
      case "bye":
        if (present.delete(message.student)) updateRoster();
        break;
      case "unclear":
        markUnclear(message.student, message.captionId, message.on);
        break;
      case "question":
        void question(message);
        break;
      case "sign":
        if (!accept("sign", message.student, message.id)) break;
        addToInbox({ kind: "sign", id: message.id, at: now(), gloss: message.gloss, de: message.de });
    }
  });

  bus.onStatus((status) => {
    store.set({ status });
    if (status === "lost") wasLost = true;
    if (status !== "open" || !wasLost) return;
    wasLost = false;
    scheduleState();
  });

  return {
    get state() {
      return store.get();
    },
    subscribe: store.subscribe,
    async say(text) {
      if (closed || store.get().ended) return;
      const parts = splitText(text.trim());
      if (parts.length === 0) return;
      clearInterim();
      await Promise.all(parts.map(sayOne));
    },
    interim(text) {
      if (closed || store.get().ended) return;
      store.set({ interim: text.trim().slice(-LIMITS.caption) });
      pumpInterim();
    },
    dismiss(inboxId) {
      const inbox = store.get().inbox.filter((item) => item.id !== inboxId);
      if (inbox.length < store.get().inbox.length) store.set({ inbox });
    },
    end() {
      if (closed || store.get().ended) return;
      clearInterim();
      store.set({ ended: true });
      void send({ type: "end" });
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(sweepTimer);
      clearTimeout(stateTimer);
      clearTimeout(interimTimer);
      bus.close();
    },
  };
}

const toWire = ({ id, de, t, at }: Caption): Caption => ({ id, de, t, at });

/** Speech recognition can return a minute without a break; longer than the wire allows would be dropped. */
function splitText(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > LIMITS.caption) {
    const space = rest.lastIndexOf(" ", LIMITS.caption);
    const cut = space > 0 ? space : LIMITS.caption;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return rest ? [...parts, rest] : parts;
}
