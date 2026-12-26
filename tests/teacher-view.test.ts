// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxItem, TeacherCaption, TeacherRoom, TeacherState, Translator } from "../src/shared/types";
import { hottest, markOf } from "../src/teacher/radar";
import { mountJoinScreen } from "../src/teacher/join-screen";
import { mountTeacherView } from "../src/teacher/view";

const caption = (id: string, unclear = 0, de = `Satz ${id}.`): TeacherCaption => ({ id, de, t: {}, at: 1, unclear });
const sign = (id: string, at = 1): InboxItem => ({ kind: "sign", id, at, gloss: "WIEDERHOLEN", de: `Bitte ${id}.` });

function fakeRoom(initial: Partial<TeacherState> = {}) {
  let state: TeacherState = {
    code: "4821", status: "open", students: 12, langs: { ar: 2 }, captions: [], interim: "", inbox: [], translateError: null, ended: false, ...initial,
  };
  const subs = new Set<(s: TeacherState) => void>();
  const set = (patch: Partial<TeacherState>) => {
    state = { ...state, ...patch };
    for (const cb of subs) cb(state);
  };
  const room = {
    get state() {
      return state;
    },
    subscribe(cb: (s: TeacherState) => void) {
      subs.add(cb);
      cb(state);
      return () => subs.delete(cb);
    },
    say: vi.fn(async () => {}),
    interim: vi.fn(),
    dismiss: vi.fn((id: string) => set({ inbox: state.inbox.filter((i) => i.id !== id) })),
    end: vi.fn(() => set({ ended: true })),
    close: vi.fn(),
  } satisfies TeacherRoom;
  return { room, set };
}

let unmount = () => {};
const mount = (room: TeacherRoom, opts: Partial<Parameters<typeof mountTeacherView>[2]> = {}) => {
  unmount = mountTeacherView(document.body, room, { ui: "de", joinUrl: "http://x.test/join/?code=4821", ...opts });
};
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

beforeEach(() => document.body.replaceChildren());
afterEach(() => unmount());

describe("radar privacy", () => {
  it("shows numbers only from three students on", () => {
    expect(markOf(1, 1)).toEqual({ kind: "some" });
    expect(markOf(2, 2)).toEqual({ kind: "some" });
    expect(markOf(1, 3)).toEqual({ kind: "count", n: 1, of: 3 });
    expect(markOf(0, 2)).toEqual({ kind: "none" });
  });

  it("never counts more marks than students in the room", () => {
    expect(markOf(5, 4)).toEqual({ kind: "count", n: 4, of: 4 });
  });

  it("does not give the number away through height or order in a small class", () => {
    const captions = [caption("a", 2), caption("b", 1)];
    expect(hottest(captions, 2, () => true)?.id).toBe("b"); // the newest, not the most marked
    const { room } = fakeRoom({ students: 2, captions });
    mount(room);
    const heights = [...document.querySelectorAll<HTMLElement>(".tv-fill")].map((el) => el.style.blockSize || el.getAttribute("style"));
    expect(new Set(heights).size).toBe(1);
    expect(heights[0]).toContain("50%");
    expect($(".tv-radar").outerHTML + $(".tv-stage").outerHTML).not.toMatch(/\d von \d/);
  });

  it("points at the most marked sentence until the teacher dealt with it", () => {
    const { room, set } = fakeRoom({ captions: [caption("a", 2), caption("b", 5), caption("c", 1)] });
    mount(room);
    expect($(".tv-hot-count").textContent).toBe("5 von 12");
    $(".tv-again").click();
    expect(room.say).toHaveBeenCalledWith("Satz b.");
    expect($(".tv-hot-text").textContent).toBe("Satz a.");
    set({ captions: [caption("a", 2), caption("b", 6), caption("c", 1)] });
    expect($(".tv-hot-text").textContent).toBe("Satz b."); // somebody new is lost
  });
});

