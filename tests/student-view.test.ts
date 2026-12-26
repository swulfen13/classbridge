// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, type Lang } from "../src/shared/langs";
import type { Caption, StudentRoom, StudentState, TermHit } from "../src/shared/types";
import type { StudentDeps } from "../src/student/deps";
import { guessLang, parseCode, studentPage } from "../src/student/page";
import { STRINGS } from "../src/student/strings";
import { highlightTerms, isolateLtr } from "../src/student/text";
import { mountStudentView, type StudentViewOptions } from "../src/student/view";

const caption = (id: string, de: string, t: Caption["t"] = {}): Caption => ({ id, de, t, at: Number(id) });

function fakeRoom(lang: Lang, patch: Partial<StudentState> = {}) {
  let state: StudentState = { status: "open", lang, captions: [], interim: "", unclear: new Set(), sent: [], ended: false, ...patch };
  const subs = new Set<(s: StudentState) => void>();
  const set = (p: Partial<StudentState>) => {
    state = { ...state, ...p };
    for (const cb of subs) cb(state);
  };
  const room: StudentRoom = {
    get state() {
      return state;
    },
    subscribe(cb) {
      subs.add(cb);
      cb(state);
      return () => void subs.delete(cb);
    },
    setLang: vi.fn((l: Lang) => set({ lang: l })),
    toggleUnclear: vi.fn((id: string) => {
      const unclear = new Set(state.unclear);
      if (!unclear.delete(id)) unclear.add(id);
      set({ unclear });
    }),
    ask: vi.fn((text: string) => set({ sent: [...state.sent, { id: `q${state.sent.length}`, kind: "question", text, at: 0 }] })),
    sign: vi.fn((sign: { de: string }) => set({ sent: [...state.sent, { id: `s${state.sent.length}`, kind: "sign", text: sign.de, at: 0 }] })),
    close: vi.fn(),
  };
  return { room, set, subs };
}

const BRUCH: TermHit = { surface: "Bruch", de: "der Bruch", translation: "الكسر", simple: "Ein Bruch ist ein Teil." };
let recognizer: { onInterim(t: string): void; onFinal(t: string): void; onState(s: never): void };
let camera: { onSign(s: { gloss: string; de: string }): void; onClose(): void };
const unmountCamera = vi.fn();
const deps: StudentDeps = {
  glossary: async () => (de) => (/\bBruch\b/.test(de) ? [BRUCH] : []),
  speech: async () => ({
    createRecognizer: (opts) => {
      recognizer = opts as never;
      return { start: () => opts.onState("listening"), stop: () => opts.onState("idle"), onDevice: false };
    },
    canRecognize: () => true,
    speak: vi.fn(),
    canSpeak: () => true,
  }),
  signCamera: async () => (_root, opts) => {
    camera = opts;
    return unmountCamera;
  },
};

let root: HTMLElement;
const unmounts: (() => void)[] = [];
async function mount(room: StudentRoom, opts: StudentViewOptions = {}) {
  const el = root.appendChild(document.createElement("div"));
  unmounts.push(mountStudentView(el, room, { deps, ...opts }));
  await Promise.resolve();
  await vi.waitFor(() => expect(el.querySelector<HTMLElement>(".sv-mic")!.hidden).toBe(false));
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
  return { el, $ };
}

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  root.remove();
  vi.useRealTimers();
});

