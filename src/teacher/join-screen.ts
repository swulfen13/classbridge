import "./teacher.css";
import { h } from "../shared/dom";
import type { TeacherRoom, Translator } from "../shared/types";
import { createJoinPanel, createLangList } from "./join-panel";
import { createLangNotices } from "./lang-notices";
import { STRINGS, type Ui } from "./strings";

export interface JoinScreenOptions {
  ui: Ui;
  joinUrl: string;
  translator: Translator;
  /** false = no realtime server configured, only tabs of this browser can join. */
  phonesCanJoin: boolean;
  onUi(ui: Ui): void;
  onStart(): void;
}

/** First thing on the projector: huge code and QR, who is in, one button. */
export function mountJoinScreen(root: HTMLElement, room: TeacherRoom, opts: JoinScreenOptions): () => void {
  let ui = opts.ui;
  const t = () => STRINGS[ui];
  const panel = createJoinPanel(room.state.code, opts.joinUrl);
  const langs = createLangList();
  const notices = createLangNotices(opts.translator, t);
  const status = h("p", { class: "tv-notice", role: "status" });
  let windows = 0;
  const student = h("button", {
    class: "btn tv-student",
    type: "button",
    hidden: opts.phonesCanJoin,
    onclick: () => {
      // Phone-sized and side by side, so the teacher's window stays visible.
      const left = Math.max(0, screen.availWidth - 410 * ((windows++ % 3) + 1));
      window.open(opts.joinUrl, "_blank", `popup,width=400,height=800,top=40,left=${left}`);
    },
  });
  const count = h("p", { class: "tv-lobby-count", role: "status" });
  const start = h("button", { class: "btn tv-start", type: "button", onclick: () => opts.onStart() });
  const uiButton = h("button", {
    class: "btn",
    type: "button",
    onclick: () => {
      ui = ui === "de" ? "en" : "de";
      opts.onUi(ui);
      paint();
    },
  });
  const container = h(
    "div",
    { class: opts.phonesCanJoin ? "tv tv-full" : "tv tv-full is-local" },
    h(
      "div",
      { class: "tv-lobby" },
      h("header", { class: "tv-lobby-head" }, h("h1", {}, "ClassBridge"), uiButton),
      h("div", { class: "tv-notice-area" }, status, notices.el),
      panel.el,
      student,
      h("div", { class: "tv-lobby-foot on-ink" }, count, langs.el, start),
    ),
  );

  function paint() {
    const { state } = room;
    const problem = !opts.phonesCanJoin
      ? t().thisBrowserOnly
      : state.status === "lost" ? t().lost : state.status === "connecting" ? t().connecting : "";
    const students = t().students(state.students);
    // Live regions repeat themselves when the same text is set again.
    if (status.textContent !== problem) status.textContent = problem;
    if (count.textContent !== students) count.textContent = students;
    status.hidden = !problem;
    panel.paint(t());
    langs.update(state.langs);
    notices.update(state.langs);
    student.textContent = t().openStudent;
    start.textContent = t().startLesson;
    uiButton.textContent = t().otherUi;
    uiButton.lang = ui === "de" ? "en" : "de";
    container.lang = ui;
  }

  root.append(container);
  const unsubscribe = room.subscribe(paint);
  return () => {
    unsubscribe();
    notices.dispose();
    container.remove();
  };
}
