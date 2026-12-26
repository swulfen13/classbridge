import { randomId } from "../bus/core";
import { LIMITS } from "../bus/validate";
import type { Lang } from "../shared/langs";
import type { Caption, SentItem, StudentBus, StudentRoom, StudentState, UpMessage } from "../shared/types";
import { createStore } from "./store";

const HELLO_MS = 20_000;
const RETRY_MS = 3000;
/** Live text the teacher never finished disappears after this. */
const INTERIM_MS = 8000;
const KEEP_CAPTIONS = 200;
const KEEP_SENT = 50;
const KEEP_UNSENT = 30;

/**
 * CATCHING UP AFTER A GAP
 * The teacher answers a hello with `state` only if the student is new, and a phone that was offline for
 * less than 50 s is not. So whenever messages may have been missed (every "open" after the first) the
 * student sends `bye` directly followed by `hello`: to the teacher that is a new student, and the last
 * 20 captions come back. Until a `state` really arrives, every 20 s hello is sent this way, which also
 * covers a lost answer and a student who joined before the teacher. Student id and "not understood"
 * marks stay the same, and merging by id makes repeated captions harmless.
 */
export function createStudentRoom(opts: { bus: StudentBus; lang: Lang; now?: () => number }): StudentRoom {
  const { bus, now = () => Date.now() } = opts;
  const student = randomId();
  const store = createStore<StudentState>({
    status: "connecting",
    lang: opts.lang,
    captions: [],
    interim: "",
    unclear: new Set(),
    sent: [],
    ended: false,
  });

  let closed = false;
  let greeted = false;
  let needsState = true;
  let helloTimer: ReturnType<typeof setTimeout> | undefined;
  let interimTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const outbox: UpMessage[] = [];
  let flushing = false;

  async function hello() {
    clearTimeout(helloTimer);
    if (closed || store.get().ended || store.get().status !== "open") return;
    helloTimer = setTimeout(hello, HELLO_MS);
    const messages: UpMessage[] = [{ type: "hello", student, lang: store.get().lang }];
    if (needsState && greeted) messages.unshift({ type: "bye", student });
    greeted = true;
    try {
      // Not awaited one by one: a bus keeps the order, and nothing can slip in between.
      await Promise.all(messages.map((m) => bus.send(m)));
    } catch {
      if (closed) return;
      clearTimeout(helloTimer);
      helloTimer = setTimeout(hello, RETRY_MS);
    }
  }

  /** Questions, signs and marks wait here until they really went out. Repeats are harmless (same id). */
  async function flush() {
    if (flushing) return;
    flushing = true;
    clearTimeout(retryTimer);
    try {
      while (outbox.length > 0 && !closed) {
        const message = outbox[0]!;
        await bus.send(message);
        const index = outbox.indexOf(message);
        if (index >= 0) outbox.splice(index, 1);
      }
    } catch {
      if (!closed) retryTimer = setTimeout(flush, RETRY_MS);
    } finally {
      flushing = false;
    }
  }

  function post(message: UpMessage) {
    outbox.push(message);
    if (outbox.length > KEEP_UNSENT) outbox.shift();
    void flush();
  }

  function setInterim(text: string) {
    clearTimeout(interimTimer);
    if (text) interimTimer = setTimeout(() => store.set({ interim: "" }), INTERIM_MS);
    store.set({ interim: text });
  }

  function addSent(item: SentItem) {
    store.set({ sent: [...store.get().sent, item].slice(-KEEP_SENT) });
  }

  bus.onMessage((message) => {
    if (closed) return;
    const { captions } = store.get();
    switch (message.type) {
      case "caption": {
        // The translated repeat comes while the teacher may already be in the next sentence.
        const isNew = !captions.some((c) => c.id === message.caption.id);
        store.set({ captions: mergeCaptions(captions, [message.caption]) });
        if (isNew) setInterim("");
        break;
      }
      case "interim":
        // A late one whose sentence is already complete.
        if (message.text && captions.at(-1)?.de.startsWith(message.text)) break;
        setInterim(message.text);
        break;
      case "state":
        needsState = false;
        store.set({ captions: mergeCaptions(captions, message.captions) });
        break;
      case "end":
        clearTimeout(helloTimer);
        setInterim("");
        store.set({ ended: true });
    }
  });

  bus.onStatus((status) => {
    const opened = status === "open" && store.get().status !== "open";
    store.set({ status });
    if (!opened) return;
    needsState = true;
    void hello();
    void flush();
  });

  return {
    get state() {
      return store.get();
    },
    subscribe: store.subscribe,
    setLang(lang) {
      if (closed || lang === store.get().lang) return;
      store.set({ lang });
      void hello();
    },
    toggleUnclear(captionId) {
      if (closed || !store.get().captions.some((c) => c.id === captionId)) return;
      const unclear = new Set(store.get().unclear);
      const on = !unclear.delete(captionId);
      if (on) unclear.add(captionId);
      store.set({ unclear });
      post({ type: "unclear", student, captionId, on });
    },
    ask(raw) {
      const text = raw.trim().slice(0, LIMITS.question);
      if (closed || !text) return;
      const id = randomId();
      addSent({ id, kind: "question", text, at: now() });
      post({ type: "question", student, id, lang: store.get().lang, text });
    },
    sign({ gloss, de }) {
      if (closed) return;
      const id = randomId();
      addSent({ id, kind: "sign", text: de, at: now() });
      post({ type: "sign", student, id, gloss: gloss.slice(0, LIMITS.gloss), de: de.slice(0, LIMITS.signText) });
    },
    close() {
      if (closed) return;
      closed = true;
      for (const timer of [helloTimer, interimTimer, retryTimer]) clearTimeout(timer);
      bus.send({ type: "bye", student }).catch(() => {});
      bus.close();
    },
  };
}

/** Returns the same array if nothing changed, and keeps the objects of untouched captions. */
function mergeCaptions(current: Caption[], incoming: Caption[]): Caption[] {
  const byId = new Map(current.map((c) => [c.id, c]));
  let changed = false;
  for (const caption of incoming) {
    const known = byId.get(caption.id);
    const merged = known ? mergeCaption(known, caption) : caption;
    if (merged === known) continue;
    byId.set(caption.id, merged);
    changed = true;
  }
  if (!changed) return current;
  return [...byId.values()].sort((a, b) => a.at - b.at).slice(-KEEP_CAPTIONS);
}

/** No translation ever gets lost. Where both have one, the version with more translations wins. */
function mergeCaption(known: Caption, incoming: Caption): Caption {
  const size = (t: Caption["t"]) => Object.keys(t).length;
  if (size(incoming.t) < size(known.t)) {
    const t = { ...incoming.t, ...known.t };
    return size(t) === size(known.t) ? known : { ...known, t };
  }
  const t = { ...known.t, ...incoming.t };
  const same =
    incoming.de === known.de &&
    size(t) === size(known.t) &&
    (Object.keys(t) as Lang[]).every((lang) => t[lang] === known.t[lang]);
  return same ? known : { ...incoming, t };
}