describe("updates", () => {
  it("keep focus and text while typing", () => {
    const { room, set } = fakeRoom({ captions: [caption("a")] });
    mount(room);
    const input = $<HTMLInputElement>(".tv-input");
    input.focus();
    input.value = "Wir machen jetzt";
    set({ captions: [caption("a", 3), caption("b")], inbox: [sign("s1")], interim: "Und nun", students: 13 });
    expect(document.activeElement).toBe(input);
    expect($(".tv-input")).toBe(input);
    expect(input.value).toBe("Wir machen jetzt");
  });

  it("keep the same nodes and move the focus on when an item is done", () => {
    const { room, set } = fakeRoom({ inbox: [sign("s1", 1), sign("s2", 2)] });
    mount(room);
    const [second, first] = document.querySelectorAll<HTMLElement>(".tv-done");
    set({ students: 11 });
    expect(document.querySelectorAll(".tv-done")[1]).toBe(first);
    second.focus();
    second.click();
    expect(room.dismiss).toHaveBeenCalledWith("s2");
    expect(document.activeElement).toBe(first);
    first.click();
    expect(document.activeElement).toBe($(".tv-inbox .tv-title"));
  });

  it("announce new signs, not the ones that were already there", () => {
    const { room, set } = fakeRoom({ inbox: [sign("alt")] });
    mount(room);
    expect($("[aria-live]").textContent).toBe("");
    set({ inbox: [sign("alt"), sign("neu", 2)] });
    expect($("[aria-live]").textContent).toBe("Neue Gebärde: Bitte neu.");
  });

  it("switch the language without losing the typed text", () => {
    const { room } = fakeRoom();
    mount(room);
    $<HTMLInputElement>(".tv-input").value = "Halb fertig";
    $(".tv-head-actions .btn").click();
    expect($(".tv-inbox .tv-title").textContent).toBe("From the students");
    expect($<HTMLInputElement>(".tv-input").value).toBe("Halb fertig");
  });
});

describe("content", () => {
  it("never treats text as HTML", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const { room, set } = fakeRoom({ captions: [caption("a", 4, evil)], interim: evil });
    mount(room);
    set({
      inbox: [
        { kind: "question", id: "q", at: 1, lang: "ar", original: evil, de: evil + "!" },
        { kind: "sign", id: "s", at: 2, gloss: evil, de: evil },
      ],
    });
    expect(document.querySelector("img")).toBeNull();
    expect($(".tv-cap .tv-bar").textContent).toBe(evil);
  });

  it("marks the original question with its language and direction", () => {
    const { room } = fakeRoom({ inbox: [{ kind: "question", id: "q", at: 1, lang: "ar", original: "ما هذا؟", de: "Was ist das?" }] });
    mount(room);
    expect($(".tv-item-text").textContent).toBe("Was ist das?");
    expect($(".tv-item-sub").getAttribute("dir")).toBe("rtl");
    expect($(".tv-item-sub").getAttribute("lang")).toBe("ar-SY");
  });

  it("offers a missing language pack and hides the line once it is there", async () => {
    let ready = false;
    const translator: Translator = {
      translate: async () => ({ ok: false, error: "not_configured" }),
      support: async () => (ready ? "ready" : "download"),
      download: async (_, onProgress) => {
        onProgress(0.5);
        ready = true;
        return "ready";
      },
    };
    const { room } = fakeRoom({ translateError: "not_configured" });
    mount(room, { translator });
    await vi.waitFor(() => expect($("li.tv-notice").hidden).toBe(false));
    $("li.tv-notice .btn").click();
    await vi.waitFor(() => expect($("li.tv-notice").hidden).toBe(true));
  });

  it("tells a question that is being translated from one that failed", () => {
    const question = { kind: "question", id: "q", at: 1, lang: "uk", original: "Що це?", de: null } as const;
    const { room, set } = fakeRoom({ inbox: [question] });
    mount(room);
    expect($(".tv-item-sub").textContent).toBe("Wird übersetzt …");
    set({ inbox: [{ ...question, failed: true }] });
    expect($(".tv-item-text").textContent).toBe("Що це?");
    expect($(".tv-item-sub").textContent).toBe("Konnte nicht übersetzt werden");
  });

  it.each([["gemini", "Google Gemini"], ["claude", "Anthropic Claude"], [null, "bleibt auf diesem Computer"]] as const)(
    "says where sentences go: %s",
    async (provider, text) => {
      mount(fakeRoom().room, { cloud: { provider: async () => provider } });
      await vi.waitFor(() => expect($(".tv-composer").textContent).toContain(text));
    },
  );

  it("does not claim anything while the server cannot be asked", async () => {
    vi.useFakeTimers();
    try {
      const provider = vi.fn(async (): Promise<"gemini" | undefined> => undefined);
      mount(fakeRoom().room, { cloud: { provider } });
      await vi.advanceTimersByTimeAsync(0);
      expect($(".tv-composer").textContent).not.toContain("Übersetzung");
      provider.mockResolvedValue("gemini");
      await vi.advanceTimersByTimeAsync(5000);
      expect($(".tv-composer").textContent).toContain("Google Gemini");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves out microphone, header and overlays in compact mode", () => {
    const { room } = fakeRoom({ captions: [caption("a", 3)] });
    mount(room, { compact: true });
    expect(document.querySelector(".tv-head, .tv-composer, dialog")).toBeNull();
    expect($(".tv-hot-count").textContent).toBe("3 von 12");
  });

  it("shows that the lesson is over", () => {
    const { room } = fakeRoom();
    mount(room);
    room.end();
    expect($(".tv-ended").hidden).toBe(false);
    expect($(".tv-view").hidden).toBe(true);
  });
});

