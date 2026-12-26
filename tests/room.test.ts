import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRoom } from "../src/bus/memory";
import { createStudentRoom } from "../src/room/student";
import { createTeacherRoom } from "../src/room/teacher";
import type { Lang } from "../src/shared/langs";
import type {
  Bus,
  BusStatus,
  Caption,
  DownMessage,
  TeacherState,
  Translate,
  TranslateResult,
  UpMessage,
} from "../src/shared/types";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** "Hallo" → { ar: "ar:Hallo" } */
const okTranslate = () =>
  vi.fn<Translate>(async ({ text, to }) => ({
    ok: true,
    t: Object.fromEntries(to.map((lang) => [lang, `${lang}:${text}`])),
  }));

/** One end of a bus in the hands of the test. */
function fakeBus<Out, In>(status: BusStatus = "open") {
  const sent: Out[] = [];
  let onMessage = (_: In) => {};
  let onStatus = (_: BusStatus) => {};
  const control = { sent, failing: false, deliver: (m: In) => onMessage(m), status: (s: BusStatus) => onStatus(s) };
  const bus: Bus<Out, In> = {
    async send(message) {
      if (control.failing) throw new Error("offline");
      sent.push(message);
    },
    onMessage(cb) {
      onMessage = cb;
      return () => {};
    },
    onStatus(cb) {
      onStatus = cb;
      cb(status);
      return () => {};
    },
    close: () => onStatus("closed"),
  };
  return { ...control, bus, control };
}

const ofType = <M extends { type: string }, T extends M["type"]>(messages: M[], type: T) =>
  messages.filter((m): m is Extract<M, { type: T }> => m.type === type);

function setupTeacher(translate: Translate = okTranslate()) {
  const { bus, sent, deliver, status, control } = fakeBus<DownMessage, UpMessage>();
  const teacher = createTeacherRoom({ code: "1234", bus, translate });
  const hello = (student: string, lang: Lang) => deliver({ type: "hello", student, lang });
  return { teacher, translate, sent, deliver, status, control, hello };
}

function setupStudent(lang: Lang = "ar") {
  const { bus, sent, deliver, status, control } = fakeBus<UpMessage, DownMessage>();
  return { student: createStudentRoom({ bus, lang }), sent, deliver, status, control };
}

const caption = (id: string, at: number, t: Caption["t"] = {}, de = `Satz ${id}`): Caption => ({ id, de, t, at });

describe("a lesson over the memory room", () => {
  it("runs with one teacher and three students", async () => {
    const memory = createMemoryRoom();
    const teacher = createTeacherRoom({ code: "1234", bus: memory.teacher(), translate: okTranslate() });
    const [amal, taras, deniz] = (["ar", "uk", "de-simple"] as const).map((lang) =>
      createStudentRoom({ bus: memory.student(), lang }),
    ) as [ReturnType<typeof createStudentRoom>, ReturnType<typeof createStudentRoom>, ReturnType<typeof createStudentRoom>];
    await wait(1000);
    expect(teacher.state).toMatchObject({ status: "open", students: 3, langs: { ar: 1, uk: 1, "de-simple": 1 } });

    teacher.interim("Heute rechnen");
    await wait(20);
    expect(amal.state.interim).toBe("Heute rechnen");
    void teacher.say("Heute rechnen wir mit Brüchen.");
    await wait(20);
    for (const s of [amal, taras, deniz]) {
      expect(s.state.interim).toBe("");
      expect(s.state.captions).toHaveLength(1);
    }
    expect(amal.state.captions[0]!.t.ar).toBe("ar:Heute rechnen wir mit Brüchen.");
    expect(taras.state.captions[0]!.t.uk).toBe("uk:Heute rechnen wir mit Brüchen.");

    const id = amal.state.captions[0]!.id;
    amal.toggleUnclear(id);
    taras.toggleUnclear(id);
    await wait(20);
    expect(teacher.state.captions[0]!.unclear).toBe(2);
    taras.toggleUnclear(id);
    await wait(20);
    expect(teacher.state.captions[0]!.unclear).toBe(1);
    expect(amal.state.unclear.has(id)).toBe(true);

    amal.ask("ما هو الكسر؟");
    deniz.sign({ gloss: "FRAGE", de: "Ich habe eine Frage." });
    await wait(20);
    expect(teacher.state.inbox).toMatchObject([
      { kind: "question", lang: "ar", original: "ما هو الكسر؟", de: "de:ما هو الكسر؟" },
      { kind: "sign", gloss: "FRAGE", de: "Ich habe eine Frage." },
    ]);
    expect(amal.state.sent).toMatchObject([{ kind: "question", text: "ما هو الكسر؟" }]);
    expect(deniz.state.sent).toMatchObject([{ kind: "sign", text: "Ich habe eine Frage." }]);
    teacher.dismiss(teacher.state.inbox[0]!.id);
    expect(teacher.state.inbox).toHaveLength(1);

    taras.close();
    await wait(20);
    expect(teacher.state.students).toBe(2);
    expect(taras.state.status).toBe("closed");

    teacher.end();
    await wait(20);
    expect(teacher.state.ended).toBe(true);
    expect(amal.state.ended).toBe(true);
    expect(deniz.state.ended).toBe(true);
    for (const room of [teacher, amal, deniz]) room.close();
    await wait(20);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives a late student the last captions in a new language", async () => {
    const memory = createMemoryRoom();
    const translate = okTranslate();
    const teacher = createTeacherRoom({ code: "1234", bus: memory.teacher(), translate });
    await wait(10);
    for (let i = 1; i <= 25; i++) void teacher.say(`Satz ${i}`);
    await wait(10);
    expect(translate).not.toHaveBeenCalled();
    const student = createStudentRoom({ bus: memory.student(), lang: "tr" });
    await wait(1500);
    expect(student.state.captions.map((c) => c.de)).toEqual(Array.from({ length: 20 }, (_, i) => `Satz ${i + 6}`));
    expect(student.state.captions.map((c) => c.t.tr).filter(Boolean)).toEqual(
      [21, 22, 23, 24, 25].map((i) => `tr:Satz ${i}`),
    );
    student.setLang("pl");
    await wait(1500);
    expect(student.state.captions.at(-1)!.t).toEqual({ tr: "tr:Satz 25", pl: "pl:Satz 25" });
    expect(teacher.state.langs).toEqual({ pl: 1 });
  });
});

