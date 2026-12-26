import { h } from "../shared/dom";
import { LANG_INFO, type Lang } from "../shared/langs";
import type { Caption, StudentState, TermHit } from "../shared/types";
import { icon } from "./icons";
import type { Strings } from "./strings";
import { highlightTerms, isolateLtr, setLang, setText } from "./text";

/** After this long without a translation we stop promising one. */
export const PENDING_MS = 8000;

export interface CaptionContext {
  s: Strings;
  lang: Lang;
  showGerman: boolean;
  findTerms: ((de: string, lang: Lang) => TermHit[]) | null;
  /** Reads a German term aloud; null if this browser cannot. */
  speakGerman: ((text: string) => void) | null;
  /** Scrolls something that just opened into view. */
  reveal(el: HTMLElement): void;
}

export interface CaptionList {
  el: HTMLOListElement;
  /** Polite live region, read once per finished sentence. */
  live: HTMLElement;
  update(state: StudentState, ctx: CaptionContext): void;
  newest(): HTMLElement | null;
  /** Forget reserved heights, e.g. after the text size changed. */
  relax(): void;
  destroy(): void;
}

let uid = 0;

export function createCaptionList(onUnclear: (id: string) => void): CaptionList {
  const el = h("ol", { class: "sv-list" });
  const live = h("div", { class: "visually-hidden", "aria-live": "polite" });
  const items = new Map<string, CaptionItem>();
  const announced = new Set<string>();
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: [StudentState, CaptionContext] | null = null;

  function update(state: StudentState, ctx: CaptionContext): void {
    last = [state, ctx];
    const now = Date.now();
    const keep = new Set(state.captions.map((c) => c.id));
    for (const [id, item] of items) {
      if (keep.has(id)) continue;
      item.el.remove();
      items.delete(id);
    }

    let nextTimeout = Infinity;
    state.captions.forEach((caption, i) => {
      let item = items.get(caption.id);
      if (!item) {
        item = new CaptionItem(caption.id, now, onUnclear);
        items.set(caption.id, item);
      }
      if (el.children[i] !== item.el) el.insertBefore(item.el, el.children[i] ?? null);
      const newest = i === state.captions.length - 1;
      const wait = item.firstSeen + PENDING_MS - now;
      if (newest && wait > 0 && !caption.t[ctx.lang]) nextTimeout = wait;
      item.update(caption, ctx, { newest, pending: newest && wait > 0, marked: state.unclear.has(caption.id), ended: state.ended });
    });

    clearTimeout(timer);
    if (nextTimeout < Infinity) timer = setTimeout(() => last && update(...last), nextTimeout + 20);
    announce(state.captions, ctx, now);
  }

  function announce(captions: Caption[], ctx: CaptionContext, now: number): void {
    if (!captions.length) return;
    // Late joiners get the whole lesson at once; only the current sentence is worth reading out.
    if (!started) for (const c of captions.slice(0, -1)) announced.add(c.id);
    started = true;
    const ready = captions.filter((c) => !announced.has(c.id) && (c.t[ctx.lang] || now - items.get(c.id)!.firstSeen >= PENDING_MS));
    if (!ready.length) return;
    for (const c of ready) announced.add(c.id);
    live.replaceChildren(
      ...ready.slice(-2).map((c) => {
        const text = c.t[ctx.lang];
        const p = h("p", {}, text ?? c.de);
        setLang(p, text ? ctx.lang : "de");
        return p;
      }),
    );
  }

  return {
    el,
    live,
    update,
    newest: () => el.lastElementChild as HTMLElement | null,
    relax: () => items.forEach((item) => item.relax()),
    destroy: () => clearTimeout(timer),
  };
}

interface ItemFlags {
  newest: boolean;
  pending: boolean;
  marked: boolean;
  ended: boolean;
}

/** One sentence. Its nodes stay the same for the whole lesson, only their content changes. */
class CaptionItem {
  readonly el: HTMLLIElement;
  private readonly words = h("div", { class: "sv-words" });
  private readonly ink = h("span", { class: "sv-ink" });
  private readonly main: HTMLParagraphElement;
  private readonly note = h("p", { class: "sv-note" });
  private readonly german = h("p", { class: "sv-german", lang: "de", dir: "ltr" });
  private readonly terms = h("div", { class: "sv-terms" });
  private readonly button: HTMLButtonElement;
  private readonly buttonLabel = h("span", { class: "sv-unclear-label" });
  private readonly buttonNote = h("span", { class: "sv-unclear-note" });
  private mainKey = "";
  private termsKey = "";
  private wasGerman = false;

  constructor(id: string, readonly firstSeen: number, onUnclear: (id: string) => void) {
    const textId = `sv-t${++uid}`;
    this.main = h("p", { class: "sv-main", id: textId }, h("span", { class: "sv-bar" }, this.ink));
    this.words.append(this.main, this.note, this.german);
    this.button = h(
      "button",
      { type: "button", class: "sv-unclear", "aria-pressed": "false", "aria-describedby": textId, onclick: () => onUnclear(id) },
      h("span", { class: "sv-unclear-icon" }, icon("unclear"), icon("check")),
      h("span", { class: "sv-unclear-text" }, this.buttonLabel, this.buttonNote),
    );
    this.el = h("li", { class: "sv-cap" }, this.words, this.terms, this.button);
  }

