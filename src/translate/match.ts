/** Finds glossary terms in a German sentence. Pure, shared by the browser and the server function. */
import type { Lang } from "../shared/langs";
import type { TermHit } from "../shared/types";

export type GlossaryLang = Exclude<Lang, "de-simple">;

/** One entry of data/glossary/glossary.json. The schema is explained in data/glossary/README.md. */
export interface GlossaryEntry {
  id: string;
  subject: string;
  /** Dictionary form with article. */
  de: string;
  /** Every spelling that counts as this term. Matched exactly, upper and lower case included. */
  forms: string[];
  simple: string;
  example: string;
  t: Record<GlossaryLang, string>;
  /** Other terms schools use. Only the evaluation reads them. */
  alt?: Partial<Record<GlossaryLang, string[]>>;
  review: string;
}

export interface EntryHit {
  surface: string;
  entry: GlossaryEntry;
}

const MAX_HITS = 4;

interface Index {
  pattern: RegExp;
  byForm: Map<string, GlossaryEntry>;
}
const indexes = new WeakMap<readonly GlossaryEntry[], Index>();

function indexOf(entries: readonly GlossaryEntry[]): Index {
  let index = indexes.get(entries);
  if (!index) {
    const byForm = new Map(entries.flatMap((entry) => entry.forms.map((form) => [form.normalize("NFC"), entry] as const)));
    // Longest first, so "gemeinsamer Nenner" wins over "Nenner".
    const forms = [...byForm.keys()]
      .sort((a, b) => b.length - a.length)
      .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"));
    // Letters, digits and hyphens on either side mean a longer word: "Bruch" is not in "Bruchrechnung".
    const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}-])(?:${forms.join("|")})(?![\\p{L}\\p{M}\\p{N}-])`, "gu");
    indexes.set(entries, (index = { pattern, byForm }));
  }
  return index;
}

/** The first few terms in the sentence, each entry once. */
export function matchEntries(entries: readonly GlossaryEntry[], de: string): EntryHit[] {
  if (!entries.length) return [];
  const { pattern, byForm } = indexOf(entries);
  const hits: EntryHit[] = [];
  for (const [surface] of de.normalize("NFC").matchAll(pattern)) {
    const entry = byForm.get(surface.replace(/\s+/g, " "));
    if (!entry || hits.some((hit) => hit.entry === entry)) continue;
    hits.push({ surface, entry });
    if (hits.length === MAX_HITS) break;
  }
  return hits;
}

export function matchTerms(entries: readonly GlossaryEntry[], de: string, lang: Lang): TermHit[] {
  return matchEntries(entries, de).map(({ surface, entry }) => ({
    surface,
    de: entry.de,
    translation: lang === "de-simple" ? entry.de : entry.t[lang],
    simple: entry.simple,
  }));
}
