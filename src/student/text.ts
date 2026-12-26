import { h } from "../shared/dom";
import { LANG_INFO, type Lang } from "../shared/langs";
import type { TermHit } from "../shared/types";

const WORD = "[\\p{Script=Latin}\\d]+(?:[.,'’-][\\p{Script=Latin}\\d]+)*";
/** German words, numbers and formulas inside Arabic: "der Bruch", "3 + 4 = 7". */
const LTR_RUN = new RegExp(`${WORD}(?:(?:\\s*[+\\-−·×*/=:^<>÷]\\s*| )${WORD})*`, "gu");
const HAS_LETTER = /\p{Script=Latin}/u;

/** Isolates left-to-right runs, so the maths on the phone reads like the maths on the board. */
export function isolateLtr(text: string): (Node | string)[] {
  const out: (Node | string)[] = [];
  let last = 0;
  for (const m of text.matchAll(LTR_RUN)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h("bdi", { dir: "ltr", lang: HAS_LETTER.test(m[0]) && "de" }, m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Marks the school terms in an easy-German sentence. Whole words only: "Bruch" is not in "Bruchrechnung". */
export function highlightTerms(text: string, terms: TermHit[]): (Node | string)[] {
  const forms = terms
    .map((t) => t.surface)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!forms.length) return [text];
  const parts = text.split(new RegExp(`(?<![\\p{L}\\p{N}-])(${forms.join("|")})(?![\\p{L}\\p{N}-])`, "u"));
  // split() with one group puts the matches at the odd places.
  return parts.map((part, i) => (i % 2 ? h("b", { class: "sv-term" }, part) : part)).filter((part) => part !== "");
}

export function setLang(el: HTMLElement, lang: Lang | "de"): void {
  el.lang = lang === "de" ? "de" : LANG_INFO[lang].bcp47;
  el.dir = lang === "de" ? "ltr" : LANG_INFO[lang].dir;
}

/** Text of the UI language, readable by itself wherever it is put. */
export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
