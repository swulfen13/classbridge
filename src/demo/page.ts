import "./demo.css";
import { logo } from "../landing/site";
import type { Page } from "../main";
import { h } from "../shared/dom";
import { LANG_INFO, type Lang } from "../shared/langs";
import { canSpeak, speak } from "../speech/speak";
import { defaultDeps } from "../student/deps";
import { mountStudentView } from "../student/view";
import { mountTeacherView } from "../teacher/view";
import { classroomAt, createClassroom, scriptedTranslate, type Classroom } from "./classroom";
import { DURATION, PHONES, QUESTION, SENTENCES, SIGN, STEPS, TIMELINE, type Event, type Focus, type Note } from "./lesson";
import { createPlayer } from "./player";
import { signPanel } from "./sign-panel";
import { appUrl } from "../shared/url";

const START: Note = {
  title: "Watch a maths lesson in four languages",
  text: "One teacher, four phones, 90 seconds. You can pause at any time and use the phones yourself.",
};
const END: Note = {
  title: "The lesson is over. The screens still work.",
  text: "Tap a phone, ask a question, switch a language. Nothing from this lesson was stored.",
};
const NO_TRANSLATOR = "This demo has no translator, so typed questions stay in their own language. In a real room they arrive in German.";

const PLAY = "M7 4.5v15l12-7.5z";
const PAUSE = "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z";
const AGAIN = "M12 5a7 7 0 1 1-6.6 4.7M12 1.8V8L7.6 5z";
const glyph = (d: string, stroke = false) => {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", stroke ? "dm-glyph dm-glyph-line" : "dm-glyph");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
};
const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

