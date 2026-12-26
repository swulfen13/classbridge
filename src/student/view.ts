import "./student.css";
import { h } from "../shared/dom";
import { LANG_INFO, type Lang } from "../shared/langs";
import type { StudentRoom, StudentState } from "../shared/types";
import type { Recognizer } from "../speech/recognize";
import { createCaptionList } from "./captions";
import { defaultDeps, type FindTerms, type Speech, type StudentDeps } from "./deps";
import { icon, type IconName } from "./icons";
import { languageList } from "./picker";
import { STRINGS, type Strings } from "./strings";
import { setLang, setText } from "./text";

export const MAX_QUESTION = 300;
/** No sentence after this long: maybe the code is wrong. We cannot know, so we only suggest checking it. */
const NO_ANSWER_MS = 12_000;
/** Close enough to the newest sentence to keep following it. */
const FOLLOW_PX = 56;
const ZOOM = [1, 1.25, 1.5, 2];

export interface StudentViewOptions {
  /** Inside a phone frame on the demo page, next to other phones: never grabs the focus or scrolls the page. */
  compact?: boolean;
  /** Offer the sign camera. Default true. */
  camera?: boolean;
  onLeave?(): void;
  deps?: Partial<StudentDeps>;
}

type Panel = "ask" | "sign" | "view" | "lang";

let uid = 0;

