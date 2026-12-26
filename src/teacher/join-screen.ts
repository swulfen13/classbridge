import "../landing/site.css";
import "./teacher.css";
import { logo } from "../landing/site";
import { h } from "../shared/dom";
import { LANG_INFO, LANGS, type Lang } from "../shared/langs";
import type { TeacherRoom, Translator } from "../shared/types";
import { STRINGS as STUDENT } from "../student/strings";
import { createJoinPanel, createLangList } from "./join-panel";
import { createLangNotices } from "./lang-notices";
import { STRINGS, type Ui } from "./strings";

export interface JoinScreenOptions {
  ui: Ui;
  joinUrl: string;
  translator: Translator;
  /** false = no realtime server configured, only windows of this browser can join. */
  phonesCanJoin: boolean;
  onUi(ui: Ui): void;
  onStart(): void;
}

const SEATS = 3;

/**
 * Three empty places next to the code. Whoever joins turns up there as a phone with the name of the language.
 * Only a picture: the same is written below for everybody.
 */
function createSeats() {
  const places = Array.from({ length: SEATS }, () => h("li", { class: "tv-seat" }));
  const seated: Lang[] = [];
  return {
    el: h("ul", { class: "tv-seats", "aria-hidden": "true" }, ...places),
    update(langs: Partial<Record<Lang, number>>) {
      for (const lang of LANGS) {
        for (let n = seated.filter((l) => l === lang).length; n > (langs[lang] ?? 0); n--) seated.splice(seated.lastIndexOf(lang), 1);
        for (let n = seated.filter((l) => l === lang).length; n < (langs[lang] ?? 0); n++) seated.push(lang);
      }
      places.forEach((place, i) => {
        const lang = seated[i];
        if ((place.dataset.lang ?? "") === (lang ?? "")) return;
        if (!lang) {
          delete place.dataset.lang;
          return place.replaceChildren();
        }
        place.dataset.lang = lang;
        const { bcp47, dir, self } = LANG_INFO[lang];
        place.replaceChildren(h("div", { class: "tv-seat-phone", lang: bcp47, dir }, h("p", {}, self), h("i"), h("i"), h("i"), h("b", {}, STUDENT[lang].waitTitle)));
      });
    },
  };
}

/** First thing on the projector: the code in huge squares, the way in, who is here, one button. */
export function mountJoinScreen(root: HTMLElement, room: TeacherRoom, opts: JoinScreenOptions): () => void {
  let ui = opts.ui;
  const t = () => STRINGS[ui];
  const panel = createJoinPanel(room.state.code, opts.joinUrl, opts.phonesCanJoin);
  const seats = opts.phonesCanJoin ? undefined : createSeats();
  if (seats) panel.el.append(seats.el);
  const langs = createLangList();
  const notices = createLangNotices(opts.translator, t);
  const status = h("p", { class: "tv-notice", role: "status" });
  const count = h("p", { class: "tv-lobby-count", role: "status" });
  const start = h("button", { class: "site-btn tv-start", type: "button", onclick: () => opts.onStart() });
  const uiButton = h("button", {
    class: "site-link tv-ui",
    type: "button",
    onclick: () => {
      ui = ui === "de" ? "en" : "de";
      opts.onUi(ui);
      paint();
    },
  });
  const container = h(
    "div",
    { class: "tv tv-full site paper" },
    h(
      "div",
      { class: "tv-lobby" },
      h("header", { class: "tv-lobby-head" }, logo(), uiButton),
      h("div", { class: "tv-notice-area" }, status, notices.el),
      panel.el,
      h("div", { class: "tv-lobby-foot" }, count, langs.el, start),
    ),
  );

  function paint() {
    const { state } = room;
    const problem = !opts.phonesCanJoin ? "" : state.status === "lost" ? t().lost : state.status === "connecting" ? t().connecting : "";
    const students = t().students(state.students);
    // Live regions repeat themselves when the same text is set again.
    if (status.textContent !== problem) status.textContent = problem;
    if (count.textContent !== students) count.textContent = students;
    status.hidden = !problem;
    panel.paint(t(), state.students);
    seats?.update(state.langs);
    langs.update(state.langs);
    notices.update(state.langs);
    start.textContent = t().startLesson;
    // With student windows there is a first step. With phones the class sees for itself who is still missing.
    start.classList.toggle("site-btn-main", opts.phonesCanJoin || state.students > 0);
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
