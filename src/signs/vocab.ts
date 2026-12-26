/**
 * The fixed vocabulary: single classroom signs of German Sign Language (DGS), plus the finger alphabet.
 * This is not a translation of DGS, which has its own grammar, facial grammar and use of space.
 *
 * Nothing here says how a sign is performed. `lookup` leads to videos of deaf signers; learn it there.
 * Signs differ by region, so agree on one variant with the students who will use it.
 */
export interface SignEntry {
  /** DGS gloss: the name of the sign, by convention in capitals. */
  gloss: string;
  /** The full sentence the teacher reads. */
  de: string;
  group: SignGroup;
  lookup: string;
}

export interface LetterEntry {
  gloss: string;
  /** Text this letter adds to the word. */
  de: string;
  /** The hand moves while forming this letter, so it is recorded as a movement and not as a held shape. */
  moves: boolean;
  lookup: string;
}

export const GROUPS = ["understand", "answer", "need", "lesson"] as const;
export type SignGroup = (typeof GROUPS)[number];
export type SignKind = "sign" | "letter";

/** Search pattern checked against signdict.org on 2026-12-26 for every term used below. */
const signdict = (term: string) => `https://signdict.org/search?q=${encodeURIComponent(term)}`;

const s = (gloss: string, de: string, group: SignGroup, term: string): SignEntry => ({ gloss, de, group, lookup: signdict(term) });

export const SIGNS: readonly SignEntry[] = [
  s("FRAGE", "Ich habe eine Frage.", "understand", "Frage"),
  s("VERSTEHEN", "Ich habe es verstanden.", "understand", "verstehen"),
  s("VERSTEHEN-NICHT", "Das habe ich nicht verstanden.", "understand", "nicht verstehen"),
  s("WIEDERHOLEN", "Bitte wiederholen.", "understand", "wiederholen"),
  s("LANGSAM", "Bitte langsamer.", "understand", "langsam"),
  s("LAUT", "Bitte lauter sprechen.", "understand", "laut"),
  s("LEISE", "Es ist zu laut. Bitte leiser.", "understand", "leise"),
  s("ZEIGEN", "Bitte zeigen Sie es mir.", "understand", "zeigen"),
  s("SCHREIBEN", "Bitte schreiben Sie es auf.", "understand", "schreiben"),
  s("BEDEUTEN", "Was bedeutet das?", "understand", "bedeuten"),

  s("JA", "Ja.", "answer", "ja"),
  s("NEIN", "Nein.", "answer", "nein"),
  s("DANKE", "Danke.", "answer", "danke"),
  s("BITTE", "Bitte.", "answer", "bitte"),
  s("ENTSCHULDIGUNG", "Entschuldigung.", "answer", "Entschuldigung"),
  s("RICHTIG", "Ist das richtig?", "answer", "richtig"),
  s("VERGESSEN", "Das habe ich vergessen.", "answer", "vergessen"),

  s("HILFE", "Ich brauche Hilfe.", "need", "helfen"),
  s("TOILETTE", "Ich muss auf die Toilette.", "need", "Toilette"),
  s("TRINKEN", "Darf ich etwas trinken?", "need", "trinken"),
  s("KRANK", "Mir geht es nicht gut.", "need", "krank"),
  s("SCHMERZ", "Ich habe Schmerzen.", "need", "Schmerz"),
  s("PAUSE", "Ich brauche eine Pause.", "need", "Pause"),

  s("FERTIG", "Ich bin fertig.", "lesson", "fertig"),
  s("NOCH-NICHT", "Ich bin noch nicht fertig.", "lesson", "noch nicht"),
  s("WARTEN", "Bitte warten.", "lesson", "warten"),
  s("LEHRER", "Ich möchte mit der Lehrkraft sprechen.", "lesson", "Lehrer"),
  s("HAUSAUFGABE", "Was ist die Hausaufgabe?", "lesson", "Hausaufgabe"),
  s("BUCH", "Welche Seite im Buch?", "lesson", "Buch"),
  s("WICHTIG", "Ist das wichtig?", "lesson", "wichtig"),
];

/** Which letters move, according to https://de.wikipedia.org/wiki/Fingeralphabet (German table, read 2026-12-26). */
const MOVING = new Set(["J", "Z", "Ä", "Ö", "Ü", "ß"]);

export const LETTERS: readonly LetterEntry[] = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜß", "SCH"].map((gloss) => ({
  gloss,
  de: gloss,
  moves: MOVING.has(gloss),
  lookup: "https://de.wikipedia.org/wiki/Fingeralphabet",
}));

export const signByGloss = new Map(SIGNS.map((x) => [x.gloss, x]));
export const letterByGloss = new Map(LETTERS.map((x) => [x.gloss, x]));

/** What the camera sends for a finger-spelled word. */
export const SPELLED_GLOSS = "FINGERALPHABET";
