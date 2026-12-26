import { h } from "../shared/dom";
import { phrase } from "../signs/strings";
import { SIGNS } from "../signs/vocab";
import type { MountSignCamera } from "../student/deps";
import { SIGN } from "./lesson";

const TAPPABLE = ["WIEDERHOLEN", "LANGSAM", "FRAGE", "HILFE"];

/**
 * Stands in for the sign camera, because the demo must work without a camera. It says so, and what it sends goes
 * the same way as a recognised sign. `scripted` = the lesson is about to sign here; otherwise the juror opened it.
 */
export function signPanel(scripted: () => boolean, onReady: (send: (() => void) | null) => void): MountSignCamera {
  return (root, { ui, onSign }) => {
    const body = scripted()
      ? [
          h("p", { class: "dm-signing" }, h("span", {}, "Student signs"), h("b", { lang: "de" }, SIGN.gloss), h("i", { "aria-hidden": "true" })),
          h("p", { class: "dm-sign-note" }, "Scripted. No camera runs in this demo."),
        ]
      : [
          h("p", { class: "dm-sign-note" }, "No camera runs in this demo. Tap what the student signs:"),
          h(
            "div",
            { class: "dm-sign-list" },
            ...SIGNS.filter((s) => TAPPABLE.includes(s.gloss)).map((s) =>
              h("button", { type: "button", class: "sv-btn", lang: "", onclick: () => onSign({ gloss: s.gloss, de: s.de }) }, phrase(s.gloss, ui)),
            ),
          ),
        ];
    const el = h("div", { class: "dm-sign", lang: "en", dir: "ltr" }, ...body);
    root.append(el);
    onReady(() => onSign({ gloss: SIGN.gloss, de: SIGN.de }));
    return () => {
      onReady(null);
      el.remove();
    };
  };
}