describe("captions", () => {
  it("shows the German original until the translation arrives, in the same node", async () => {
    const { room, set } = fakeRoom("uk", { captions: [caption("1", "Guten Morgen.")] });
    const { $ } = await mount(room);
    const main = $(".sv-main");
    expect(main.textContent).toBe("Guten Morgen.");
    expect(main.lang).toBe("de");
    expect($(".sv-note").textContent).toBe(STRINGS.uk.pending);
    expect($("[aria-live=polite].visually-hidden").textContent).toBe("");

    set({ captions: [caption("1", "Guten Morgen.", { uk: "Доброго ранку." })] });
    expect($(".sv-main")).toBe(main);
    expect(main.textContent).toBe("Доброго ранку.");
    expect(main.lang).toBe("uk-UA");
    expect($(".sv-note").hidden).toBe(true);
    expect($(".sv-german").textContent).toBe("Guten Morgen.");
  });

  it("stops promising a translation that does not come", async () => {
    const { room } = fakeRoom("uk", { captions: [caption("1", "Hallo.")] });
    const { $ } = await mount(room);
    vi.useFakeTimers({ now: Date.now() + 20_000 });
    $(".sv-switch").click();
    expect($(".sv-note").textContent).toBe(STRINGS.uk.onlyGerman);
    expect($("[aria-live=polite].visually-hidden").textContent).toBe("Hallo.");
  });

  it("announces each finished sentence once, and not the whole past lesson", async () => {
    const past = [caption("1", "A", { en: "one" }), caption("2", "B", { en: "two" })];
    const { room, set } = fakeRoom("en", { captions: past });
    const { $ } = await mount(room);
    const live = $("[aria-live=polite].visually-hidden");
    expect(live.textContent).toBe("two");
    const node = live.firstChild;
    set({ interim: "noch" });
    expect(live.firstChild).toBe(node);
    set({ captions: [...past, caption("3", "C", { en: "three" })] });
    expect(live.textContent).toBe("three");
  });

  it("sets lang and dir per text for Arabic and isolates German words", async () => {
    const { room } = fakeRoom("ar", { captions: [caption("1", "Der Bruch.", { ar: "هذا كسر (der Bruch) هنا" })] });
    const { $ } = await mount(room);
    expect($(".sv-in").dir).toBe("rtl");
    expect([$(".sv-main").dir, $(".sv-main").lang]).toEqual(["rtl", "ar-SY"]);
    expect([$(".sv-german").dir, $(".sv-german").lang]).toEqual(["ltr", "de"]);
    const bdi = $(".sv-main bdi");
    expect([bdi.textContent, bdi.getAttribute("dir"), bdi.getAttribute("lang")]).toEqual(["der Bruch", "ltr", "de"]);
  });

  it("never turns text into HTML", async () => {
    const evil = '<img src=x onerror="alert(1)">';
    for (const lang of ["ar", "de-simple", "en"] as const) {
      const { room } = fakeRoom(lang, {
        captions: [caption("1", `${evil} Bruch`), caption("2", `${evil} Bruch`, { [lang]: `${evil} Bruch` })],
        interim: evil,
        sent: [{ id: "1", kind: "question", text: evil, at: 0 }],
      });
      const { el, $ } = await mount(room);
      expect(el.querySelector("img")).toBeNull();
      expect($(".is-newest .sv-main").textContent).toContain(evil);
    }
  });

  it("toggles 'not understood' for the pressed sentence", async () => {
    const { room } = fakeRoom("tr", { captions: [caption("1", "A", { tr: "a" }), caption("2", "B", { tr: "b" })] });
    const { el, $ } = await mount(room);
    const [first, second] = el.querySelectorAll<HTMLButtonElement>(".sv-unclear");
    expect(second.textContent).toContain(STRINGS.tr.unclearAnon);
    first.click();
    expect(room.toggleUnclear).toHaveBeenLastCalledWith("1");
    expect([first, second].map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect($(".sv-cap").classList.contains("is-marked")).toBe(true);
    first.click();
    expect(first.getAttribute("aria-pressed")).toBe("false");
  });

  it("explains school terms: on tap, and right away in easy German", async () => {
    const ar = await mount(fakeRoom("ar", { captions: [caption("1", "Ein Bruch.", { ar: "كسر" })] }).room);
    const chip = ar.$(".sv-chip");
    expect(chip.textContent).toBe("der Bruchالكسر");
    expect(ar.$(".sv-explain").hidden).toBe(true);
    chip.click();
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(ar.$(".sv-explain").textContent).toContain(BRUCH.simple);

    const easy = await mount(fakeRoom("de-simple", { captions: [caption("1", "Ein Bruch.", { "de-simple": "Das ist ein Bruch." })] }).room);
    expect(easy.$(".sv-main .sv-term").textContent).toBe("Bruch");
    expect(easy.$(".sv-explain").textContent).toBe(BRUCH.simple);
  });
});

describe("asking", () => {
  it("keeps the draft and the focus while captions, connection and language change", async () => {
    const { room, set } = fakeRoom("pl");
    const { $ } = await mount(room);
    $(".sv-act-ask").click();
    const field = $<HTMLTextAreaElement>(".sv-field");
    expect(document.activeElement).toBe(field);
    field.value = "Co to jest";
    set({ captions: [caption("1", "Hallo", { pl: "Cześć" })], interim: "und" });
    set({ status: "lost" });
    set({ lang: "ru" });
    expect($(".sv-field")).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("Co to jest");

    $(".sv-send").click();
    expect(room.ask).not.toHaveBeenCalled();
    expect(field.value).toBe("Co to jest");
    expect($(".sv-status").textContent).toBe(STRINGS.ru.notSent);

    set({ status: "open" });
    $(".sv-send").click();
    expect(room.ask).toHaveBeenCalledWith("Co to jest");
    expect(field.value).toBe("");
    expect($(".sv-status").textContent).toBe(STRINGS.ru.sent);
    expect($(".sv-sent").textContent).toBe("Co to jest");
  });

  it("adds speech to the typed text and stops at 300 characters", async () => {
    const { $ } = await mount(fakeRoom("en").room);
    $(".sv-act-ask").click();
    const field = $<HTMLTextAreaElement>(".sv-field");
    field.value = "Why";
    $(".sv-mic").click();
    expect($(".sv-hint").hidden).toBe(false);
    recognizer.onInterim("is");
    expect(field.value).toBe("Why is");
    recognizer.onFinal("is it so");
    recognizer.onState("idle" as never);
    expect(field.value).toBe("Why is it so");
    $(".sv-mic").click();
    recognizer.onFinal("x".repeat(400));
    expect(field.value.length).toBe(300);
  });

  it("does not take the focus into the field on the demo page", async () => {
    const { $ } = await mount(fakeRoom("en").room, { compact: true });
    $(".sv-act-ask").click();
    expect(document.activeElement).not.toBe($(".sv-field"));
  });
});

describe("signing", () => {
  it("shows what the teacher saw, only if it was sent", async () => {
    const { room, set } = fakeRoom("de-simple");
    const { $ } = await mount(room);
    $(".sv-act-sign").click();
    await vi.waitFor(() => expect(camera).toBeDefined());
    camera.onSign({ gloss: "FRAGE", de: "Ich habe eine Frage." });
    expect(room.sign).toHaveBeenCalledTimes(1);
    expect($(".sv-saw").textContent).toBe("Die Lehrkraft sieht: Ich habe eine Frage.");
    set({ status: "lost" });
    camera.onSign({ gloss: "JA", de: "Ja." });
    expect(room.sign).toHaveBeenCalledTimes(1);
    expect($(".sv-saw").textContent).toBe(STRINGS["de-simple"].signNotSent);
    set({ ended: true });
    expect(unmountCamera).toHaveBeenCalled();
    expect($(".sv-end").hidden).toBe(false);
  });

  it("can be left out", async () => {
    const { el } = await mount(fakeRoom("en").room, { camera: false });
    expect(el.querySelector(".sv-act-sign")).toBeNull();
  });
});

describe("states", () => {
  it("names every state and suggests checking the code after a while", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const onLeave = vi.fn();
    const { room, set } = fakeRoom("en", { status: "connecting" });
    const el = root.appendChild(document.createElement("div"));
    unmounts.push(mountStudentView(el, room, { deps, onLeave }));
    const empty = el.querySelector<HTMLElement>(".sv-empty")!;
    expect(empty.textContent).toContain(STRINGS.en.connecting);
    set({ status: "open" });
    expect(empty.textContent).toContain(STRINGS.en.waitTitle);
    vi.advanceTimersByTime(13_000);
    expect(empty.textContent).toContain(STRINGS.en.noAnswer);
    empty.querySelector("button")!.click();
    expect(onLeave).toHaveBeenCalled();
    set({ captions: [caption("1", "Hallo")], status: "lost" });
    expect(empty.hidden).toBe(true);
    expect(el.querySelector(".sv-banner")!.textContent).toBe(STRINGS.en.lost);
  });

  it("runs several times on one page without shared ids and cleans up", async () => {
    const fakes = [fakeRoom("ar", { captions: [caption("1", "Bruch")] }), fakeRoom("uk", { captions: [caption("1", "Bruch")] })];
    for (const f of fakes) await mount(f.room, { compact: true });
    const ids = [...root.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const unmount of unmounts.splice(0)) unmount();
    expect(fakes.map((f) => f.subs.size)).toEqual([0, 0]);
    expect(root.querySelector(".sv")).toBeNull();
  });
});