describe("teacher: captions", () => {
  it("ignores empty text and skips translation in an empty room", async () => {
    const { teacher, translate, sent } = setupTeacher();
    await teacher.say("   ");
    await teacher.say("  Hallo ");
    expect(ofType(sent, "caption").map((m) => [m.caption.de, m.caption.t])).toEqual([["Hallo", {}]]);
    expect(translate).not.toHaveBeenCalled();
  });

  it("sends German at once, then the same id with translations", async () => {
    const { teacher, translate, sent, hello } = setupTeacher();
    hello("a", "ar");
    for (const text of ["eins", "zwei", "drei", "vier"]) await teacher.say(text);
    const [first, second] = ofType(sent, "caption");
    expect(first!.caption.t).toEqual({});
    expect(second!.caption).toEqual({ ...first!.caption, t: { ar: "ar:eins" } });
    await teacher.say("fünf");
    expect(translate).toHaveBeenLastCalledWith({ text: "fünf", from: "de", to: ["ar"], context: ["zwei", "drei", "vier"] });
  });

  it("keeps the order when translations finish out of order", async () => {
    const done: ((r: TranslateResult) => void)[] = [];
    const { teacher, sent, hello } = setupTeacher(() => new Promise((resolve) => done.push(resolve)));
    hello("a", "ar");
    void teacher.say("eins");
    void teacher.say("zwei");
    done[1]!({ ok: true, t: { ar: "2" } });
    await wait(0);
    done[0]!({ ok: true, t: { ar: "1" } });
    await wait(0);
    expect(teacher.state.captions.map((c) => [c.de, c.t.ar])).toEqual([["eins", "1"], ["zwei", "2"]]);
    const [one, two] = teacher.state.captions;
    expect(one!.at).toBeLessThan(two!.at);

    const { student, deliver } = setupStudent();
    for (const m of [...sent].reverse()) deliver(m);
    expect(student.state.captions.map((c) => c.t.ar)).toEqual(["1", "2"]);
  });

  it("shows a translation error until the next success and keeps the German text", async () => {
    const translate = okTranslate();
    translate.mockResolvedValueOnce({ ok: false, error: "rate_limited" });
    const { teacher, sent, hello } = setupTeacher(translate);
    hello("a", "ar");
    await teacher.say("eins");
    expect(teacher.state.translateError).toBe("rate_limited");
    expect(ofType(sent, "caption")).toHaveLength(1);
    translate.mockRejectedValueOnce(new Error("boom"));
    await teacher.say("zwei");
    expect(teacher.state.translateError).toBe("failed");
    await teacher.say("drei");
    expect(teacher.state.translateError).toBeNull();
    expect(teacher.state.captions.map((c) => c.de)).toEqual(["eins", "zwei", "drei"]);
  });

  it("splits a text that is too long for one message", async () => {
    const { teacher } = setupTeacher();
    await teacher.say("Wort ".repeat(300));
    const { captions } = teacher.state;
    expect(captions).toHaveLength(2);
    expect(captions.every((c) => c.de.length <= 1000)).toBe(true);
    expect(captions.map((c) => c.de).join(" ")).toBe("Wort ".repeat(300).trim());
  });

  it("keeps the last 200", async () => {
    const { teacher } = setupTeacher();
    for (let i = 0; i < 205; i++) await teacher.say(`${i}`);
    expect(teacher.state.captions).toHaveLength(200);
    expect(teacher.state.captions[0]!.de).toBe("5");
  });

  it("sends interim at most once per second, ending with the latest, and drops it for the caption", async () => {
    const { teacher, sent } = setupTeacher();
    const texts = () => ofType(sent, "interim").map((m) => m.text);
    teacher.interim("a");
    teacher.interim("a b");
    await wait(500);
    teacher.interim("a b c");
    expect(teacher.state.interim).toBe("a b c");
    expect(texts()).toEqual(["a"]);
    await wait(600);
    expect(texts()).toEqual(["a", "a b c"]);
    teacher.interim("a b c d");
    void teacher.say("A b c d.");
    expect(teacher.state.interim).toBe("");
    await wait(5000);
    expect(texts()).toEqual(["a", "a b c"]);
  });

  it("repairs a failed send with a full state", async () => {
    const { teacher, sent, control } = setupTeacher();
    control.failing = true;
    await teacher.say("eins");
    teacher.end();
    await wait(4000);
    expect(sent).toEqual([]);
    control.failing = false;
    await wait(3100);
    expect(ofType(sent, "state")[0]!.captions.map((c) => c.de)).toEqual(["eins"]);
    expect(ofType(sent, "end")).toHaveLength(1);
  });

  it("sends nothing after close", async () => {
    let finish = (_: TranslateResult) => {};
    const { teacher, sent, hello } = setupTeacher(() => new Promise((resolve) => (finish = resolve)));
    hello("a", "ar");
    void teacher.say("eins");
    teacher.close();
    const before = sent.length;
    finish({ ok: true, t: { ar: "1" } });
    await teacher.say("zwei");
    await wait(60_000);
    expect(sent).toHaveLength(before);
    expect(teacher.state.status).toBe("closed");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("teacher: students", () => {
  it("counts until bye or 50 s of silence", async () => {
    const { teacher, deliver, hello } = setupTeacher();
    hello("a", "ar");
    hello("b", "ar");
    hello("c", "uk");
    expect(teacher.state).toMatchObject({ students: 3, langs: { ar: 2, uk: 1 } });
    deliver({ type: "bye", student: "c" });
    expect(teacher.state.langs).toEqual({ ar: 2 });
    await wait(40_000);
    hello("a", "ar");
    expect(teacher.state.students).toBe(2);
    await wait(20_000);
    expect(teacher.state.students).toBe(1);
  });

  it("answers new students with one shared state and not a repeated hello", async () => {
    const { sent, hello } = setupTeacher();
    hello("a", "ar");
    await wait(100);
    hello("b", "uk");
    await wait(1000);
    expect(ofType(sent, "state")).toHaveLength(1);
    hello("a", "ar");
    await wait(1000);
    expect(ofType(sent, "state")).toHaveLength(1);
    await wait(60_000);
    hello("a", "ar");
    await wait(1000);
    expect(ofType(sent, "state")).toHaveLength(2);
  });

  it("answers a new student after the end with the end", async () => {
    const { teacher, sent, hello } = setupTeacher();
    teacher.end();
    hello("a", "ar");
    await wait(600);
    expect(sent.map((m) => m.type)).toEqual(["end", "state", "end"]);
  });

  it("sends the state again after its own connection was lost", async () => {
    const { sent, status } = setupTeacher();
    status("lost");
    status("open");
    await wait(600);
    expect(ofType(sent, "state")).toHaveLength(1);
  });

  it("keeps the state below the message size limit", async () => {
    const long: Translate = async ({ to }) => ({ ok: true, t: Object.fromEntries(to.map((l) => [l, "ж".repeat(5000)])) });
    const { teacher, sent, hello } = setupTeacher(long);
    (["ar", "uk", "tr", "ru", "pl", "ro", "en", "de-simple"] as const).forEach((lang) => hello(lang, lang));
    for (let i = 0; i < 20; i++) await teacher.say(`Satz ${i}`);
    await wait(1000);
    const state = ofType(sent, "state").at(-1)!;
    expect(new TextEncoder().encode(JSON.stringify(state)).length).toBeLessThan(250_000);
    expect(state.captions.at(-1)!.de).toBe("Satz 19");
  });
});

describe("teacher: feedback", () => {
  it("counts different students per caption, and only for known captions", async () => {
    const { teacher, deliver } = setupTeacher();
    await teacher.say("eins");
    await teacher.say("zwei");
    const [one, two] = teacher.state.captions;
    const mark = (student: string, on: boolean, captionId = one!.id) =>
      deliver({ type: "unclear", student, captionId, on });
    mark("a", true);
    mark("a", true);
    mark("b", true);
    expect(teacher.state.captions[0]!.unclear).toBe(2);
    expect(teacher.state.captions[1]).toBe(two);
    mark("a", false);
    mark("a", false);
    mark("c", false);
    expect(teacher.state.captions[0]!.unclear).toBe(1);
    const before = teacher.state;
    mark("a", true, "unknown");
    expect(teacher.state).toBe(before);
  });

  it("shows a question at once and fills in the German later", async () => {
    let finish = (_: TranslateResult) => {};
    const { teacher, deliver } = setupTeacher(() => new Promise((resolve) => (finish = resolve)));
    deliver({ type: "question", student: "a", id: "q1", lang: "uk", text: "Що це?" });
    expect(teacher.state.inbox).toMatchObject([{ id: "q1", original: "Що це?", de: null }]);
    const before = teacher.state.inbox;
    finish({ ok: true, t: { de: "Was ist das?" } });
    await wait(0);
    expect(teacher.state.inbox).toMatchObject([{ id: "q1", de: "Was ist das?" }]);
    expect(before).toMatchObject([{ de: null }]);
  });

  it("leaves de empty if the translation fails, and needs none for easy German", async () => {
    const translate = vi.fn<Translate>(async () => ({ ok: false, error: "failed" }));
    const { teacher, deliver } = setupTeacher(translate);
    deliver({ type: "question", student: "a", id: "q1", lang: "uk", text: "Що?" });
    deliver({ type: "question", student: "b", id: "q2", lang: "de-simple", text: "Was heißt das?" });
    await wait(0);
    expect(teacher.state.inbox).toMatchObject([{ de: null, failed: true }, { de: "Was heißt das?" }]);
    expect(teacher.state.inbox[1]).not.toHaveProperty("failed");
    // That message is about the teacher's own sentences.
    expect(teacher.state.translateError).toBeNull();
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("takes a repeated question or sign once, even after it was dismissed", () => {
    const { teacher, deliver } = setupTeacher();
    const sign: UpMessage = { type: "sign", student: "a", id: "s1", gloss: "JA", de: "Ja." };
    deliver(sign);
    deliver(sign);
    expect(teacher.state.inbox).toHaveLength(1);
    teacher.dismiss("s1");
    deliver(sign);
    expect(teacher.state.inbox).toEqual([]);
  });

  it("limits each student per minute and the inbox to 50", async () => {
    const { teacher, deliver } = setupTeacher();
    const ask = (student: string, n: number) =>
      deliver({ type: "question", student, id: `${student}${n}`, lang: "de-simple", text: "?" });
    for (let i = 0; i < 9; i++) ask("a", i);
    expect(teacher.state.inbox).toHaveLength(5);
    ask("b", 0);
    expect(teacher.state.inbox).toHaveLength(6);
    await wait(61_000);
    ask("a", 100);
    expect(teacher.state.inbox).toHaveLength(7);
    for (let i = 0; i < 25; i++) deliver({ type: "sign", student: "c", id: `s${i}`, gloss: "JA", de: "Ja." });
    expect(teacher.state.inbox).toHaveLength(27);
    for (let i = 0; i < 40; i++) ask(`x${i}-`, i);
    expect(teacher.state.inbox).toHaveLength(50);
  });

  it("replaces state objects and stops calling after unsubscribe", async () => {
    const { teacher, hello } = setupTeacher();
    const seen: TeacherState[] = [];
    const stop = teacher.subscribe((s) => seen.push(s));
    expect(seen).toHaveLength(1);
    await teacher.say("eins");
    expect(seen.at(-1)).toBe(teacher.state);
    expect(seen[0]!.captions).toEqual([]);
    stop();
    const count = seen.length;
    hello("a", "ar");
    expect(seen).toHaveLength(count);
  });
});

describe("student", () => {
  it("merges by id, sorts by time and never loses translations", () => {
    const { student, deliver } = setupStudent();
    const full = caption("2", 2, { ar: "zwei", uk: "dva" });
    deliver({ type: "caption", caption: full });
    deliver({ type: "caption", caption: caption("1", 1) });
    deliver({ type: "caption", caption: caption("2", 2) });
    expect(student.state.captions.map((c) => c.id)).toEqual(["1", "2"]);
    const before = student.state;
    deliver({ type: "state", captions: [caption("2", 2, { ar: "zwei" }), caption("1", 1)] });
    expect(student.state).toBe(before);
    deliver({ type: "caption", caption: caption("2", 2, { tr: "iki" }) });
    expect(student.state.captions[1]!.t).toEqual({ ar: "zwei", uk: "dva", tr: "iki" });
  });

  it("clears interim for a new caption, not for its translated repeat, and after silence", async () => {
    const { student, deliver } = setupStudent();
    deliver({ type: "interim", text: "Satz" });
    deliver({ type: "caption", caption: caption("1", 1) });
    expect(student.state.interim).toBe("");
    deliver({ type: "interim", text: "Satz 1" }); // overtaken by its own caption
    expect(student.state.interim).toBe("");
    deliver({ type: "interim", text: "Und jetzt" });
    deliver({ type: "caption", caption: caption("1", 1, { ar: "x" }) });
    expect(student.state.interim).toBe("Und jetzt");
    await wait(8000);
    expect(student.state.interim).toBe("");
  });

  it("says hello on open, every 20 s and on a new language", async () => {
    const { student, sent, deliver } = setupStudent();
    expect(sent).toMatchObject([{ type: "hello", lang: "ar" }]);
    deliver({ type: "state", captions: [] });
    await wait(20_000);
    expect(sent.map((m) => m.type)).toEqual(["hello", "hello"]);
    student.setLang("uk");
    expect(sent.at(-1)).toMatchObject({ type: "hello", lang: "uk" });
    student.setLang("uk");
    expect(sent).toHaveLength(3);
  });

  it("asks for the missed captions with bye + hello after a gap, until they come", async () => {
    const { sent, deliver, status } = setupStudent();
    deliver({ type: "state", captions: [] });
    status("lost");
    await wait(30_000);
    expect(sent).toHaveLength(1);
    status("open");
    expect(sent.slice(1).map((m) => m.type)).toEqual(["bye", "hello"]);
    await wait(20_000);
    expect(sent.slice(3).map((m) => m.type)).toEqual(["bye", "hello"]);
    deliver({ type: "state", captions: [] });
    await wait(20_000);
    expect(sent.slice(5).map((m) => m.type)).toEqual(["hello"]);
  });

  it("gets what it missed during a short gap from a real teacher", async () => {
    const { teacher, sent: down, deliver: up } = setupTeacher();
    const { student, sent, deliver, status } = setupStudent();
    let connected = true;
    const pump = async (ms: number) => {
      for (let i = 0; i < ms; i += 100) {
        for (const m of sent.splice(0)) up(m);
        for (const m of down.splice(0)) if (connected) deliver(m);
        await wait(100);
      }
    };
    await pump(1000);
    await teacher.say("eins");
    await pump(200);
    connected = false;
    status("lost");
    await teacher.say("zwei");
    await pump(5000);
    expect(student.state.captions.map((c) => c.de)).toEqual(["eins"]);
    connected = true;
    status("open");
    await pump(1000);
    expect(student.state.captions.map((c) => [c.de, c.t.ar])).toEqual([["eins", "ar:eins"], ["zwei", "ar:zwei"]]);
    expect(teacher.state.students).toBe(1);
  });

  it("keeps questions and marks until they can be sent, in order", async () => {
    const { student, sent, deliver, control } = setupStudent();
    deliver({ type: "state", captions: [caption("1", 1)] });
    control.failing = true;
    student.toggleUnclear("1");
    student.toggleUnclear("1");
    student.ask(` ${"x".repeat(400)}`);
    student.ask("  ");
    student.toggleUnclear("unknown");
    await wait(4000);
    control.failing = false;
    await wait(3000);
    expect(sent.slice(1)).toMatchObject([
      { type: "unclear", on: true },
      { type: "unclear", on: false },
      { type: "question", text: "x".repeat(300) },
    ]);
    expect(student.state.sent).toHaveLength(1);
    expect(student.state.unclear.size).toBe(0);
  });

  it("stops after the end and says bye on close", async () => {
    const { student, sent, deliver } = setupStudent();
    deliver({ type: "end" });
    expect(student.state.ended).toBe(true);
    await wait(60_000);
    expect(sent).toHaveLength(1);
    student.close();
    student.close();
    expect(sent.map((m) => m.type)).toEqual(["hello", "bye"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
