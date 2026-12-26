import "./landing.css";
import { realtimeMode } from "../bus/index";
import glossaryUrl from "../../data/glossary/glossary.json?url";
import type { Page } from "../main";
import { h } from "../shared/dom";
import type { Scene } from "./scenes";
import { drawing, logo } from "./site";
import { appUrl } from "../shared/url";

const screen = () => h("div", { class: "dev-screen" });
const device = (kind: "laptop" | "phone", className: string, on: HTMLElement) => h("div", { class: `dev-${kind} ${className}` }, on);
/** A picture made of live views: nothing in it can be focused, and screen readers get one sentence instead. */
const picture = (className: string, alt: string, ...devices: Node[]) =>
  h("div", { class: className }, h("p", { class: "visually-hidden" }, alt), h("div", { class: "ld-inert", inert: true, "aria-hidden": "true" }, ...devices));

/** One sentence per line, where there is room. */
const title = (...lines: string[]) => h("h2", {}, ...lines.map((line) => h("span", {}, line)));
const demoButton = () => h("a", { class: "site-btn site-btn-main", href: appUrl("demo#play") }, "Watch the demo lesson");

function ruled() {
  const lines = drawing("0 0 1000 14", "ld-ruled", "M2 4.5 997 2.5", "M5 12 992 10.5");
  lines.setAttribute("preserveAspectRatio", "none");
  return lines;
}

export const landingPage: Page = (root) => {
  let gone = false;
  const scenes: Scene[] = [];
  const observers: IntersectionObserver[] = [];

  const hero = { laptop: screen(), phones: [screen(), screen(), screen()] };
  const sign = { phone: screen(), teacher: screen() };
  const unclear = { phone: screen(), radar: h("div", { class: "ld-radar" }) };
  const question = { phone: screen(), teacher: h("div", { class: "ld-asked" }) };
  const count = h("p", { class: "visually-hidden", role: "status" });

  const heroSection = h(
    "section",
    { class: "ld-hero paper" },
    logo(),
    h(
      "h1",
      {},
      "The teacher speaks German. ",
      // Ruled twice, the way German pupils mark the result of a calculation.
      h("span", { class: "ld-result" }, "Every student reads along.", ruled()),
    ),
    h(
      "div",
      { class: "ld-pitch" },
      h("p", {}, "Live captions on every phone, in the student’s own language, and deaf students can answer in signs."),
      h("div", { class: "ld-actions" }, demoButton(), h("a", { class: "site-btn", href: appUrl("teacher") }, "Start a room"), h("a", { class: "site-link", href: appUrl("join") }, "Join with a code")),
    ),
    picture(
      "ld-stage",
      "The teacher’s laptop shows a German sentence. Three phones show the same sentence in Arabic, Ukrainian and easy German.",
      device("laptop", "ld-laptop", hero.laptop),
      ...hero.phones.map((on, i) => device("phone", `ld-phone ld-phone-${i + 1}`, on)),
    ),
  );
  const signSection = h(
    "section",
    { class: "ld-cover ld-sign" },
    h("div", { class: "ld-words" }, title("A deaf student signs. ", "The teacher reads it."), h("p", {}, "The phone’s camera recognises classroom signs. The picture stays on the phone.")),
    picture(
      "ld-scene",
      "The student’s phone says what the teacher sees. The teacher’s screen shows the sign as a German sentence: “Bitte wiederholen.”, please repeat.",
      device("phone", "ld-sign-phone", sign.phone),
      drawing("0 0 200 110", "ld-arrow", "M6 92C44 30 108 10 186 38", "M156 12l32 27-36 21"),
      device("laptop", "ld-sign-screen", sign.teacher),
    ),
  );
  const unclearSection = h(
    "section",
    { class: "ld-cover ld-unclear" },
    h("div", { class: "ld-words" }, title("Lost? One tap. ", "Nobody sees who."), h("p", {}, "The teacher sees at which sentence the class got lost. Try it: tap the pink button.")),
    device("phone", "ld-tap", unclear.phone),
    picture("ld-strip", "The teacher’s screen shows the lesson as a strip. The sentence that was hard stands out.", unclear.radar),
    count,
  );
  const questionSection = h(
    "section",
    { class: "ld-cover ld-question" },
    picture(
      "ld-scene",
      "A phone with a question in Ukrainian. The teacher reads it in German: “Kann man auch 8 als gemeinsamen Nenner nehmen?”, can we also use 8 as the common denominator?",
      device("phone", "ld-ask-phone", question.phone),
      question.teacher,
    ),
    h("div", { class: "ld-words" }, title("Asked in Ukrainian. ", "Read in German."), h("p", {}, "Students ask in the language they think in.")),
  );
  const limits = h(
    "section",
    { class: "ld-limits paper" },
    h("h2", {}, "What it cannot do"),
    h("div", {}, h(
      "ul",
      {},
      h("li", {}, "It does not translate German Sign Language, only a fixed list of classroom signs and the finger alphabet."),
      h("li", {}, "Sign recognition still waits for its first recordings."),
      h("li", {}, "Translations are made by AI and can be wrong."),
      realtimeMode() === "this-browser" && h("li", {}, "This demo website has no server, so a room connects windows of one browser, not phones."),
    ), demoButton()),
  );
  const page = h(
    "div",
    { class: "site ld" },
    h("main", {}, heroSection, signSection, unclearSection, questionSection, limits),
    h(
      "footer",
      { class: "site-foot paper" },
      logo(),
      h("a", { class: "site-link", href: appUrl("privacy") }, "Privacy"),
      h("a", { class: "site-link", href: appUrl("train") }, "Record signs"),
      h("a", { class: "site-link", href: glossaryUrl }, "School glossary"),
    ),
  );

  root.replaceChildren(page);
  document.title = "ClassBridge: live captions for every student in class";
  document.documentElement.lang = "en";

  /** Plays only what somebody can see. With reduced motion the finished picture stays as it is. */
  function run(scene: Scene, where: Element) {
    if (gone) return scene.close();
    scenes.push(scene);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || typeof IntersectionObserver === "undefined") return;
    let seen = false;
    const update = () => (seen && !document.hidden ? scene.play() : scene.pause());
    const observer = new IntersectionObserver(([entry]) => {
      seen = entry!.isIntersecting;
      update();
    }, { threshold: 0.2 });
    observer.observe(where);
    observers.push(observer);
    document.addEventListener("visibilitychange", update);
    cleanups.push(() => document.removeEventListener("visibilitychange", update));
  }
  const cleanups: (() => void)[] = [];

  async function mount() {
    const { heroScene, signScene, unclearScene, questionScene } = await import("./scenes");
    const all: [Element, () => Promise<Scene>][] = [
      [heroSection, () => heroScene(hero.laptop, hero.phones)],
      [signSection, () => signScene(sign.phone, sign.teacher)],
      [unclearSection, () => unclearScene(unclear.phone, unclear.radar, (n, of) => {
        const text = `The teacher sees: ${n} of ${of} did not understand this sentence.`;
        if (count.textContent !== text) count.textContent = text;
      })],
      [questionSection, () => questionScene(question.phone, question.teacher)],
    ];
    for (const [where, open] of all) {
      if (gone) return;
      run(await open(), where);
    }
  }
  // The text is painted first; the places of the devices are already reserved.
  const start = setTimeout(() => void mount().catch((err) => console.error(err)), 30);

  return () => {
    if (gone) return;
    gone = true;
    clearTimeout(start);
    for (const observer of observers) observer.disconnect();
    for (const fn of cleanups) fn();
    for (const scene of scenes) scene.close();
    page.remove();
  };
};
