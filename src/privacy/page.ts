import "./privacy.css";
import { realtimeMode } from "../bus/index";
import { drawing, logo } from "../landing/site";
import type { Page } from "../main";
import { h } from "../shared/dom";
import { createCloud, type CloudProvider } from "../translate/cloud";
import { appUrl } from "../shared/url";

/** What this very website does with a sentence, asked from its own server. */
const NOW: Record<CloudProvider | "none", string> = {
  gemini: "On this website: Google Gemini.",
  claude: "On this website: Anthropic Claude.",
  none: "On this website: no cloud service, Chrome does the work.",
};

const row = (what: string, short: string, ...more: (Node | string)[]) =>
  h("tr", {}, h("th", { scope: "row" }, what), h("td", {}, h("b", {}, short), h("p", {}, ...more)));

const rows = (caption: string, ...content: Node[]) => h("table", { class: "pv-table" }, h("caption", {}, caption), h("tbody", {}, ...content));

export const privacyPage: Page = (root) => {
  let gone = false;
  const now = h("span", { class: "pv-now", role: "status" });

  const page = h(
    "div",
    { class: "site pv" },
    h("header", { class: "pv-head paper" }, logo(), h("h1", {}, "Where your words and pictures go"), h("p", {}, "No account, no tracking. ClassBridge stores nothing from your lesson.")),
    h(
      "main",
      {},
      rows(
        "In the lesson",
        row("Captions and questions", "Not stored.", realtimeMode() === "supabase" ? "They pass through a realtime service (Supabase) to the phones in the room. When the pages are closed, they are gone." : "This website has no server. The words only pass between windows of your own browser. When the pages are closed, they are gone."),
        row("“I did not understand”", "Anonymous for the teacher.", "The teacher sees which sentence was hard, never who tapped. In a class of one or two, no number is shown."),
        row("Camera picture", "Never leaves the device.", "The phone turns the picture into points of the hands and body. Only the recognised sentence is sent. The hand tracking (Google MediaPipe) runs in the browser, and its usage statistics are blocked."),
        row("Voice", "May go to Google.", "Chrome turns speech into text and may send the audio to Google. If Chrome’s on-device speech pack is installed, the audio stays on the computer. The teacher’s screen says which one applies. The same is true for students who speak a question instead of typing it."),
        row("Translation", "Made by AI.", "If this website has a key, a cloud service (Google Gemini or Anthropic Claude) receives the sentence and up to three sentences before it. Otherwise Chrome translates on the teacher’s computer, and the text stays there. ", now),
        row("Sign recordings", "Stay in your browser.", "If you record signs, your device keeps points as numbers, no pictures, until you delete them. Nothing is uploaded."),
      ),
      rows(
        "Limits",
        row("Sign language", "Not a translator for German Sign Language.", "DGS is a full language with its own grammar, facial expression and use of space. ClassBridge knows a fixed list of single classroom signs and the finger alphabet."),
        row("Sign recognition", "Starts empty.", "We are still collecting recordings. A sign is only recognised once it has been recorded. Until then students tap the sentence."),
        row("Translations", "Can be wrong.", "That is why the German sentence can stay visible under the translation. The school glossary was drafted with AI and has not been checked by native speakers yet."),
        row("Browser", "The teacher needs Chrome on a computer.", "It does the speech recognition, and the translation if there is no cloud service. Easy German needs the cloud service. Without it these students read the original sentence with explained terms."),
      ),
    ),
    h(
      "footer",
      { class: "site-foot" },
      h("a", { class: "site-link", href: appUrl() }, backArrow(), "Back to the start page"),
    ),
  );

  root.replaceChildren(page);
  document.title = "Privacy | ClassBridge";
  document.documentElement.lang = "en";

  void createCloud()
    .provider()
    .then((provider) => {
      // undefined = the server did not answer, so we do not claim anything.
      if (!gone && provider !== undefined) now.textContent = NOW[provider ?? "none"];
    });

  return () => {
    gone = true;
    page.remove();
  };
};

function backArrow() {
  const arrow = drawing("0 0 24 24", "pv-back", "M20 12H4M11 5l-7 7 7 7");
  arrow.setAttribute("stroke-width", "2.5");
  return arrow;
}
