import { h } from "../shared/dom";
import { LANGS, type Lang } from "../shared/langs";
import type { LangSupport, Translator } from "../shared/types";
import type { Strings } from "./strings";

interface Row {
  el: HTMLElement;
  text: HTMLElement;
  button: HTMLButtonElement;
  hide: HTMLButtonElement;
  bar: HTMLProgressElement;
  support: LangSupport;
  progress: number | null;
  /** A download ran and Chrome still wants another click. */
  tried: boolean;
  hidden: boolean;
}

/** One line per language in the room that cannot be translated yet, with the way out. */
export function createLangNotices(translator: Translator, t: () => Strings) {
  const el = h("ul", { class: "tv-notices" });
  const rows = new Map<Lang, Row>();
  let disposed = false;

  const paint = (lang: Lang, row: Row) => {
    const name = t().langNames[lang];
    const loading = row.progress !== null;
    row.el.hidden = row.hidden || row.support === "ready";
    row.text.textContent = loading
      ? t().packLoading(name, Math.round(row.progress! * 100))
      : row.support === "download"
        ? row.tried ? t().packAgain(name) : t().packMissing(name)
        : lang === "de-simple" ? t().simpleUnavailable : t().packUnavailable(name);
    row.button.textContent = t().packDownload;
    row.button.setAttribute("aria-label", t().packDownloadLabel(name));
    row.button.hidden = loading || row.support !== "download";
    row.hide.textContent = t().hide;
    row.hide.hidden = loading || row.support !== "unavailable";
    row.bar.hidden = !loading;
    row.bar.value = row.progress ?? 0;
    row.bar.setAttribute("aria-label", name);
  };

  const add = (lang: Lang) => {
    const row: Row = {
      el: h("li", { class: "tv-notice", hidden: true }),
      text: h("span"),
      button: h("button", { class: "btn", type: "button" }),
      hide: h("button", { class: "tv-link", type: "button" }),
      bar: h("progress", { max: 1 }),
      support: "ready",
      progress: null,
      tried: false,
      hidden: false,
    };
    row.el.append(row.text, row.button, row.hide, row.bar);
    rows.set(lang, row);
    // Keep the order of the language list, whoever joins first.
    const next = LANGS.slice(LANGS.indexOf(lang) + 1).find((l) => rows.has(l));
    el.insertBefore(row.el, next ? rows.get(next)!.el : null);
    row.hide.addEventListener("click", () => {
      row.hidden = true;
      paint(lang, row);
    });
    row.button.addEventListener("click", async () => {
      row.progress = 0;
      paint(lang, row);
      try {
        row.support = await translator.download(lang, (p) => {
          row.progress = p;
          if (!disposed) paint(lang, row);
        });
      } catch {
        // Support stays "download", so the button comes back.
      }
      row.progress = null;
      row.tried = true;
      if (!disposed) paint(lang, row);
    });
    return row;
  };

  const check = async (lang: Lang, row: Row) => {
    const support = await translator.support(lang).catch((): LangSupport => "unavailable");
    if (disposed || row.progress !== null) return;
    row.support = support;
    paint(lang, row);
  };

  return {
    el,
    /** Some language already explains why it is not translated. */
    explains: () => [...rows.values()].some((row) => row.support !== "ready"),
    /** Adds languages that joined. Known ones are only repainted. */
    update(langs: Partial<Record<Lang, number>>) {
      for (const lang of LANGS) {
        const present = (langs[lang] ?? 0) > 0;
        const row = rows.get(lang);
        if (present && !row) void check(lang, add(lang));
        else if (!present && row && row.progress === null) {
          row.el.remove();
          rows.delete(lang);
        } else if (row) paint(lang, row);
      }
    },
    /** After a translation error a language may have changed. */
    recheck() {
      for (const [lang, row] of rows) void check(lang, row);
    },
    dispose() {
      disposed = true;
    },
  };
}
