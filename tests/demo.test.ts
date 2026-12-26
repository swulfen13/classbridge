// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import glossary from "../data/glossary/glossary.json";
import { classroomAt, createClassroom, scriptedTranslate, type Classroom } from "../src/demo/classroom";
import { DURATION, PHONES, QUESTION, SENTENCES, SIGN, STEPS, TIMELINE, type Sentence } from "../src/demo/lesson";
import { demoPage } from "../src/demo/page";
import { createPlayer } from "../src/demo/player";
import { landingPage } from "../src/landing/page";
import { privacyPage } from "../src/privacy/page";
import { LANGS } from "../src/shared/langs";
import { signByGloss } from "../src/signs/vocab";
import { matchEntries, type GlossaryEntry } from "../src/translate/match";

const entries = glossary.entries as GlossaryEntry[];
const texts: [string, Sentence][] = [...Object.entries(SENTENCES), ["question", QUESTION]];

describe("sample lesson", () => {
  it.each(texts)("%s is written in every language", (_, sentence) => {
    expect(Object.keys(sentence.t).sort()).toEqual([...LANGS].sort());
    for (const text of Object.values(sentence.t)) expect(text.trim()).toBe(text);
    for (const text of Object.values(sentence.t)) expect(text.length).toBeGreaterThan(5);
  });

  it.each(texts)("%s uses the words of the glossary", (_, { de, t }) => {
    for (const { entry } of matchEntries(entries, de)) {
      for (const [lang, term] of Object.entries(entry.t)) {
        // Endings change with the grammar, so the beginning of every word has to be there.
        const text = t[lang as keyof typeof t].toLowerCase();
        for (const word of term.toLowerCase().split(" ").filter((w) => w !== "pentru"))
          expect(text, `${entry.id} in ${lang}`).toContain(word.slice(0, Math.max(2, Math.min(4, Math.floor(word.length * 0.6)))));
      }
    }
  });

  it("keeps numbers and shows school terms", () => {
    const numbers = (text: string) => (text.match(/\d+(\/\d+)?/g) ?? []).sort();
    for (const [, { de, t }] of texts) for (const lang of LANGS) expect(numbers(t[lang]), t[lang]).toEqual(numbers(de));
    const withTerms = Object.values(SENTENCES).filter(({ de }) => matchEntries(entries, de).length > 0);
    expect(withTerms.length).toBeGreaterThanOrEqual(5);
  });

  it("uses a sign from the vocabulary", () => {
    expect(signByGloss.get(SIGN.gloss)?.de).toBe(SIGN.de);
  });

  it("runs in order and for at most 95 seconds", () => {
    const times = TIMELINE.map((e) => e.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times.at(-1)).toBeLessThan(DURATION);
    expect(DURATION).toBeLessThanOrEqual(95_000);
    expect(DURATION).toBeGreaterThanOrEqual(75_000);
    for (const step of STEPS) expect(TIMELINE.some((e) => e.at === step.at && e.do === "note")).toBe(true);
    expect(Object.keys(SENTENCES).sort()).toEqual(TIMELINE.flatMap((e) => (e.do === "say" ? [e.sentence] : [])).sort());
  });
});

/** Everything the teacher sees, without the random ids and the clock. */
const teacherSees = ({ teacher }: Classroom) => {
  const { captions, inbox, ...rest } = teacher.state;
  const plain = <T extends { id: string; at: number }>({ id: _id, at: _at, ...item }: T) => item;
  return { ...rest, captions: captions.map(plain), inbox: inbox.map(plain) };
};

