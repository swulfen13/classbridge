import "./landing.css";
import glossaryUrl from "../../data/glossary/glossary.json?url";
import { SENTENCES, SIGN } from "../demo/lesson";
import type { Page } from "../main";
import { h } from "../shared/dom";
import { LANG_INFO, type Lang } from "../shared/langs";
import { createCloud } from "../translate/cloud";

const SENTENCE = SENTENCES.common;
/** English first: most people who open this page read it. */
const SHOWN: Lang[] = ["en", "ar", "uk", "tr", "de-simple"];

const german = (text: string, className?: string) => h("span", { lang: "de", class: className }, text);
const bar = (who: string, ...text: (Node | string)[]) => h("span", { class: `ld-bar is-${who}` }, ...text);

/** One sentence as the teacher says it, and as five phones show it. */
function hero(): HTMLElement {
  return h(
    "figure",
    { class: "ld-screen" },
    h("figcaption", { class: "visually-hidden" }, "The teacher says one German sentence. Every phone shows it in another language."),
    h("div", {}, h("span", { class: "ld-lang" }, "The teacher says"), h("p", { class: "ld-said", lang: "de" }, bar("teacher", SENTENCE.de))),
    h(
      "ul",
      { class: "ld-read" },
      ...SHOWN.map((lang, i) => {
        const { bcp47, dir, en } = LANG_INFO[lang];
        const line = h(
          "li",
          { class: "ld-line" },
          h("span", { class: "ld-lang" }, en),
          h("p", { lang: bcp47, dir }, bar("reader", SENTENCE.t[lang])),
        );
        line.style.setProperty("--i", String(i));
        return line;
      }),
    ),
  );
}

const direction = (title: string, text: (Node | string)[], ...example: Node[]) =>
  h("li", { class: "ld-direction" }, h("div", {}, h("h3", {}, title), h("p", {}, ...text)), h("div", { class: "ld-example" }, ...example));

const step = (label: string, ...content: (Node | string)[]) => h("p", {}, h("span", { class: "ld-label" }, label), ...content);

const row = (what: string, ...where: (Node | string)[]) => h("tr", {}, h("th", { scope: "row" }, what), h("td", {}, ...where));