describe("start screen", () => {
  const ready = { translate: vi.fn(), support: vi.fn(async () => "ready" as const), download: vi.fn(async () => "ready" as const) } satisfies Translator;
  const open = (room: TeacherRoom, phonesCanJoin: boolean, onStart = () => {}) => {
    unmount = mountJoinScreen(document.body, room, { ui: "en", joinUrl: "http://x.test/app/join/?code=4821", translator: ready, phonesCanJoin, onUi: () => {}, onStart });
  };

  it("shows code, QR code and an address without the code when phones can join", () => {
    const onStart = vi.fn();
    open(fakeRoom().room, true, onStart);
    expect($(".tv-join-code").textContent).toBe("4821");
    expect($(".tv-qr svg")).not.toBeNull();
    expect($(".tv-join-url").textContent).toBe("x.test/app/join");
    expect($(".tv-student")).toBeNull();
    $(".tv-start").click();
    expect(onStart).toHaveBeenCalledOnce();
  });

  it("without a server offers a student window first and the lesson once somebody is in", () => {
    const popup = vi.spyOn(window, "open").mockReturnValue(null);
    const { room, set } = fakeRoom({ students: 0, langs: {} });
    open(room, false);
    const main = () => [...document.querySelectorAll(".site-btn-main")].map((b) => b.classList.contains("tv-start") ? "start" : "student");
    expect($(".tv-qr")).toBeNull();
    expect(main()).toEqual(["student"]);
    $(".tv-student").click();
    expect(popup.mock.calls[0]![0]).toBe("http://x.test/app/join/?code=4821");
    set({ students: 2, langs: { ar: 1, uk: 1 } });
    expect(main()).toEqual(["start"]);
    expect([...document.querySelectorAll<HTMLElement>(".tv-seat")].map((s) => s.dataset.lang)).toEqual(["ar", "uk", undefined]);
    set({ students: 1, langs: { uk: 1 } });
    expect([...document.querySelectorAll<HTMLElement>(".tv-seat")].map((s) => s.dataset.lang)).toEqual(["uk", undefined, undefined]);
    popup.mockRestore();
  });
});
