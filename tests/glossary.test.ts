import { describe, expect, it } from "vitest";
import data from "../data/glossary/glossary.json";
import evaluation from "../data/glossary/eval-sentences.json";
import { findTerms, loadGlossary, matchTerms } from "../src/translate/glossary";
import { matchEntries, type GlossaryEntry } from "../src/translate/match";

const entries: GlossaryEntry[] = data.entries;
const ids = (de: string) => matchEntries(entries, de).map((hit) => hit.entry.id);

describe("matching", () => {
  it("finds inflected forms and returns the school meaning", () => {
    expect(matchTerms(entries, "Wir addieren zwei Brüche.", "en")).toEqual([
      expect.objectContaining({ surface: "Brüche", de: "der Bruch", translation: "fraction" }),
    ]);
  });

  it("does not match inside compounds or hyphenated words", () => {
    expect(ids("Bruchrechnung, Bruchteil, Beinbruch und Bruch-Aufgaben")).toEqual([]);
    expect(ids("Der Termin steht.")).toEqual([]);
  });

  it("treats umlauts as letters, composed or not", () => {
    expect(ids("Brüche".normalize("NFD"))).toEqual(["bruch"]);
    expect(ids("überBruch Bruchä")).toEqual([]);
  });

  it("prefers the longest term and does not report its parts", () => {
    expect(ids("Sucht den gemeinsamen Nenner!")).toEqual(["gemeinsamer-nenner"]);
    expect(ids("Sucht den gemeinsamen  Nenner und den Nenner.")).toEqual(["gemeinsamer-nenner", "nenner"]);
  });

  it("respects upper case, so everyday words stay quiet", () => {
    expect(ids("Das Glas ist dichte Ware, die Masse nicht.")).toEqual(["masse"]);
    expect(ids("Perfekt! Entschuldigung, die Lösung war spannend.")).toEqual([]);
  });

  it("reports each entry once and at most four", () => {
    expect(ids("Ein Bruch und noch ein Bruch und viele Brüche.")).toEqual(["bruch"]);
    expect(ids("Bruch, Zähler, Nenner, Term, Potenz, Winkel")).toEqual(["bruch", "zaehler", "nenner", "term"]);
  });

  it("gives easy German the dictionary form", () => {
    expect(matchTerms(entries, "Lest die Brüche.", "de-simple")[0].translation).toBe("der Bruch");
  });

  it("works before and after loading", async () => {
    expect(findTerms("Ein Bruch.", "tr")).toEqual([]);
    await loadGlossary();
    expect(findTerms("Ein Bruch.", "tr")[0].translation).toBe("kesir");
  });
});

describe("dataset", () => {
  it("has unique ids, unique forms and every translation", () => {
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    const forms = entries.flatMap((e) => e.forms);
    expect(new Set(forms).size).toBe(forms.length);
    for (const entry of entries) {
      for (const lang of ["ar", "uk", "tr", "ru", "pl", "ro", "en"] as const) expect(entry.t[lang], `${entry.id} ${lang}`).toBeTruthy();
      expect(entry.review).toBe("ai-draft");
    }
  });

  it("uses the right script per language", () => {
    for (const { id, t } of entries) {
      expect(t.ar, id).toMatch(/^[\p{Script=Arabic}\s]+$/u);
      expect(t.uk, id).toMatch(/^[\p{Script=Cyrillic}\s']+$/u);
      expect(t.uk, id).not.toMatch(/[ыэъё]/);
      expect(t.ru, id).toMatch(/^[\p{Script=Cyrillic}\s]+$/u);
      expect(t.ru, id).not.toMatch(/[іїєґ]/);
      for (const lang of ["tr", "pl", "ro", "en"] as const) expect(t[lang], id).toMatch(/^[\p{Script=Latin}\s'-]+$/u);
    }
  });

  it("finds each term in its own example", () => {
    for (const entry of entries) expect(ids(entry.example), entry.example).toContain(entry.id);
  });

  it("finds exactly the expected terms in the evaluation sentences", () => {
    for (const { de, terms } of evaluation.sentences) expect(ids(de).sort(), de).toEqual([...terms].sort());
  });
});