export const landingPage: Page = (root) => {
  let gone = false;
  /** What this very website does with a sentence, asked from its own server. */
  const now = h("span", { class: "ld-now" });

  const page = h(
    "div",
    { class: "ld" },
    h(
      "header",
      { class: "ld-hero on-ink" },
      h("p", { class: "ld-brand" }, "ClassBridge"),
      h(
        "div",
        { class: "ld-pitch" },
        h("h1", {}, "The teacher speaks German. Every student reads along."),
        h(
          "p",
          {},
          "Live captions on each student’s own phone, in their own language. Deaf students read easy German and answer with classroom signs. For classes with newly arrived students, inclusive classes, and teachers without an interpreter.",
        ),
        h(
          "div",
          { class: "ld-actions" },
          h("a", { class: "btn ld-main", href: "/demo#play" }, "Watch the demo lesson"),
          h("div", { class: "ld-more" }, h("a", { class: "btn", href: "/teacher" }, "Start a room"), h("a", { class: "btn", href: "/join" }, "Join with a code")),
        ),
        h("p", { class: "ld-small" }, "The demo takes 90 seconds. No login, microphone or camera."),
      ),
      hero(),
    ),
    h(
      "main",
      {},
      h(
        "section",
        { class: "ld-section" },
        h("h2", {}, "Everyone in the room can say something"),
        h(
          "ul",
          { class: "ld-directions" },
          direction(
            "The teacher to every student",
            ["The teacher speaks or types. Each phone shows the sentence in Arabic, Ukrainian, Turkish, Russian, Polish, Romanian, English or easy German. School terms carry a short explanation. Students join with a QR code or four digits and need no account."],
            step("Teacher says", bar("teacher", german(SENTENCES.parts.de))),
            step("Student taps a term", h("span", { class: "ld-term" }, h("b", { lang: "de" }, "der Nenner"), " denominator")),
          ),
          direction(
            "A signing student to the teacher",
            ["The phone’s camera compares a sign with recorded ones. If it matches, the teacher reads a German sentence and can hear it too. Words outside the list can be spelled with the finger alphabet, and every sentence can also be tapped."],
            step("Student signs", h("b", { class: "ld-gloss", lang: "de" }, SIGN.gloss)),
            step("Teacher reads", bar("sign", german(SIGN.de)), h("span", { class: "ld-aside" }, SIGN.en)),
          ),
          direction(
            "Every student to the teacher",
            ["Students ask in their own language and the teacher reads German. One tap says “I did not understand”. The teacher sees which sentence was hard, never who tapped. In a class of one or two, no number is shown."],
            step("Student asks", h("span", { lang: "uk" }, "Що таке знаменник?")),
            step("Teacher reads", bar("question", german("Was ist ein Nenner?")), h("span", { class: "ld-aside" }, "What is a denominator?")),
            step("Teacher sees", bar("unclear", "3 of 4"), h("span", { class: "ld-aside" }, "did not understand this sentence")),
          ),
        ),
      ),
      h(
        "section",
        { class: "ld-section ld-limits" },
        h("h2", {}, "What it cannot do"),
        h(
          "ul",
          {},
          h("li", {}, h("b", {}, "It does not translate German Sign Language."), " DGS is a full language with its own grammar, facial expression and use of space. ClassBridge knows a fixed list of single classroom signs plus the finger alphabet."),
          h("li", {}, h("b", {}, "Sign recognition starts empty."), " We are still collecting recordings. A sign is only recognised once it has been recorded; until then students tap the sentence."),
          h("li", {}, h("b", {}, "Translations are automatic and can be wrong."), " That is why the German sentence stays visible under the translation. The glossary was drafted with AI and has not been checked by native speakers yet."),
          h("li", {}, h("b", {}, "The teacher needs Chrome on a computer"), " for speech recognition and for translation without a cloud service. Easy German captions need the cloud service; without it these students read the original sentence with explained terms."),
        ),
      ),
      h(
        "section",
        { class: "ld-section" },
        h("h2", {}, "Where the words and pictures go"),
        h(
          "table",
          { class: "ld-data" },
          h(
            "tbody",
            {},
            row("Captions and questions", "ClassBridge stores none of them. They pass through a realtime service (Supabase) to the phones in the room and are gone when the pages are closed."),
            row("Camera picture", "Never leaves the device. The phone turns it into points of the hands and body, and only the recognised sentence is sent."),
            row("Voice", "Chrome turns the teacher’s speech into text and may send the audio to Google. If Chrome’s on-device speech pack is installed, the audio stays on the computer. The teacher’s screen says which one applies. The same is true for students who speak a question instead of typing it; the phone says so while it listens."),
            row("Translation", "Either by a cloud service (Claude by Anthropic), which then receives the sentence and up to three sentences before it, or by Chrome on the teacher’s computer, where the text stays.", now),
            row("Sign recordings", "If you record signs, the browser keeps points as numbers on your device, no pictures, until you delete them. Nothing is uploaded."),
          ),
        ),
      ),
    ),
    h(
      "footer",
      { class: "ld-foot on-ink" },
      h("a", { class: "ld-foot-main", href: "/demo#play" }, "Watch the demo lesson"),
      h("nav", { "aria-label": "More" }, h("a", { href: "/train" }, "Record and test signs"), h("a", { href: glossaryUrl }, "School glossary (JSON, CC BY 4.0)")),
    ),
  );

  root.replaceChildren(page);
  document.title = "ClassBridge: live captions for every student in class";
  document.documentElement.lang = "en";

  void createCloud()
    .configured()
    .then((cloud) => {
      if (!gone) now.textContent = cloud ? "On this website the cloud service is switched on and is asked first." : "On this website the cloud service is switched off, so Chrome does the work.";
    });

  return () => {
    gone = true;
    page.remove();
  };
};
