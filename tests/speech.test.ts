// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRecognizer, splitSentences } from "../src/speech/recognize";

type Result = { isFinal: boolean; 0: { transcript: string } };
const final = (transcript: string): Result => ({ isFinal: true, 0: { transcript } });
const open = (transcript: string): Result => ({ isFinal: false, 0: { transcript } });

class FakeRecognition {
  static all: FakeRecognition[] = [];
  static get last() {
    return FakeRecognition.all.at(-1)!;
  }
  static available?: (o: unknown) => Promise<string>;
  processLocally?: boolean;
  lang = "";
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onresult: ((e: { results: Result[] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(() => {
    FakeRecognition.all.push(this);
    this.onstart?.();
  });
  stop = vi.fn();
  hear(...results: Result[]) {
    this.onresult?.({ results });
  }
}

function setup(continuous = true) {
  const finals: string[] = [];
  const interims: string[] = [];
  const states: string[] = [];
  const recognizer = createRecognizer({
    lang: "de-DE",
    continuous,
    onFinal: (t) => finals.push(t),
    onInterim: (t) => interims.push(t),
    onState: (s) => states.push(s),
  });
  return { recognizer, finals, interims, states };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeRecognition.all = [];
  FakeRecognition.available = undefined;
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("restarting", () => {
  it("goes on listening when Chrome ends a silent session, until stop()", () => {
    const { recognizer, states } = setup();
    recognizer.start();
    vi.advanceTimersByTime(8000);
    FakeRecognition.last.onerror?.({ error: "no-speech" });
    FakeRecognition.last.onend?.();
    vi.advanceTimersByTime(100);
    expect(FakeRecognition.all).toHaveLength(2);
    expect(states).toEqual(["listening"]);

    recognizer.stop();
    FakeRecognition.last.onend?.();
    vi.advanceTimersByTime(60_000);
    expect(FakeRecognition.all).toHaveLength(2);
    expect(states).toEqual(["listening", "idle"]);
  });

  it("backs off and finally gives up when every session ends at once", () => {
    const { recognizer, states } = setup();
    recognizer.start();
    for (let ms = 0; ms < 120_000; ms += 10) {
      const session = FakeRecognition.last;
      const end = session.onend;
      session.onend = null;
      end?.();
      vi.advanceTimersByTime(10);
    }
    expect(FakeRecognition.all).toHaveLength(8);
    expect(states).toEqual(["listening", "error"]);
  });

  it("does not try again when the microphone is blocked", () => {
    const { recognizer, states } = setup();
    recognizer.start();
    FakeRecognition.last.onerror?.({ error: "not-allowed" });
    FakeRecognition.last.onend?.();
    vi.advanceTimersByTime(10_000);
    expect(FakeRecognition.all).toHaveLength(1);
    expect(states.at(-1)).toBe("denied");
  });

  it("starts again after a quick stop and start", () => {
    const { recognizer } = setup();
    recognizer.start();
    recognizer.stop();
    recognizer.start();
    expect(FakeRecognition.all).toHaveLength(1); // the first session is still ending
    FakeRecognition.last.onend?.();
    vi.advanceTimersByTime(100);
    expect(FakeRecognition.all).toHaveLength(2);
  });

  it("listens once when not continuous", () => {
    const { recognizer, finals, states } = setup(false);
    recognizer.start();
    FakeRecognition.last.hear(final("Was ist das? Ich verstehe es nicht."));
    FakeRecognition.last.onend?.();
    vi.advanceTimersByTime(10_000);
    expect(finals).toEqual(["Was ist das? Ich verstehe es nicht."]);
    expect(FakeRecognition.all).toHaveLength(1);
    expect(states.at(-1)).toBe("idle");
  });

  it("keeps words that never became final", () => {
    const { recognizer, finals } = setup();
    recognizer.start();
    FakeRecognition.last.hear(open("schlagt das Buch auf"));
    recognizer.stop();
    FakeRecognition.last.onend?.();
    expect(finals).toEqual(["Schlagt das Buch auf"]);
  });

  it("reports a missing API", () => {
    vi.unstubAllGlobals();
    const { recognizer, states } = setup();
    recognizer.start();
    expect(states).toEqual(["unsupported"]);
  });
});

describe("long speech", () => {
  const words = Array.from({ length: 70 }, (_, i) => `wort${i}`);

  it("sends captions while the teacher keeps talking, without losing or repeating a word", () => {
    const { recognizer, finals, interims } = setup();
    recognizer.start();
    for (let n = 1; n <= words.length; n++) FakeRecognition.last.hear(open(words.slice(0, n).join(" ")));
    expect(finals.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...interims.map((t) => t.split(" ").length))).toBeLessThanOrEqual(24);
    FakeRecognition.last.hear(final(words.join(" ")));
    expect(finals.join(" ").toLowerCase().split(" ")).toEqual(words);
  });

  it("stays in step when the recogniser rewrites earlier words", () => {
    const { recognizer, finals } = setup();
    recognizer.start();
    FakeRecognition.last.hear(open(`drei Zehntel ${words.slice(0, 28).join(" ")}`));
    expect(finals).toHaveLength(1);
    FakeRecognition.last.hear(final(`3/10 ${words.slice(0, 28).join(" ")}`));
    const said = finals.join(" ").split(" ").filter((w) => w.startsWith("wort"));
    expect(said).toEqual(words.slice(0, 28));
  });

  it("cuts at sentence ends, but not at dates or abbreviations", () => {
    expect(splitSentences("Heute ist der 3. Mai. Wir rechnen z. B. mit Brüchen. Fertig?")).toEqual([
      "Heute ist der 3. Mai.",
      "Wir rechnen z. B. mit Brüchen.",
      "Fertig?",
    ]);
  });

  it("prefers a clause border when there is no full stop", () => {
    const text = `${words.slice(0, 15).join(" ")} weil ${words.slice(15, 30).join(" ")}`;
    expect(splitSentences(text)[1]).toMatch(/^weil wort15/);
  });
});

describe("where speech is processed", () => {
  it("uses the computer itself when Chrome has the language pack", async () => {
    FakeRecognition.available = async () => "available";
    const { recognizer } = setup();
    expect(recognizer.onDevice).toBe(false);
    recognizer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeRecognition.last.processLocally).toBe(true);
    expect(recognizer.onDevice).toBe(true);
  });

  it("does not claim it when the pack is missing", async () => {
    FakeRecognition.available = async () => "downloadable";
    const { recognizer } = setup();
    recognizer.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeRecognition.last.processLocally).toBeUndefined();
    expect(recognizer.onDevice).toBe(false);
  });

  it("stops instead of silently switching to the cloud", async () => {
    FakeRecognition.available = async () => "available";
    const { recognizer, states } = setup();
    recognizer.start();
    await vi.advanceTimersByTimeAsync(0);
    FakeRecognition.last.onerror?.({ error: "language-not-supported" });
    FakeRecognition.last.onend?.();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeRecognition.all).toHaveLength(1);
    expect(states.at(-1)).toBe("error");
    expect(recognizer.onDevice).toBe(false);
  });
});