describe("jumping", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const open = (delay: number) => () =>
    createClassroom({ langs: PHONES.map((p) => p.lang), translate: scriptedTranslate({ delay: () => delay, onUnknown: () => {} }), now: () => Date.now() });
  async function at(position: number, delay = 0) {
    const building = classroomAt(position, open(delay));
    await vi.advanceTimersByTimeAsync(3000);
    return (await building)!;
  }

  it.each([...STEPS.map((s) => [s.id, s.at] as const), ["end", DURATION] as const])("to %s gives the teacher the same state as playing up to it", async (_, position) => {
    const played = await at(0, 650);
    // Stops right before the step, like the jump does.
    const player = createPlayer({ onEvent: (event) => void (event.at < position && played.apply(event)), onChange: () => {}, now: () => Date.now() });
    player.play();
    await vi.advanceTimersByTimeAsync(position);
    player.pause();
    await vi.advanceTimersByTimeAsync(20);

    const jumped = await at(position);
    expect(teacherSees(jumped)).toEqual(teacherSees(played));
    expect(jumped.students.map((s) => s.state.unclear.size)).toEqual(played.students.map((s) => s.state.unclear.size));
    played.close();
    jumped.close();
  });

  it("ends with everything the lesson promises", async () => {
    const room = await at(DURATION);
    const { captions, inbox, students } = teacherSees(room);
    expect(students).toBe(4);
    expect(captions).toHaveLength(10);
    expect(captions.filter((c) => c.unclear > 0)).toMatchObject([{ de: SENTENCES.common.de, unclear: 3 }]);
    expect(inbox).toMatchObject([{ kind: "question", lang: "uk", de: QUESTION.de }]);
    room.close();
  });

  it("does not undo a mark the juror already made", async () => {
    const room = await at(STEPS[1].at + 6000);
    const [student] = room.students;
    student!.toggleUnclear(student!.state.captions.at(-1)!.id);
    await vi.advanceTimersByTimeAsync(20);
    void room.apply({ at: 0, do: "unclear", phone: 0, sentence: "common" });
    await vi.advanceTimersByTimeAsync(20);
    expect(room.teacher.state.captions.at(-1)!.unclear).toBe(1);
    room.close();
  });

  it("closes a room whose jump was overtaken", async () => {
    let cancelled = false;
    const building = classroomAt(DURATION, open(0), () => cancelled);
    await vi.advanceTimersByTimeAsync(40);
    cancelled = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(await building).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("unknown text", () => {
  it("fails like a real translator and says why", async () => {
    const onUnknown = vi.fn();
    const translate = scriptedTranslate({ delay: () => 0, onUnknown });
    expect(await translate({ text: "Щось інше", from: "uk", to: ["de"] })).toEqual({ ok: false, error: "failed" });
    expect(onUnknown).toHaveBeenCalledOnce();
    expect(await translate({ text: QUESTION.t.pl, from: "pl", to: ["de"] })).toEqual({ ok: true, t: { de: QUESTION.de } });
  });
});

describe("pages", () => {
  let leave: void | (() => void);
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.replaceChildren();
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"configured":false}')));
  });
  afterEach(() => {
    leave?.();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    location.hash = "";
  });

  it("plays the whole lesson on the real screens and stops all timers when left", async () => {
    leave = demoPage(document.body);
    // The glossary and speech chunks load outside of the fake clock.
    await vi.waitFor(() => expect(document.querySelectorAll(".sv")).toHaveLength(4));
    expect(document.querySelector(".tv")).not.toBeNull();
    document.querySelector<HTMLElement>(".dm-start")!.click();

    await vi.advanceTimersByTimeAsync(30_000);
    expect(document.querySelector(".tv-hot-count")!.textContent).toBe("3 of 4");
    await vi.advanceTimersByTimeAsync(9000);
    expect(document.querySelector(".tv-item-sign .tv-item-text")!.textContent).toBe(SIGN.de);
    expect(document.querySelector(".sv-saw:not([hidden])")!.textContent).toContain(SIGN.de);
    await vi.advanceTimersByTimeAsync(32_000);
    expect(document.querySelector(".tv-item-question .tv-item-text")!.textContent).toBe(QUESTION.de);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(document.querySelector(".dm-time")!.textContent).toBe("1:30 / 1:30");
    expect(document.querySelector<HTMLElement>(".dm-next")!.hidden).toBe(false);

    leave!();
    leave = undefined;
    // What is left are one-shot timers of the last messages, never a loop.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(document.body.childElementCount).toBe(0);
  });

  it("can be left while it is still opening", async () => {
    location.hash = "#play";
    leave = demoPage(document.body);
    leave!();
    leave = undefined;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(document.querySelector(".sv")).toBeNull();
  });

  it("landing offers the three ways in and shows the real screens", async () => {
    leave = landingPage(document.body);
    const hrefs = [...document.querySelectorAll<HTMLAnchorElement>(".ld-actions a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/demo#play", "/teacher", "/join"]);
    expect(document.body.textContent).not.toMatch(/—/);
    await vi.advanceTimersByTimeAsync(50);
    await vi.waitFor(() => expect(document.querySelectorAll(".ld-stage .sv")).toHaveLength(3));
    await vi.waitFor(() => expect(document.querySelector(".ld-asked .tv-item-question .tv-item-text")!.textContent).toBe(QUESTION.de));
    expect(document.querySelector(".ld-sign-screen .tv-item-sign .tv-item-text")!.textContent).toBe(SIGN.de);

    leave!();
    leave = undefined;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(document.body.childElementCount).toBe(0);
  });

  it("landing can be left before its screens are there", async () => {
    leave = landingPage(document.body);
    leave!();
    leave = undefined;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(document.querySelector(".sv")).toBeNull();
  });

  it("privacy says what the server does with a sentence", async () => {
    leave = privacyPage(document.body);
    await vi.waitFor(() => expect(document.querySelector(".pv-now")!.textContent).toContain("no cloud service"));
    expect(document.body.textContent).not.toMatch(/—/);
  });
});
