import { h } from "../shared/dom";
import { LANG_INFO, LANGS, type Lang } from "../shared/langs";
import { icon } from "./icons";
import { EASY_GERMAN_NOTE } from "./strings";

/** Each language in its own script. No flags: a flag is a country, not a language. */
export function languageList(opts: { first?: Lang; current?: Lang; onPick(lang: Lang): void }): HTMLElement {
  const order = opts.first ? [opts.first, ...LANGS.filter((l) => l !== opts.first)] : LANGS;
  return h(
    "ul",
    { class: "sv-langs" },
    ...order.map((lang) => {
      const info = LANG_INFO[lang];
      const current = lang === opts.current;
      return h(
        "li",
        {},
        h(
          "button",
          { type: "button", class: "sv-lang", lang: info.bcp47, dir: info.dir, "data-lang": lang, "aria-current": current && "true", onclick: () => opts.onPick(lang) },
          h("span", { class: "sv-lang-name" }, info.self),
          lang === "de-simple" && h("span", { class: "sv-lang-note" }, EASY_GERMAN_NOTE),
          current && icon("check"),
        ),
      );
    }),
  );
}
