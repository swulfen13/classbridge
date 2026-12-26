/** Languages a student can read. "de-simple" is short, easy German for deaf and hard-of-hearing students. */
export const LANGS = ["ar", "uk", "tr", "ru", "pl", "ro", "en", "de-simple"] as const;
export type Lang = (typeof LANGS)[number];
/** What the translator accepts on either side: everything above plus the teacher's plain German. */
export type AnyLang = Lang | "de";

export interface LangInfo {
  /** Name in the language itself, for the picker. */
  self: string;
  en: string;
  dir: "ltr" | "rtl";
  /** For speech recognition, speech output and the HTML lang attribute. */
  bcp47: string;
}

export const LANG_INFO: Record<Lang, LangInfo> = {
  ar: { self: "العربية", en: "Arabic", dir: "rtl", bcp47: "ar-SY" },
  uk: { self: "Українська", en: "Ukrainian", dir: "ltr", bcp47: "uk-UA" },
  tr: { self: "Türkçe", en: "Turkish", dir: "ltr", bcp47: "tr-TR" },
  ru: { self: "Русский", en: "Russian", dir: "ltr", bcp47: "ru-RU" },
  pl: { self: "Polski", en: "Polish", dir: "ltr", bcp47: "pl-PL" },
  ro: { self: "Română", en: "Romanian", dir: "ltr", bcp47: "ro-RO" },
  en: { self: "English", en: "English", dir: "ltr", bcp47: "en-GB" },
  "de-simple": { self: "Einfaches Deutsch", en: "Easy German", dir: "ltr", bcp47: "de-DE" },
};

export const isLang = (x: unknown): x is Lang => LANGS.includes(x as Lang);