export function mountStudentView(root: HTMLElement, room: StudentRoom, opts: StudentViewOptions = {}): () => void {
  const deps: StudentDeps = { ...defaultDeps, ...opts.deps };
  const id = `sv${++uid}`;
  const cleanups: (() => void)[] = [];

  let state: StudentState = room.state;
  let s: Strings = STRINGS[state.lang];
  let panel: Panel | null = null;
  let opener: HTMLElement | null = null;
  let zoom = 0;
  /** null = not chosen: German is shown to language learners, but not under easy German. */
  let germanChoice: boolean | null = null;
  let findTerms: FindTerms | null = null;
  let speech: Speech | null = null;
  let following = true;
  let quiet = false;
  let gone = false;

  // ---------- building blocks ----------

  const labels: ((s: Strings) => void)[] = [];
  /** A text node of the UI that follows the chosen language. */
  function label(key: keyof Strings, className?: string): HTMLSpanElement {
    const el = h("span", { class: className });
    labels.push((s) => setText(el, s[key]));
    return el;
  }
  function ariaLabel<T extends Element>(el: T, key: keyof Strings): T {
    labels.push((s) => el.setAttribute("aria-label", s[key]));
    return el;
  }
  const iconButton = (name: IconName, key: keyof Strings, onclick: () => void, className = "") =>
    ariaLabel(h("button", { type: "button", class: `sv-icon-btn ${className}`, onclick }, icon(name)), key);
  const button = (className: string, name: IconName | null, key: keyof Strings, onclick: () => void) =>
    h("button", { type: "button", class: className, onclick }, name && icon(name), label(key));

  // ---------- header ----------

  const langName = h("span", { class: "sv-lang-now" });
  const langButton = h("button", { type: "button", class: "sv-pill", "aria-expanded": "false", onclick: () => toggle("lang", langButton) }, icon("globe"), langName);
  const viewButton = ariaLabel(
    h("button", { type: "button", class: "sv-icon-btn sv-aa", "aria-expanded": "false", onclick: () => toggle("view", viewButton) }, h("span", { "aria-hidden": "true" }, "Aa")),
    "view",
  );
  const header = h(
    "header",
    { class: "sv-head" },
    langButton,
    viewButton,
    opts.onLeave && iconButton("leave", "leave", () => opts.onLeave?.(), "sv-flip"),
  );
  const banner = h("p", { class: "sv-banner", role: "status", hidden: true });

  // ---------- captions ----------

  const captions = createCaptionList((captionId) => room.toggleUnclear(captionId));
  const emptyTitle = h("p", { class: "sv-empty-title" });
  const emptyText = h("p", { class: "sv-empty-text" });
  const changeCode = opts.onLeave && button("sv-btn", null, "changeCode", () => opts.onLeave?.());
  const empty = h("div", { class: "sv-empty", role: "status" }, h("span", { class: "sv-lines", "aria-hidden": "true" }, h("i"), h("i"), h("i")), emptyTitle, emptyText);
  if (changeCode) empty.append(changeCode);

  const scroller = ariaLabel(h("section", { class: "sv-scroll", tabindex: "0" }, empty, captions.el), "captions");
  const newestButton = button("sv-newest", "down", "toNewest", () => {
    following = true;
    follow(true);
    if (!opts.compact) scroller.focus({ preventScroll: true });
  });
  const stage = h("div", { class: "sv-stage" }, scroller, newestButton);
  const interimText = h("span", { lang: "de", dir: "ltr" });
  const interim = h("div", { class: "sv-interim", "aria-hidden": "true", dir: "ltr" }, interimText);

  /** Bottom of the lesson, or the first line of the newest sentence if that sentence is taller than the screen. */
  function target(): number {
    const end = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const newest = captions.newest();
    return newest ? Math.min(end, Math.max(0, newest.offsetTop - 8)) : end;
  }
  function renderAway(): void {
    newestButton.hidden = following;
    view.classList.toggle("is-away", !following);
  }
  /** Without `force` it only ever scrolls down, so nobody is pulled back while reading the end of a long sentence. */
  function follow(force = false): void {
    if (following && (force || scroller.scrollTop < target())) scroller.scrollTop = target();
    renderAway();
  }
  scroller.addEventListener("scroll", () => {
    following = scroller.scrollTop >= target() - FOLLOW_PX;
    renderAway();
  });
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => follow());
    observer.observe(scroller);
    observer.observe(captions.el);
    cleanups.push(() => observer.disconnect());
  }

  /** Own arithmetic instead of scrollIntoView, which would also scroll the page around a phone frame. */
  function reveal(el: HTMLElement): void {
    const button = captions.newest()?.querySelector(".sv-unclear");
    const covered = button ? button.getBoundingClientRect().height + 24 : 0;
    const hidden = el.getBoundingClientRect().bottom - (scroller.getBoundingClientRect().bottom - covered);
    if (hidden > 0) scroller.scrollTop += hidden;
  }

  // ---------- ask ----------

  const field = h("textarea", { class: "sv-field", id: `${id}-q`, rows: "2", maxlength: MAX_QUESTION, enterkeyhint: "send", autocomplete: "off" });
  const count = h("span", { class: "sv-count", "aria-hidden": "true", dir: "ltr" });
  const askStatus = h("p", { class: "sv-status", role: "status" });
  const micLabel = h("span");
  const mic = h("button", { type: "button", class: "sv-btn sv-mic", "aria-pressed": "false", hidden: true, onclick: () => (recognizer ? stopMic() : startMic()) }, icon("mic"), icon("stop"), micLabel);
  const micNote = h("p", { class: "sv-hint", hidden: true }, label("micNote"));
  const send = button("sv-btn sv-send", null, "send", submit);
  const sentList = h("ul", { class: "sv-sent" });
  const sentBox = h("div", { hidden: true }, h("h3", { class: "sv-sub" }, label("mine")), sentList);
  let waitingFor: { text: string; known: Set<string> } | null = null;
  let statusKey: "sent" | "notSent" | "micBlocked" | "micFailed" | "listening" | null = null;
  let recognizer: Recognizer | null = null;

  field.addEventListener("input", () => {
    if (statusKey !== "listening") statusKey = null;
    renderAsk();
  });
  field.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    submit();
  });

  const online = () => state.status === "open" && !state.ended;

  function submit(): void {
    stopMic();
    const text = field.value.trim();
    if (!text) return field.focus();
    if (!online()) {
      statusKey = "notSent";
      return renderAsk();
    }
    waitingFor = { text, known: new Set(state.sent.map((x) => x.id)) };
    room.ask(text);
    // Some rooms answer at once, others through subscribe.
    state = room.state;
    settleQuestion();
    renderAsk();
  }

  /** The field is only emptied once the question is in the list of sent ones. */
  function settleQuestion(): void {
    if (!waitingFor || !state.sent.some((x) => x.kind === "question" && !waitingFor!.known.has(x.id))) return;
    if (field.value.trim() === waitingFor.text) field.value = "";
    waitingFor = null;
    statusKey = "sent";
  }

  function startMic(): void {
    if (!speech || recognizer) return;
    const typed = field.value.trim();
    let spoken = "";
    const put = (text: string) => {
      field.value = [typed, spoken, text].filter(Boolean).join(" ").slice(0, MAX_QUESTION);
      field.scrollTop = field.scrollHeight;
      renderAsk();
    };
    const own: Recognizer = speech.createRecognizer({
      lang: LANG_INFO[state.lang].bcp47,
      continuous: false,
      onInterim: (text) => recognizer === own && put(text),
      onFinal: (text) => {
        if (gone || (recognizer && recognizer !== own)) return;
        spoken = [spoken, text].filter(Boolean).join(" ");
        put("");
      },
      onState: (micState) => {
        if (gone || recognizer !== own) return;
        if (micState === "listening") statusKey = "listening";
        else {
          recognizer = null;
          statusKey = micState === "denied" ? "micBlocked" : micState === "idle" ? null : "micFailed";
        }
        renderAsk();
      },
    });
    recognizer = own;
    own.start();
    renderAsk();
  }

  function stopMic(): void {
    const running = recognizer;
    recognizer = null;
    if (statusKey === "listening") statusKey = null;
    running?.stop();
    renderAsk();
  }

  function renderAsk(): void {
    setText(askStatus, statusKey ? s[statusKey] : "");
    askStatus.classList.toggle("is-sent", statusKey === "sent");
    setText(count, `${field.value.length} / ${MAX_QUESTION}`);
    mic.hidden = !speech?.canRecognize();
    mic.setAttribute("aria-pressed", String(!!recognizer));
    setText(micLabel, recognizer ? s.stop : s.speak);
    micNote.hidden = !recognizer || recognizer.onDevice;
    renderSent();
  }

  const sentNodes = new Map<string, HTMLElement>();
  function renderSent(): void {
    for (const item of state.sent) {
      if (sentNodes.has(item.id)) continue;
      const text = h("span", { dir: "auto", lang: item.kind === "sign" && "de" }, item.text);
      const li = h("li", { class: `sv-sent-item is-${item.kind}` }, icon(item.kind === "sign" ? "hand" : "check"), text);
      sentNodes.set(item.id, li);
      sentList.prepend(li);
    }
    sentBox.hidden = !state.sent.length;
  }

  // ---------- sign ----------

  const cameraRoot = h("div", { class: "sv-camera" });
  const saw = h("p", { class: "sv-saw", role: "status", hidden: true });
  let unmountCamera: (() => void) | null = null;
  let lastSign: { de: string; sent: boolean } | null = null;
  let cameraFailed = false;

  async function openCamera(): Promise<void> {
    lastSign = null;
    cameraFailed = false;
    renderSaw();
    try {
      const mount = await deps.signCamera();
      if (gone || panel !== "sign" || unmountCamera) return;
      unmountCamera = mount(cameraRoot, {
        ui: state.lang,
        onSign: (sign) => {
          const sent = online();
          if (sent) room.sign(sign);
          lastSign = { de: sign.de, sent };
          renderSaw();
        },
        onClose: () => close(),
      });
    } catch (err) {
      console.error(err);
      cameraFailed = true;
      if (!gone) renderSaw();
    }
  }
  function closeCamera(): void {
    unmountCamera?.();
    unmountCamera = null;
    cameraRoot.replaceChildren();
  }
  function renderSaw(): void {
    saw.hidden = !lastSign && !cameraFailed;
    saw.classList.toggle("is-problem", cameraFailed || lastSign?.sent === false);
    if (cameraFailed) saw.replaceChildren(s.signError);
    else if (lastSign?.sent === false) saw.replaceChildren(s.signNotSent);
    else if (lastSign) saw.replaceChildren(h("span", {}, s.signSaw), " ", h("bdi", { class: "sv-saw-text", lang: "de", dir: "ltr" }, lastSign.de));
  }

  // ---------- view settings and language ----------

  const zoomBars = h("span", { class: "sv-zoom", role: "img" });
  const smaller = button("sv-btn", null, "smaller", () => setZoom(zoom - 1));
  const bigger = button("sv-btn", null, "bigger", () => setZoom(zoom + 1));
  function setZoom(next: number): void {
    zoom = Math.min(ZOOM.length - 1, Math.max(0, next));
    view.style.setProperty("--sv-zoom", String(ZOOM[zoom]));
    captions.relax();
    renderView();
    follow(true);
  }
  const germanSwitch = h("button", { type: "button", class: "sv-switch", role: "switch", onclick: () => {
    germanChoice = !showGerman();
    captions.relax();
    render();
  } }, label("showGerman"), h("span", { class: "sv-knob", "aria-hidden": "true" }));
  const showGerman = () => germanChoice ?? state.lang !== "de-simple";
  function renderView(): void {
    // aria-disabled instead of disabled: the button must not drop the focus at the end of the scale.
    smaller.setAttribute("aria-disabled", String(zoom === 0));
    bigger.setAttribute("aria-disabled", String(zoom === ZOOM.length - 1));
    zoomBars.replaceChildren(...ZOOM.map((_, i) => h("i", { class: i <= zoom && "is-on" })));
    zoomBars.setAttribute("aria-label", `${Math.round(ZOOM[zoom] * 100)} %`);
    germanSwitch.setAttribute("aria-checked", String(showGerman()));
  }
  const langRoot = h("div");
  function renderLangs(): void {
    langRoot.replaceChildren(
      languageList({
        current: state.lang,
        onPick: (lang) => {
          room.setLang(lang);
          captions.relax();
          close();
        },
      }),
    );
  }

  // ---------- panels ----------

  function sheet(name: Panel, title: Node, ...body: Node[]): HTMLElement {
    const titleId = `${id}-${name}`;
    return h(
      "section",
      { class: `sv-panel sv-panel-${name}`, "aria-labelledby": titleId, tabindex: "-1", hidden: true },
      h("div", { class: "sv-panel-head" }, h("h2", { id: titleId }, title), iconButton("close", "close", () => close())),
      h("div", { class: "sv-panel-body" }, ...body),
    );
  }
  const askTitle = h("label", { for: `${id}-q` }, label("askTitle"));
  const panels: Record<Panel, HTMLElement> = {
    ask: sheet("ask", askTitle, h("div", { class: "sv-fieldbox" }, field, count), askStatus, h("div", { class: "sv-row" }, mic, send), micNote, sentBox),
    sign: sheet("sign", label("signTitle"), cameraRoot, saw),
    view: sheet("view", label("view"), h("div", { class: "sv-size" }, label("textSize", "sv-sub"), zoomBars, h("div", { class: "sv-row" }, smaller, bigger)), germanSwitch),
    lang: sheet("lang", label("language"), langRoot),
  };

  function toggle(next: Panel, from: HTMLElement): void {
    if (panel === next) return close();
    show(next);
    opener = from;
    if (next === "ask" && !opts.compact) field.focus();
    else panels[next].focus({ preventScroll: true });
  }
  function show(next: Panel | null): void {
    if (panel === "ask" && next !== "ask") stopMic();
    if (panel === "sign" && next !== "sign") closeCamera();
    panel = next;
    if (next === "lang") renderLangs();
    if (next === "ask" && statusKey === "sent") statusKey = null;
    if (next === "sign") void openCamera();
    renderPanels();
    renderAsk();
    follow();
  }
  function close(): void {
    if (!panel) return;
    const hadFocus = view.contains(document.activeElement);
    show(null);
    if (hadFocus) opener?.focus({ preventScroll: true });
    opener = null;
  }
  function renderPanels(): void {
    for (const [name, el] of Object.entries(panels)) el.hidden = name !== panel;
    langButton.setAttribute("aria-expanded", String(panel === "lang"));
    viewButton.setAttribute("aria-expanded", String(panel === "view"));
    view.dataset.panel = panel ?? "";
    dock.hidden = state.ended || panel !== null;
    endBox.hidden = !state.ended || panel !== null;
    interim.hidden = state.ended;
  }

  // ---------- dock ----------

  const askButton = button("sv-act sv-act-ask", "ask", "ask", () => toggle("ask", askButton));
  const signButton = button("sv-act sv-act-sign", "hand", "sign", () => toggle("sign", signButton));
  const dock = h("nav", { class: "sv-dock" }, askButton, opts.camera !== false && signButton);
  const endBox = h(
    "div",
    { class: "sv-end", role: "status", hidden: true },
    h("p", { class: "sv-end-title" }, label("ended")),
    h("p", {}, label("endedText")),
    opts.onLeave && button("sv-btn", null, "leave", () => opts.onLeave?.()),
  );

  const view = h(
    "div",
    { class: "sv-in on-ink" },
    header,
    banner,
    stage,
    interim,
    panels.view,
    panels.lang,
    panels.ask,
    panels.sign,
    dock,
    endBox,
    captions.live,
  );
  view.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !panel) return;
    e.stopPropagation();
    close();
  });
  const outer = h("div", { class: opts.compact ? "sv sv-compact" : "sv" }, view);

  // ---------- render ----------

  let shownLang: Lang | null = null;
  let shownNewest: string | undefined;
  function render(): void {
    s = STRINGS[state.lang];
    if (shownLang !== state.lang) {
      shownLang = state.lang;
      setLang(view, state.lang);
      for (const apply of labels) apply(s);
      setText(langName, LANG_INFO[state.lang].self);
      field.placeholder = s.askPlaceholder;
      field.lang = LANG_INFO[state.lang].bcp47;
      field.dir = "auto";
      captions.relax();
      renderSaw();
    }
    if (state.ended && panel && panel !== "view" && panel !== "lang") show(null);

    const lost = state.status === "lost" || state.status === "closed";
    const any = state.captions.length > 0;
    banner.hidden = state.ended || !any || state.status === "open";
    setText(banner, banner.hidden ? "" : lost ? s.lost : s.connecting);
    empty.hidden = any || state.ended;
    setText(emptyTitle, lost ? s.lost : state.status === "open" ? s.waitTitle : s.connecting);
    setText(emptyText, quiet && state.status === "open" ? s.noAnswer : s.waitText);
    if (changeCode) changeCode.hidden = !quiet;

    settleQuestion();
    captions.update(state, {
      s,
      lang: state.lang,
      showGerman: showGerman(),
      findTerms,
      speakGerman: speech?.canSpeak() ? (text) => speech?.speak(text, "de-DE") : null,
      reveal,
    });
    setText(interimText, state.interim);
    renderPanels();
    renderAsk();
    renderView();
    const newestId = state.captions.at(-1)?.id;
    follow(newestId !== shownNewest);
    shownNewest = newestId;
  }

  root.append(outer);
  cleanups.push(
    room.subscribe((next) => {
      state = next;
      render();
    }),
  );
  render();

  const quietTimer = setTimeout(() => {
    quiet = true;
    render();
  }, NO_ANSWER_MS);

  const extra = <T>(load: () => Promise<T>, use: (value: T) => void) =>
    void load().then(
      (value) => {
        if (gone) return;
        use(value);
        render();
      },
      (err) => console.warn("Optional part of the student view is missing", err),
    );
  extra(deps.glossary, (value) => (findTerms = value));
  extra(deps.speech, (value) => (speech = value));

  return () => {
    if (gone) return;
    gone = true;
    clearTimeout(quietTimer);
    recognizer?.stop();
    closeCamera();
    captions.destroy();
    for (const fn of cleanups) fn();
    outer.remove();
  };
}
