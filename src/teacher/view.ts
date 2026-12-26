import "../landing/site.css";
import "./teacher.css";
import { h } from "../shared/dom";
import { LANG_INFO } from "../shared/langs";
import type { InboxItem, TeacherCaption, TeacherRoom, TeacherState, Translator } from "../shared/types";
import { canRecognize, createRecognizer, installLocalSpeech, localSpeech, type LocalSpeech, type RecognizerState } from "../speech/recognize";
import { canSpeak, speak } from "../speech/speak";
import { icon, type IconName } from "./icons";
import type { Cloud } from "../translate/cloud";
import { createJoinPanel, createLangList } from "./join-panel";
import { createLangNotices } from "./lang-notices";
import { fillOf, hottest, markOf, MIN_STUDENTS_FOR_NUMBERS, type Mark } from "./radar";
import { STRINGS, type Ui } from "./strings";
import { appUrl } from "../shared/url";

const TEACHER_SPEECH = "de-DE";
/** A click this soon after a new item moved the list was aimed at the item that used to be there. */
const MISCLICK_MS = 400;
const ASK_AGAIN_MS = 5000;

export interface TeacherViewOptions {
  ui: Ui;
  joinUrl: string;
  /** Embedded next to phones on the demo page: captions, radar and inbox only. */
  compact?: boolean;
  /** false = only windows of this browser can join, so the code comes with a button instead of a QR code. Default true. */
  phonesCanJoin?: boolean;
  /** Enables the "download language" notices. */
  translator?: Translator;
  /** Lets the view say which company the sentences go to. */
  cloud?: Pick<Cloud, "provider">;
  /** false = no microphone and nothing read aloud. Default true. */
  speech?: boolean;
  /** The teacher switched the interface language. */
  onUi?(ui: Ui): void;
}

/** Only touches the DOM when the text really changed, so nothing flickers or loses its selection. */
const setText = (el: Element, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};