describe("texts", () => {
  it("has every string in every language", () => {
    const keys = Object.keys(STRINGS.en).sort();
    for (const lang of LANGS) {
      expect(Object.keys(STRINGS[lang]).sort()).toEqual(keys);
      for (const [key, text] of Object.entries(STRINGS[lang])) {
        expect(text.trim(), `${lang}.${key}`).not.toBe("");
      }
    }
  });

  it("keeps formulas in board order inside Arabic", () => {
    const runs = isolateLtr("مثال 3 + 4 = 7 و Buch 5.").filter((n) => typeof n !== "string") as HTMLElement[];
    expect(runs.map((n) => n.textContent)).toEqual(["3 + 4 = 7", "Buch 5"]);
  });

  it("marks whole words only", () => {
    const out = highlightTerms("Bruchrechnung mit Bruch.", [BRUCH]);
    expect(out.map((n) => (typeof n === "string" ? n : `[${n.textContent}]`))).toEqual(["Bruchrechnung mit ", "[Bruch]", "."]);
  });
});

describe("join page", () => {
  it("reads codes from typing, pasting, links and Arabic digits", () => {
    expect(["12 34", "٤٨٢٧", "https://x.app/join/9051?a=1", "12a", "123456"].map(parseCode)).toEqual(["1234", "4827", "9051", "12", "1234"]);
    expect(["https://x.app/class2026/join/?code=9051", "x.app/join?a=1&code=9051"].map(parseCode)).toEqual(["9051", "9051"]);
  });

  it("opens the language list from both kinds of link and keeps an address that a static host can serve", () => {
    const root = document.createElement("div");
    document.body.append(root);
    for (const [path, param] of [["/join/?code=9051", undefined], ["/join/9051", "9051"]] as const) {
      history.replaceState(null, "", path);
      const leave = studentPage(root, param);
      expect(root.querySelectorAll(".sv-lang")).toHaveLength(LANGS.length);
      expect(location.pathname + location.search).toBe("/join/?code=9051");
      leave?.();
    }
  });

  it("asks for the code when the link has none, then shows the languages", () => {
    history.replaceState(null, "", "/join/?code=12");
    const root = document.createElement("div");
    document.body.append(root);
    const leave = studentPage(root, undefined);
    const input = root.querySelector<HTMLInputElement>(".sv-code input")!;
    expect(location.search).toBe("");
    input.value = "4821";
    input.dispatchEvent(new Event("input"));
    expect(root.querySelector(".sv-code")).toBeNull();
    expect(location.search).toBe("?code=4821");
    root.querySelector<HTMLElement>(".sv-back")!.click();
    expect(root.querySelector(".sv-code")).not.toBeNull();
    leave?.();
  });

  it("guesses the language of the phone", () => {
    expect([["uk-UA"], ["de-DE", "ar"], ["fr", "tr"], ["fr"], []].map(guessLang)).toEqual(["uk", "de-simple", "tr", "en", "en"]);
  });
});
