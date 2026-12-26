import { classify, lettersFor, rank, type Match, type Ranked } from "./classify";
import type { Dataset } from "./dataset";
import { extractFeatures, type Features } from "./features";
import type { Segment } from "./segment";

export interface Recognition {
  features: Features;
  match: Match | null;
  /** Everything by similarity, to show why nothing matched. */
  ranked: Ranked[];
}

/** One finished movement or held shape → what it most likely means. Null if no hand could be used. */
export function recognize(segment: Segment, dataset: Dataset): Recognition | null {
  const features = extractFeatures(segment.frames);
  if (!features) return null;
  const kind = segment.kind === "sign" ? "sign" : "letter";
  const only = segment.kind === "sign" ? undefined : lettersFor(segment.kind);
  return { features, match: classify(features, dataset, kind, only), ranked: rank(features, dataset, kind, only) };
}

/** Ä, Ö, Ü and ß are A, O, U and S plus a movement, so the plain letter is often read first and then replaced. */
const PLAIN: Record<string, string> = { Ä: "A", Ö: "O", Ü: "U", ß: "S" };

export function appendLetter(word: readonly string[], letter: string): string[] {
  const last = word[word.length - 1];
  return last !== undefined && PLAIN[letter] === last ? [...word.slice(0, -1), letter] : [...word, letter];
}
