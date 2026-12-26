import { describe, expect, it } from "vitest";
import { parseDown, parseUp } from "../src/bus/validate";

const caption = { id: "c1", de: "Hallo", t: { ar: "مرحبا" }, at: 1 };

describe("parseDown", () => {
  it("accepts every valid message", () => {
    for (const m of [
      { type: "caption", caption },
      { type: "interim", text: "" },
      { type: "state", captions: [caption] },
      { type: "state", captions: [] },
      { type: "end" },
    ]) expect(parseDown(m)).toEqual(m);
  });

  it("drops unknown fields", () => {
    expect(parseDown({ type: "end", evil: 1 })).toEqual({ type: "end" });
  });

  it.each([
    ["null", null],
    ["a string", "end"],
    ["an unknown type", { type: "boom" }],
    ["a student message", { type: "bye", student: "s" }],
    ["a missing caption", { type: "caption" }],
    ["a long id", { type: "caption", caption: { ...caption, id: "x".repeat(41) } }],
    ["a long text", { type: "caption", caption: { ...caption, de: "x".repeat(1001) } }],
    ["an unknown language", { type: "caption", caption: { ...caption, t: { xx: "?" } } }],
    ["a translation that is no text", { type: "caption", caption: { ...caption, t: { ar: { html: 1 } } } }],
    ["a broken time", { type: "caption", caption: { ...caption, at: Number.NaN } }],
    ["a long interim", { type: "interim", text: "x".repeat(1001) }],
    ["too many captions", { type: "state", captions: Array(31).fill(caption) }],
  ])("rejects %s", (_name, raw) => expect(parseDown(raw)).toBeNull());
});

describe("parseUp", () => {
  const question = { type: "question", student: "s", id: "q", lang: "ar", text: "?" };
  const sign = { type: "sign", student: "s", id: "g", gloss: "FRAGE", de: "Ich habe eine Frage." };

  it("accepts every valid message", () => {
    for (const m of [
      { type: "hello", student: "s", lang: "de-simple" },
      { type: "bye", student: "s" },
      { type: "unclear", student: "s", captionId: "c", on: true },
      question,
      sign,
    ]) expect(parseUp(m)).toEqual(m);
  });

  it.each([
    ["undefined", undefined],
    ["an array", []],
    ["a teacher message", { type: "end" }],
    ["an unknown language", { type: "hello", student: "s", lang: "fr" }],
    ["an empty id", { type: "hello", student: "", lang: "ar" }],
    ["a long question", { ...question, text: "x".repeat(301) }],
    ["an empty question", { ...question, text: "" }],
    ["a long gloss", { ...sign, gloss: "x".repeat(61) }],
    ["a mark that is not a boolean", { type: "unclear", student: "s", captionId: "c", on: "yes" }],
  ])("rejects %s", (_name, raw) => expect(parseUp(raw)).toBeNull());
});
