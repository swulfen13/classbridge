import type { Lang } from "../shared/langs";
import type { TermHit } from "../shared/types";
import { matchTerms, type GlossaryEntry } from "./match";

export { matchTerms, type GlossaryEntry } from "./match";

let entries: GlossaryEntry[] = [];
let loading: Promise<void> | undefined;

/** Fetches the glossary as its own chunk. Safe to call often; a failed download is tried again next time. */
export function loadGlossary(): Promise<void> {
  loading ??= import("../../data/glossary/glossary.json").then(
    (file) => void (entries = file.default.entries),
    (err) => {
      loading = undefined;
      throw err;
    },
  );
  return loading;
}

/** School terms in a German sentence. Empty until loadGlossary() is done. */
export const findTerms = (de: string, lang: Lang): TermHit[] => matchTerms(entries, de, lang);