  update(caption: Caption, ctx: CaptionContext, flags: ItemFlags): void {
    const { s, lang } = ctx;
    const translated = caption.t[lang];
    const isGerman = !translated;

    // The translation replaces the German text in place: the block may grow, but it never shrinks.
    if (flags.newest && this.wasGerman && !isGerman) this.words.style.minBlockSize = `${this.words.offsetHeight}px`;
    if (!flags.newest) this.relax();
    this.wasGerman = isGerman;

    this.el.classList.toggle("is-newest", flags.newest);
    this.el.classList.toggle("is-marked", flags.marked);
    this.el.classList.toggle("is-german", isGerman);

    const hits = ctx.findTerms?.(caption.de, lang) ?? [];
    const text = translated ?? caption.de;
    const inText = lang === "de-simple" ? [...hits, ...(translated ? (ctx.findTerms?.(translated, lang) ?? []) : [])] : [];
    const mainKey = JSON.stringify([lang, text, isGerman, inText.map((t) => t.surface)]);
    if (mainKey !== this.mainKey) {
      this.mainKey = mainKey;
      setLang(this.main, isGerman ? "de" : lang);
      const nodes = inText.length ? highlightTerms(text, inText) : !isGerman && LANG_INFO[lang].dir === "rtl" ? isolateLtr(text) : [text];
      this.ink.replaceChildren(...nodes);
    }

    this.note.hidden = !isGerman;
    if (isGerman) {
      setLang(this.note, lang);
      setText(this.note, flags.pending ? s.pending : s.onlyGerman);
    }
    this.german.hidden = isGerman || !ctx.showGerman || caption.de === translated;
    setText(this.german, caption.de);

    this.renderTerms(uniqueTerms([...hits, ...inText]), ctx, flags.newest);

    this.button.hidden = flags.ended && !flags.marked;
    this.button.disabled = flags.ended;
    this.button.setAttribute("aria-pressed", String(flags.marked));
    setLang(this.button, lang);
    setText(this.buttonLabel, s.unclear);
    setText(this.buttonNote, flags.marked && !flags.ended ? s.unclearUndo : s.unclearAnon);
  }

  relax(): void {
    this.words.style.minBlockSize = "";
  }

  private renderTerms(terms: TermHit[], ctx: CaptionContext, newest: boolean): void {
    const easy = ctx.lang === "de-simple";
    // Easy German explains the words right away in the current sentence. Everywhere else a tap opens them.
    const open = easy && newest;
    const key = JSON.stringify([ctx.lang, terms, open, !!ctx.speakGerman]);
    if (key === this.termsKey) return;
    this.termsKey = key;
    this.terms.hidden = !terms.length;
    if (!terms.length) return this.terms.replaceChildren();

    const explain = h("div", { class: "sv-explain", id: `sv-e${++uid}`, hidden: true });
    if (open) {
      this.terms.replaceChildren(...terms.map((t) => h("div", { class: "sv-explain" }, ...explanation(t, ctx))));
      return;
    }
    const chips = terms.map((term) => {
      const chip = h(
        "button",
        { type: "button", class: "sv-chip", dir: LANG_INFO[ctx.lang].dir, "aria-expanded": "false", "aria-controls": explain.id },
        h("bdi", { lang: "de", dir: "ltr", class: "sv-chip-de" }, term.de),
        !easy && h("bdi", { lang: LANG_INFO[ctx.lang].bcp47, class: "sv-chip-own" }, term.translation),
      );
      chip.addEventListener("click", () => {
        const show = chip.getAttribute("aria-expanded") !== "true";
        for (const c of chips) c.setAttribute("aria-expanded", String(show && c === chip));
        explain.hidden = !show;
        explain.replaceChildren(...(show ? explanation(term, ctx) : []));
        if (show) ctx.reveal(explain);
      });
      return chip;
    });
    this.terms.replaceChildren(h("div", { class: "sv-chips" }, ...chips), explain);
  }
}

function explanation(term: TermHit, ctx: CaptionContext): Node[] {
  const { speakGerman } = ctx;
  const nodes: Node[] = [h("p", { lang: "de", dir: "ltr" }, ...withTerm(term))];
  if (speakGerman && ctx.lang !== "de-simple") {
    nodes.push(
      h("button", { type: "button", class: "sv-icon-btn", "aria-label": `${ctx.s.listen}: ${term.de}`, onclick: () => speakGerman(term.de) }, icon("speaker")),
    );
  }
  return nodes;
}

/** Most explanations contain the word itself. Only the others need it in front. */
function withTerm(term: TermHit): (Node | string)[] {
  const noun = term.de.replace(/^(der|die|das) /, "");
  const parts = highlightTerms(term.simple, [{ ...term, surface: noun }]);
  return parts.length > 1 ? parts : [h("b", {}, term.de), " ", term.simple];
}

function uniqueTerms(terms: TermHit[]): TermHit[] {
  const seen = new Set<string>();
  return terms.filter((t) => !seen.has(t.de) && seen.add(t.de));
}