const clock = (at: number) => new Date(at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

/** Icon plus a text that can change later. */
const iconButton = (cls: string, name: IconName, onclick: (e: MouseEvent) => void) => {
  const label = h("span");
  const el = h("button", { class: cls, type: "button", onclick }, icon(name), label);
  return { el, label };
};

/** Keyed list: existing nodes stay in place, `focusFallback` gets the focus when a focused node goes away. */
function syncList<T extends { id: string }>(
  parent: HTMLElement,
  nodes: Map<string, HTMLElement>,
  items: T[],
  create: (item: T) => HTMLElement,
  update: (el: HTMLElement, item: T) => void,
  focusFallback: (removed: HTMLElement) => HTMLElement | null,
) {
  const keep = new Set(items.map((item) => item.id));
  for (const [key, el] of nodes)
    if (!keep.has(key)) {
      const target = el.contains(document.activeElement) ? focusFallback(el) : null;
      el.remove();
      nodes.delete(key);
      target?.focus();
    }
  items.forEach((item, i) => {
    let el = nodes.get(item.id);
    if (!el) nodes.set(item.id, (el = create(item)));
    if (parent.children[i] !== el) parent.insertBefore(el, parent.children[i] ?? null);
    update(el, item);
  });
}

export function mountTeacherView(root: HTMLElement, room: TeacherRoom, opts: TeacherViewOptions): () => void {
  let ui = opts.ui;
  const t = () => STRINGS[ui];
  const full = !opts.compact;
  const speech = opts.speech ?? true;
  let state: TeacherState = room.state;
  let disposed = false;
  /** Everything that only depends on the interface language. */
  const staticTexts: (() => void)[] = [];
  const label = (el: Element, text: () => string) => staticTexts.push(() => setText(el, text()));
  const ariaLabel = (el: Element, text: () => string) => staticTexts.push(() => el.setAttribute("aria-label", text()));

  const say = (text: string) => void room.say(text).catch(() => {});

  // ---- captions ----
  const log = h("ol", { class: "tv-log" });
  const interim = h("p", { class: "tv-interim", lang: "de" }, h("span", { class: "tv-bar" }));
  const captionsEmpty = h("p", { class: "tv-empty" });
  const scroller = h("div", { class: "tv-scroll", tabindex: "0", role: "region" }, log, interim, captionsEmpty);
  const captionsTitle = h("h2", { class: "visually-hidden" });
  const stage = h("section", { class: "tv-stage" }, captionsTitle, scroller);
  label(captionsTitle, () => t().captions);
  ariaLabel(scroller, () => t().captions);
  label(captionsEmpty, () => (full && speech ? t().captionsEmpty : t().captionsEmptyNoMic));
  const captionNodes = new Map<string, HTMLElement>();
  /** Follow the newest sentence unless the teacher scrolled up. */
  let stick = true;
  let lastTop = 0;
  scroller.addEventListener("scroll", () => {
    const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
    // Not at the end can also mean that the text grew since; only scrolling up is a decision.
    stick = atEnd || (stick && scroller.scrollTop >= lastTop);
    lastTop = scroller.scrollTop;
  });
  const follow = () => {
    if (!stick) return;
    scroller.scrollTop = scroller.scrollHeight;
    lastTop = scroller.scrollTop;
  };
  // Late fonts, a notice above or a resized window also move the end.
  const sizes = new ResizeObserver(follow);
  for (const el of [scroller, log, interim]) sizes.observe(el);

  const markText = (mark: Mark): string =>
    mark.kind === "count" ? t().radarCount(mark.n, mark.of) : mark.kind === "some" ? t().radarSome : t().radarUnmarked;

  function renderCaptions() {
    syncList(
      log,
      captionNodes,
      state.captions,
      () => h("li", { class: "tv-cap" }, h("span", { class: "tv-bar", lang: "de" }), " ", h("span", { class: "tv-tag", hidden: true })),
      (el, c) => {
        setText(el.children[0], c.de);
        const mark = markOf(c.unclear, state.students);
        const tag = el.children[1] as HTMLElement;
        tag.hidden = mark.kind === "none";
        setText(tag, mark.kind === "none" ? "" : markText(mark));
      },
      () => scroller,
    );
    setText(interim.firstElementChild!, state.interim);
    interim.hidden = !state.interim;
    stage.classList.toggle("tv-talking", state.interim !== "");
    captionsEmpty.hidden = state.captions.length > 0 || state.interim !== "";
    follow();
  }

  // ---- radar ----
  const strip = h("div", { class: "tv-strip", role: "group", onclick: pickNearest, onkeydown: moveInStrip });
  const radarTitle = h("h2", { class: "tv-title", tabindex: "-1" });
  const radarSmall = h("p", { class: "tv-radar-small" });
  const axisStart = h("span");
  const axisNow = h("span");
  const hotCount = h("p", { class: "tv-hot-count" });
  const hotText = h("p", { class: "tv-hot-text", lang: "de" });
  const again = iconButton("btn tv-again", "repeat", () => {
    const c = shown();
    if (!c) return;
    settle(c);
    say(c.de);
  });
  const rephrase = iconButton("btn", "pen", () => {
    const c = shown();
    if (!c || !input) return;
    rephrasing = c.id;
    input.value = c.de;
    input.focus();
    input.select();
  });
  const settled = iconButton("btn", "check", () => {
    const c = shown();
    if (c) settle(c);
  });
  const hot = h("div", { class: "tv-hot" }, hotCount, hotText, h("div", { class: "tv-hot-actions" }, again.el, full && rephrase.el, settled.el));
  const radarEmpty = h("p", { class: "tv-radar-empty" });
  const radar = h(
    "section",
    { class: "tv-radar on-ink" },
    h("div", { class: "tv-radar-head" }, radarTitle, radarSmall),
    strip,
    h("div", { class: "tv-axis", "aria-hidden": "true" }, axisStart, axisNow),
    h("div", { class: "tv-callout" }, hot, radarEmpty),
  );
  label(radarTitle, () => t().radar);
  ariaLabel(strip, () => t().radar);
  label(radarSmall, () => t().radarSmall);
  label(axisNow, () => t().radarNow);
  label(again.label, () => t().sayAgain);
  label(rephrase.label, () => t().rephrase);
  label(settled.label, () => t().handled);

  const cells = new Map<string, HTMLElement>();
  /** Sentences the teacher took care of, with the number of marks at that time. New marks bring them back. */
  const handled = new Map<string, number>();
  const needsAttention = (c: TeacherCaption) => c.unclear > (handled.get(c.id) ?? 0);
  /** Sentence picked in the strip by hand. */
  let picked: string | null = null;
  let shownId: string | null = null;
  let rephrasing: string | null = null;
  const shown = () => state.captions.find((c) => c.id === shownId);

  function settle(c: TeacherCaption) {
    handled.set(c.id, c.unclear);
    picked = null;
    renderRadar(true);
  }

  function pick(id: string) {
    picked = id;
    renderRadar(true);
  }

  /** Cells can be a few pixels wide in a long lesson, so a click also counts for a marked neighbour. */
  function pickNearest(e: MouseEvent) {
    const direct = (e.target as HTMLElement).closest<HTMLElement>(".tv-cell");
    if (e.detail === 0 && direct) return pick(direct.dataset.id!); // keyboard
    let best = direct;
    let bestDistance = direct?.classList.contains("tv-marked") ? 0 : 24;
    for (const cell of cells.values()) {
      if (!cell.classList.contains("tv-marked")) continue;
      const box = cell.getBoundingClientRect();
      const distance = Math.max(box.left - e.clientX, e.clientX - box.right, 0);
      if (distance < bestDistance) [best, bestDistance] = [cell, distance];
    }
    if (best) pick(best.dataset.id!);
  }

  /** The strip is one tab stop; arrow keys move inside it. */
  function moveInStrip(e: KeyboardEvent) {
    const all = [...cells.values()];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    all[Math.max(0, Math.min(to, all.length - 1))].focus();
  }

  function renderRadar(force = false) {
    const { captions, students } = state;
    // Do not swap the sentence under the teacher's finger.
    const before = shown();
    const held = !force && !!before && needsAttention(before) && hot.matches(":hover");
    if (!held) shownId = captions.some((c) => c.id === picked) ? picked : (hottest(captions, students, needsAttention)?.id ?? null);
    const current = shown();

    syncList(
      strip,
      cells,
      captions,
      (c) => {
        const cell = h("button", { class: "tv-cell", type: "button", tabindex: "-1", "data-id": c.id }, h("span", { class: "tv-fill" }));
        // Long sentences take more of the lesson, so they take more of the strip.
        cell.style.flexGrow = String(Math.max(3, Math.min(20, c.de.split(/\s+/).length)));
        return cell;
      },
      (el, c) => {
        const mark = markOf(c.unclear, students);
        el.classList.toggle("tv-marked", mark.kind !== "none");
        el.classList.toggle("tv-settled", mark.kind !== "none" && !needsAttention(c));
        el.classList.toggle("tv-shown", c.id === shownId);
        (el.firstElementChild as HTMLElement).style.blockSize = `${Math.round(fillOf(mark) * 100)}%`;
        el.setAttribute("aria-label", t().radarSentence(clock(c.at), markText(mark), c.de));
      },
      () => radarTitle,
    );
    const entry = cells.get(shownId ?? "") ?? [...cells.values()].at(-1);
    for (const cell of cells.values()) cell.tabIndex = cell === entry || cell === document.activeElement ? 0 : -1;

    // The room only keeps the last sentences, so "start" would be a lie in a long lesson.
    setText(axisStart, captions.length ? clock(captions[0].at) : "");
    axisNow.hidden = captions.length === 0;

    const anyMarked = captions.some((c) => c.unclear > 0);
    radarSmall.hidden = !(anyMarked && students < MIN_STUDENTS_FOR_NUMBERS);
    if (!current && hot.contains(document.activeElement)) radarTitle.focus();
    hot.hidden = !current;
    radarEmpty.hidden = !!current;
    setText(radarEmpty, anyMarked ? t().radarHandled : t().radarNone);
    if (current) {
      const mark = markOf(current.unclear, students);
      setText(hotCount, markText(mark));
      hot.classList.toggle("tv-hot-marked", mark.kind !== "none");
      setText(hotText, current.de);
    }
  }

  // ---- inbox ----
  const inboxTitle = h("h2", { class: "tv-title", tabindex: "-1" });
  const inboxList = h("ul", { class: "tv-items" });
  const inboxEmpty = h("p", { class: "tv-inbox-empty" });
  const announcer = h("div", { class: "visually-hidden", role: "status", "aria-live": "polite" });
  const speaks = speech && canSpeak();
  let aloud = speaks;
  const aloudIcon = h("span", { class: "tv-aloud-icon" });
  const aloudLabel = h("span");
  const aloudButton = h("button", { class: "btn tv-aloud", type: "button", onclick: () => setAloud(!aloud) }, aloudIcon, aloudLabel);
  label(aloudLabel, () => t().readAloud);
  const inbox = h("section", { class: "tv-inbox" }, h("div", { class: "tv-inbox-head" }, inboxTitle, speaks && aloudButton), inboxEmpty, inboxList, announcer);
  label(inboxTitle, () => t().inbox);
  label(inboxEmpty, () => t().inboxEmpty);

  function setAloud(on: boolean) {
    aloud = on;
    aloudButton.setAttribute("aria-pressed", String(on));
    aloudIcon.replaceChildren(icon(on ? "sound" : "mute"));
  }
  setAloud(aloud);

  const inboxNodes = new Map<string, HTMLElement>();
  /** What was there when the view opened is not news. */
  const known = new Set(state.inbox.map((i) => i.id));
  let lastArrival = -Infinity;

  function createItem(item: InboxItem) {
    const done = iconButton("btn tv-done", "check", (e) => {
      if (e.detail > 0 && performance.now() - lastArrival < MISCLICK_MS) return;
      room.dismiss(item.id);
    });
    return h(
      "li",
      { class: `tv-item tv-item-${item.kind}` },
      h("p", { class: "tv-item-kind" }, item.kind === "sign" && icon("hand"), h("span"), h("time", {}, clock(item.at))),
      h("p", { class: "tv-item-text" }),
      h("p", { class: "tv-item-sub" }),
      done.el,
    );
  }

  function updateItem(el: HTMLElement, item: InboxItem) {
    const kind = el.querySelector(".tv-item-kind > span")!;
    const text = el.querySelector<HTMLElement>(".tv-item-text")!;
    const sub = el.querySelector<HTMLElement>(".tv-item-sub")!;
    const done = el.querySelector(".tv-done")!;
    if (item.kind === "sign") {
      setText(kind, t().sign);
      setText(text, item.de);
      text.lang = "de";
      setText(sub, item.gloss);
      sub.lang = "de";
    } else {
      const { bcp47, dir } = LANG_INFO[item.lang];
      const translated = item.de !== null;
      setText(kind, t().question(t().langNames[item.lang]));
      setText(text, item.de ?? item.original);
      text.lang = translated ? "de" : bcp47;
      text.dir = translated ? "ltr" : dir;
      setText(sub, translated ? item.original : item.failed ? t().notTranslated : t().translating);
      sub.lang = translated ? bcp47 : ui;
      sub.dir = translated ? dir : "ltr";
      sub.hidden = item.de === item.original;
    }
    setText(done.querySelector("span")!, t().done);
    done.setAttribute("aria-label", t().doneLabel(text.textContent!));
  }

  function renderInbox() {
    // Newest on top: that is where the teacher looks when something flashes.
    const items = [...state.inbox].reverse().sort((a, b) => b.at - a.at);
    syncList(
      inboxList,
      inboxNodes,
      items,
      createItem,
      updateItem,
      (removed) => (removed.nextElementSibling ?? removed.previousElementSibling)?.querySelector<HTMLElement>(".tv-done") ?? inboxTitle,
    );
    inboxEmpty.hidden = items.length > 0;
    inbox.classList.toggle("tv-has-items", items.length > 0);
    const fresh = items.filter((i) => !known.has(i.id)).reverse();
    if (!fresh.length) return;
    lastArrival = performance.now();
    inboxList.scrollTop = 0;
    announcer.replaceChildren(
      ...fresh.map((i) => h("p", {}, i.kind === "sign" ? t().newSign(i.de) : t().newQuestion(i.de ?? i.original))),
    );
    for (const item of fresh) {
      known.add(item.id);
      if (item.kind !== "sign") continue;
      flash();
      if (aloud) readAloud(item.de);
    }
  }

  const frame = h("div", { class: "tv-frame", "aria-hidden": "true" });
  function flash() {
    frame.classList.remove("tv-flash");
    void frame.offsetWidth; // restarts the animation
    frame.classList.add("tv-flash");
  }

  // ---- microphone and typing (not in compact mode) ----
  let input: HTMLInputElement | undefined;
  let micState: RecognizerState = canRecognize() ? "idle" : "unsupported";
  let micWanted = false;
  /** Signs being read aloud right now. */
  let reading = 0;
  let local: LocalSpeech = "unavailable";
  let installing = false;
  let installFailed = false;

  const recognizer = createRecognizer({
    lang: TEACHER_SPEECH,
    continuous: true,
    onInterim: (text) => {
      if (!disposed) room.interim(text);
    },
    onFinal: (text) => {
      if (!disposed) say(text);
    },
    onState: (s) => {
      micState = s;
      if (s === "denied" || s === "error" || s === "unsupported") micWanted = false;
      if (!disposed) renderMic();
    },
  });

  /** The microphone would hear the loudspeaker and send the sign out as the teacher's words, so it pauses. */
  function readAloud(text: string) {
    reading++;
    recognizer.stop();
    speak(text, TEACHER_SPEECH, () => {
      reading--;
      if (disposed) return;
      if (!reading && micWanted) recognizer.start();
      renderMic();
    });
  }

  const mic = iconButton("tv-mic", "mic", () => {
    micWanted = !micWanted;
    if (!micWanted) recognizer.stop();
    else if (!reading) recognizer.start();
    renderMic();
  });
  const speechText = h("span");
  const speechInstall = h("button", { class: "tv-link", type: "button", onclick: () => void installSpeech() });
  const speechHint = h("p", { class: "tv-hint" }, h("span", { role: "status" }, speechText), " ", speechInstall);
  label(speechInstall, () => t().speechInstall);

  const translateHint = h("p", { class: "tv-hint", hidden: true });
  let translatedBy: keyof ReturnType<typeof t>["translatedBy"] | undefined;
  staticTexts.push(() => {
    translateHint.hidden = !translatedBy;
    setText(translateHint, translatedBy ? t().translatedBy[translatedBy] : "");
  });
  /** While the server cannot be asked the line stays away, because "stays here" could be wrong. */
  async function findTranslator() {
    const provider = await opts.cloud?.provider();
    if (disposed || !opts.cloud) return;
    if (provider === undefined) return void setTimeout(findTranslator, ASK_AGAIN_MS);
    translatedBy = provider ?? "device";
    paintAll();
  }

  function renderMic() {
    if (!full || !speech) return;
    const on = micWanted && !reading && micState === "listening";
    const text = !micWanted ? t().micStart : reading ? t().micPaused : on ? t().micListening : t().micStarting;
    setText(mic.label, text);
    mic.el.classList.toggle("tv-on", on);
    mic.el.disabled = micState === "unsupported";
    mic.el.setAttribute("aria-label", micWanted ? `${text}. ${t().micStop}` : text);
    const problem = { denied: t().micDenied, error: t().micError, unsupported: t().micUnsupported, idle: "", listening: "" }[micState];
    // While listening, what the recogniser really does counts, not what would be possible.
    const isLocal = micState === "listening" ? recognizer.onDevice : local === "ready";
    const where = isLocal ? t().speechLocal : t().speechCloud;
    speechHint.classList.toggle("tv-problem", problem !== "");
    setText(speechText, problem || (installing ? t().speechInstalling : installFailed ? `${t().speechInstallFailed} ${where}` : where));
    speechInstall.hidden = problem !== "" || installing || isLocal || local !== "download" || micWanted;
  }

  async function installSpeech() {
    installing = true;
    installFailed = false;
    mic.el.focus(); // the button that was clicked disappears
    renderMic();
    local = await installLocalSpeech(TEACHER_SPEECH);
    installing = false;
    installFailed = local !== "ready";
    if (!disposed) renderMic();
  }

  function createComposer() {
    const field = h("input", { class: "tv-input", type: "text", lang: "de", autocomplete: "off", enterkeyhint: "send", maxlength: "500" });
    input = field;
    const send = h("button", { class: "btn btn-primary", type: "submit" });
    label(send, () => t().send);
    ariaLabel(field, () => t().typeHere);
    staticTexts.push(() => (field.placeholder = t().typeHere));
    field.addEventListener("input", () => {
      if (!field.value) rephrasing = null;
    });
    const submit = (e: SubmitEvent) => {
      e.preventDefault();
      field.focus();
      const text = field.value.trim();
      if (!text) return;
      const original = state.captions.find((c) => c.id === rephrasing);
      rephrasing = null;
      if (original) settle(original);
      field.value = "";
      say(text);
    };
    if (speech)
      void localSpeech(TEACHER_SPEECH).then((s) => {
        local = s;
        if (!disposed) renderMic();
      });
    return h("section", { class: "tv-composer" }, speech && mic.el, h("form", { class: "tv-form", onsubmit: submit }, field, send), speech && speechHint, translateHint);
  }

  // ---- header, notices, dialogs ----
  const notices = opts.translator && createLangNotices(opts.translator, t);
  const statusNotice = h("p", { class: "tv-notice", role: "status", hidden: true });
  const translateNotice = h("p", { class: "tv-notice", role: "status", hidden: true });
  let lastError: TeacherState["translateError"] = null;
  const studentCount = h("b", { class: "tv-count" });
  const studentWord = h("span");
  const langList = createLangList();
  const dialogs: HTMLDialogElement[] = [];

  const dialog = (cls: string, ...children: Node[]) => {
    const el = h("dialog", { class: `tv-dialog ${cls}` }, ...children);
    el.addEventListener("click", (e) => {
      if (e.target === el) el.close(); // backdrop
    });
    dialogs.push(el);
    return el;
  };

  function createHeader() {
    const phonesCanJoin = opts.phonesCanJoin ?? true;
    const panel = createJoinPanel(room.state.code, opts.joinUrl, phonesCanJoin);
    const showJoin = () => (phonesCanJoin ? t().showQr : t().openStudent);
    staticTexts.push(() => panel.paint(t()));
    const close = iconButton("btn", "close", () => qrDialog.close());
    label(close.label, () => t().close);
    const qrDialog = dialog("tv-dialog-qr", close.el, panel.el);
    ariaLabel(qrDialog, showJoin);

    const endTitle = h("h2");
    const endText = h("p");
    const keep = h("button", { class: "btn", type: "button", onclick: () => endDialog.close() });
    const end = h("button", {
      class: "btn btn-primary",
      type: "button",
      onclick: () => {
        endDialog.close();
        room.end();
      },
    });
    const endDialog = dialog("tv-dialog-end", endTitle, endText, h("div", { class: "tv-dialog-actions" }, keep, end));
    ariaLabel(endDialog, () => t().endTitle);
    label(endTitle, () => t().endTitle);
    label(endText, () => t().endText);
    label(keep, () => t().keepTeaching);
    label(end, () => t().endLesson);

    const codeButton = h("button", { class: "tv-code", type: "button", onclick: () => qrDialog.showModal() }, h("span", {}, room.state.code), icon(phonesCanJoin ? "qr" : "phone"));
    ariaLabel(codeButton, () => `${t().roomCode} ${room.state.code.split("").join(" ")}. ${showJoin()}`);
    const uiButton = h("button", { class: "btn", type: "button", onclick: () => setUi(ui === "de" ? "en" : "de") });
    label(uiButton, () => t().otherUi);
    staticTexts.push(() => (uiButton.lang = ui === "de" ? "en" : "de"));
    const endButton = h("button", { class: "btn", type: "button", onclick: () => endDialog.showModal() });
    label(endButton, () => t().endLesson);

    return h(
      "header",
      { class: "tv-head" },
      codeButton,
      h("p", { class: "tv-students" }, studentCount, " ", studentWord),
      langList.el,
      h("div", { class: "tv-head-actions" }, uiButton, endButton),
    );
  }

  const endedTitle = h("h1", { tabindex: "-1" });
  const endedText = h("p");
  const newRoom = h("a", { class: "btn btn-primary", href: appUrl("teacher") });
  label(endedTitle, () => t().endedTitle);
  label(endedText, () => t().endedText);
  label(newRoom, () => t().newRoom);
  const ended = h("section", { class: "tv-ended paper", hidden: true }, endedTitle, endedText, full && newRoom);

  function setUi(next: Ui) {
    ui = next;
    opts.onUi?.(ui);
    paintAll();
  }

  function paintAll() {
    container.lang = ui;
    for (const paint of staticTexts) paint();
    render(state);
  }

  function showEnded() {
    if (!ended.hidden) return;
    micWanted = false;
    recognizer.stop();
    for (const d of dialogs) if (d.open) d.close();
    const hadFocus = view.contains(document.activeElement);
    view.hidden = true;
    ended.hidden = false;
    if (full || hadFocus) endedTitle.focus();
  }

  function render(next: TeacherState) {
    state = next;
    if (state.ended) return showEnded();
    renderCaptions();
    renderRadar();
    renderInbox();
    renderMic();
    setText(studentCount, String(state.students));
    setText(studentWord, t().studentsShort(state.students));
    langList.update(state.langs);

    const status = state.status === "lost" ? t().lost : state.status === "connecting" ? t().connecting : "";
    setText(statusNotice, status);
    statusNotice.hidden = !status;
    notices?.update(state.langs);
    if (state.translateError && state.translateError !== lastError) notices?.recheck();
    lastError = state.translateError;
    // The line of the language says it better, with the button that fixes it.
    const explained = state.translateError === "not_configured" && notices?.explains();
    const error = state.translateError && !explained ? t().translateError[state.translateError] : "";
    setText(translateNotice, error);
    translateNotice.hidden = !error;
  }

  const composer = full && createComposer();
  const header = full && createHeader();
  const view = h("div", { class: "tv-view paper" }, header, h("div", { class: "tv-notice-area" }, statusNotice, translateNotice, notices?.el), stage, radar, inbox, composer);
  const container = h("div", { class: full ? "tv tv-full" : "tv tv-compact" }, view, ended, ...dialogs, frame);
  root.append(container);
  paintAll();
  if (full) void findTranslator();
  const unsubscribe = room.subscribe(render);

  return () => {
    disposed = true;
    unsubscribe();
    sizes.disconnect();
    recognizer.stop();
    notices?.dispose();
    container.remove();
  };
}