export const demoPage: Page = (root) => {
  let gone = false;
  let room: Classroom | null = null;
  let unmountViews = () => {};
  /** Counts jumps, so that only the last of several quick ones counts. */
  let jump = 0;
  let building = true;
  let sound = false;
  let ended = false;
  let front: Focus = "teacher";
  /** On small screens the lesson chooses the screen until the juror does. */
  let followStory = true;
  let resumeWhenVisible = false;
  /** While the page is hidden the browser slows its timers down. With this clock no student counts as gone meanwhile. */
  let hiddenSince = document.hidden ? Date.now() : 0;
  let hiddenFor = 0;
  const activeNow = () => (hiddenSince || Date.now()) - hiddenFor;

  // ---------- top ----------

  const soundButton = h("button", { type: "button", class: "site-btn dm-sound", "aria-pressed": "false", "aria-label": "German speech", onclick: () => setSound(!sound) }, "Sound off");
  const top = h(
    "header",
    { class: "dm-top" },
    logo(),
    h("p", { class: "dm-honest" }, h("b", {}, "Scripted input, real app."), h("span", {}, " The words, translations and taps were written in advance. The rooms and all five screens are the app itself.")),
    canSpeak() && soundButton,
  );

  function setSound(on: boolean) {
    sound = on;
    soundButton.setAttribute("aria-pressed", String(on));
    soundButton.textContent = on ? "Sound on" : "Sound off";
    if (!on) hush();
  }
  const hush = () => globalThis.speechSynthesis?.cancel();

  // ---------- what is happening ----------

  const noteTitle = h("h1", {});
  const noteText = h("p", { class: "dm-note-text" });
  const noteBox = h("div", { "aria-live": "polite" }, noteTitle, noteText);
  const glossLabel = h("span", { class: "dm-gloss-label" });
  const glossText = h("span", { class: "dm-gloss-text" });
  const gloss = h("p", { class: "dm-gloss" }, glossLabel, " ", glossText);
  const start = h("button", { type: "button", class: "site-btn site-btn-main dm-start", onclick: () => play() }, glyph(PLAY), "Play the lesson");
  const nextSteps = h(
    "div",
    { class: "dm-next" },
    h("a", { class: "site-btn site-btn-main", href: appUrl("teacher") }, "Open your own room"),
    h("a", { class: "site-btn", href: appUrl("train") }, "Try the sign camera"),
    h("button", { type: "button", class: "site-btn", onclick: () => restart() }, "Watch again"),
  );
  const story = h("section", { class: "dm-story", "aria-label": "What is happening" }, noteBox, gloss, start, nextSteps);

  function showNote(note: Note) {
    if (noteTitle.textContent === note.title) return;
    noteTitle.textContent = note.title;
    noteText.textContent = note.text;
  }
  function showGloss(kind: "teacher" | "sign" | "question" | "hint" | null, text = "") {
    gloss.className = `dm-gloss${kind ? ` is-${kind}` : ""}`;
    glossLabel.textContent = { teacher: "The teacher said:", sign: "The student signed:", question: "The student asks:", hint: "" }[kind ?? "hint"];
    glossText.textContent = text;
  }

  // ---------- the five screens ----------

  const teacherHost = h("div", { class: "dm-teacher-screen" });
  const teacherPane = h("section", { class: "dm-pane dm-teacher", "aria-label": "The teacher’s screen" }, h("div", { class: "dm-pane-head" }, h("h2", {}, "Teacher’s screen")), teacherHost);
  const phones = PHONES.map(({ lang, deaf }, i) => {
    const name = h("h2", {});
    const swap = h("button", { type: "button", class: "dm-swap", onclick: () => swapLang(i) });
    const host = h("div", { class: "dm-phone-screen" });
    const pane = h("section", { class: "dm-pane dm-phone" }, h("div", { class: "dm-pane-head" }, name, swap), h("div", { class: "dm-frame" }, host));
    const tab = h("button", { type: "button", class: "dm-tab", onclick: () => choose(i) });
    return { home: lang as Lang, deaf, name, swap, host, pane, tab, lang: lang as Lang, sendSign: null as (() => void) | null, scriptedSign: false };
  });
  const teacherTab = h("button", { type: "button", class: "dm-tab", onclick: () => choose("teacher") }, "Teacher");
  const tabs = h("nav", { class: "dm-tabs", "aria-label": "Choose a screen" }, teacherTab, ...phones.map((p) => p.tab));
  const stage = h("div", { class: "dm-phones" }, ...phones.map((p) => p.pane));

  function choose(on: Focus) {
    followStory = false;
    show(on);
  }
  function show(on: Focus) {
    front = on;
    for (const [key, pane, tab] of [["teacher", teacherPane, teacherTab], ...phones.map((p, i) => [i, p.pane, p.tab] as const)] as const) {
      pane.classList.toggle("is-front", key === front);
      tab.setAttribute("aria-pressed", String(key === front));
    }
    // Between phone and desktop size the row of phones is wider than its place.
    if (on !== "teacher") stage.scrollTo?.({ left: phones[on]!.pane.offsetLeft - phones[0]!.pane.offsetLeft, behavior: "smooth" });
  }

  function swapLang(i: number) {
    const phone = phones[i]!;
    room?.students[i]!.setLang(phone.lang === "en" ? phone.home : "en");
  }
  function renderPhone(i: number, lang: Lang) {
    const phone = phones[i]!;
    phone.lang = lang;
    const name = LANG_INFO[lang].en;
    phone.name.textContent = phone.deaf ? "Deaf student" : name;
    phone.pane.setAttribute("aria-label", phone.deaf ? `Phone of a deaf student, ${name}` : `Phone in ${name}`);
    phone.tab.textContent = phone.deaf ? "Deaf" : name;
    phone.tab.setAttribute("aria-label", phone.deaf ? "Deaf student" : name);
    const other = lang === "en" ? LANG_INFO[phone.home].en : "English";
    phone.swap.textContent = `In ${other}`;
    phone.swap.setAttribute("aria-label", `Show this phone in ${other}`);
  }

  function mountViews(next: Classroom) {
    unmountViews();
    const cleanups = [mountTeacherView(teacherHost, next.teacher, { ui: "en", joinUrl: location.origin + appUrl("join"), compact: true, speech: false })];
    next.students.forEach((student, i) => {
      const phone = phones[i]!;
      phone.scriptedSign = false;
      cleanups.push(
        mountStudentView(phone.host, student, {
          compact: true,
          deps: {
            // No microphone in the demo. Hearing a German word is still possible, after a tap.
            speech: async () => ({ ...(await defaultDeps.speech()), canRecognize: () => false }),
            signCamera: async () => signPanel(() => phone.scriptedSign, (send) => {
              phone.sendSign = send;
              if (!send) phone.scriptedSign = false;
            }),
          },
        }),
        student.subscribe((state) => renderPhone(i, state.lang)),
      );
    });
    unmountViews = () => cleanups.forEach((fn) => fn());
  }

  // ---------- playing ----------

  const player = createPlayer({ onEvent, onChange: renderPlayer });

  /** Clicks in a phone for the student, without taking the keyboard focus away from the juror. */
  function press(i: number, selector: string): boolean {
    const button = phones[i]!.host.querySelector<HTMLElement>(selector);
    const focused = document.activeElement;
    button?.click();
    if (focused === document.body) (document.activeElement as HTMLElement | null)?.blur();
    else if (focused instanceof HTMLElement && focused !== document.activeElement) focused.focus({ preventScroll: true });
    return !!button;
  }
  const openPanel = (i: number) => phones[i]!.host.querySelector<HTMLElement>(".sv-in")?.dataset.panel ?? "";
  const field = (i: number) => phones[i]!.host.querySelector<HTMLTextAreaElement>("textarea");
  const questionOf = (i: number) => QUESTION.t[phones[i]!.lang];

  function onEvent(event: Event) {
    switch (event.do) {
      case "note":
        return showNote(event.note);
      case "focus":
        return followStory ? show(event.on) : undefined;
      case "voice":
        if (sound) {
          hush();
          speak(event.text, "de-DE");
        }
        return;
      case "openSign":
        phones[event.phone]!.scriptedSign = true;
        if (openPanel(event.phone) === "sign") press(event.phone, ".sv-act-sign");
        press(event.phone, ".sv-act-sign");
        return;
      case "openAsk":
        if (openPanel(event.phone) !== "ask") press(event.phone, ".sv-act-ask");
        return;
      case "type": {
        const input = field(event.phone);
        if (!input) return;
        const text = questionOf(event.phone);
        input.value = text.slice(0, Math.ceil(text.length * event.share));
        input.dispatchEvent(new globalThis.Event("input", { bubbles: true }));
        return;
      }
      case "closePanel":
        press(event.phone, `.sv-panel:not([hidden]) .sv-panel-head button`);
        return;
      case "sign": {
        const send = phones[event.phone]!.sendSign;
        if (send) send();
        else void room?.apply(event);
        showGloss("sign", SIGN.en);
        if (sound) speak(SIGN.de, "de-DE");
        return;
      }
      case "ask":
        if (openPanel(event.phone) === "ask" && field(event.phone)?.value === questionOf(event.phone)) press(event.phone, ".sv-send");
        else void room?.apply(event);
        showGloss("question", QUESTION.t.en);
        return;
      case "say":
        void room?.apply(event);
        showGloss("teacher", SENTENCES[event.sentence].t.en);
        return;
      default:
        void room?.apply(event);
    }
  }

  /** The texts around the screens as they are at this moment of the lesson. */
  function restoreStory(position: number) {
    showGloss(null);
    let on: Focus = "teacher";
    for (const event of TIMELINE) {
      if (event.at > position) break;
      if (event.do === "note") showNote(event.note);
      if (event.do === "focus") on = event.on;
      if (event.do === "say") showGloss("teacher", SENTENCES[event.sentence].t.en);
      if (event.do === "sign") showGloss("sign", SIGN.en);
      if (event.do === "ask") showGloss("question", QUESTION.t.en);
    }
    show(on);
  }

  async function goTo(position: number, thenPlay: boolean) {
    const mine = ++jump;
    building = true;
    ended = false;
    followStory = true;
    player.pause();
    player.seek(position);
    hush();
    // Phones the juror switched stay switched.
    const langs = room ? room.students.map((s) => s.state.lang) : PHONES.map((p) => p.lang);
    let instant = true;
    const translate = scriptedTranslate({
      delay: () => (instant ? 0 : 650),
      onUnknown: () => showGloss("hint", NO_TRANSLATOR),
    });
    const next = await classroomAt(position, () => createClassroom({ langs, translate, now: activeNow }), () => gone || mine !== jump);
    instant = false;
    if (!next) return;
    mountViews(next);
    room?.close();
    room = next;
    building = false;
    if (thenPlay) {
      restoreStory(position);
      if (document.hidden) resumeWhenVisible = true;
      else player.play();
    }
    renderPlayer();
  }

  const restart = () => void goTo(0, true);
  function play() {
    if (player.position >= DURATION) return restart();
    if (building) return;
    followStory = true;
    player.play();
  }
  function pause() {
    player.pause();
    hush();
  }
  const toggle = () => (player.playing ? pause() : play());

  // ---------- controls ----------

  const toggleLabel = h("span");
  const toggleButton = h("button", { type: "button", class: "site-btn site-btn-main dm-toggle", onclick: toggle });
  const restartButton = h("button", { type: "button", class: "site-btn dm-restart", "aria-label": "Restart", title: "Restart", onclick: restart }, glyph(AGAIN, true));
  const time = h("span", { class: "dm-time" });
  const status = h("p", { class: "dm-status" });
  const steps = STEPS.map((step, i) => {
    const end = STEPS[i + 1]?.at ?? DURATION;
    const fill = h("i", { "aria-hidden": "true" });
    const button = h("button", { type: "button", class: "dm-step", onclick: () => void goTo(step.at, true) }, h("span", { class: "dm-track", "aria-hidden": "true" }, fill), h("span", { class: "dm-step-label" }, step.label));
    const item = h("li", {}, button);
    item.style.flexGrow = String((end - step.at) / 1000);
    return { ...step, end, fill, button, item };
  });
  const stepList = h("ol", { class: "dm-steps", "aria-label": "Jump to a moment" }, ...steps.map((x) => x.item));
  const controls = h("footer", { class: "dm-player" }, h("div", { class: "dm-buttons" }, toggleButton, restartButton), stepList, h("div", { class: "dm-info" }, time, status));

  let shownToggle = "";
  function renderPlayer() {
    const { position, playing } = player;
    const atEnd = position >= DURATION;
    if (atEnd && !ended && !building) {
      ended = true;
      showNote(END);
      showGloss(null);
    }
    const fresh = position === 0 && !playing;
    const label = playing ? "Pause" : atEnd ? "Play again" : "Play";
    if (label !== shownToggle) {
      shownToggle = label;
      toggleLabel.textContent = label;
      toggleButton.replaceChildren(glyph(playing ? PAUSE : PLAY), toggleLabel);
    }
    page.classList.toggle("is-paused", !playing);
    const text = `${clock(position)} / ${clock(DURATION)}`;
    if (time.textContent !== text) time.textContent = text;
    const hint = playing || building || fresh || atEnd ? "" : "Paused. The phones still work: tap one.";
    if (status.textContent !== hint) status.textContent = hint;
    start.hidden = !fresh || building;
    nextSteps.hidden = !atEnd;
    gloss.hidden = fresh || (atEnd && !gloss.classList.contains("is-hint"));
    for (const step of steps) {
      const share = Math.max(0, Math.min(1, (position - step.at) / (step.end - step.at)));
      step.fill.style.transform = `scaleX(${share.toFixed(3)})`;
      const now = !fresh && position >= step.at && (position < step.end || step.end === DURATION);
      step.button.classList.toggle("is-now", now);
      if (now) step.button.setAttribute("aria-current", "step");
      else step.button.removeAttribute("aria-current");
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    const free = target === document.body;
    if (e.key === " " && free) {
      e.preventDefault();
      toggle();
    }
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (free || controls.contains(target))) {
      e.preventDefault();
      const now = steps.filter((step) => player.position >= step.at).length - 1;
      const to = steps[Math.max(0, Math.min(steps.length - 1, now + (e.key === "ArrowLeft" ? -1 : 1)))]!;
      if (controls.contains(target) && target.classList.contains("dm-step")) to.button.focus();
      void goTo(to.at, true);
    }
  }
  function onVisibility() {
    if (document.hidden) {
      hiddenSince = Date.now();
      resumeWhenVisible = player.playing;
      pause();
      return;
    }
    if (hiddenSince) hiddenFor += Date.now() - hiddenSince;
    hiddenSince = 0;
    if (resumeWhenVisible && !building) player.play();
    resumeWhenVisible = false;
  }

  const page = h("div", { class: "site paper dm" }, top, h("main", { class: "dm-main" }, story, tabs, teacherPane, stage), controls);
  root.replaceChildren(page);
  document.title = "Demo lesson | ClassBridge";
  document.documentElement.lang = "en";
  document.addEventListener("keydown", onKey);
  document.addEventListener("visibilitychange", onVisibility);
  phones.forEach((p, i) => renderPhone(i, p.lang));
  show(front);
  showNote(START);
  showGloss(null);
  renderPlayer();
  void goTo(0, location.hash === "#play");

  return () => {
    if (gone) return;
    gone = true;
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("visibilitychange", onVisibility);
    player.close();
    hush();
    unmountViews();
    room?.close();
    page.remove();
  };
};
