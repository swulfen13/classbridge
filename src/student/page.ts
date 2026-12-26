import type { Page } from "../main";
import "../landing/site.css";
import "./student.css";
import { logo } from "../landing/site";
import { h } from "../shared/dom";
import { LANG_INFO, LANGS, type Lang } from "../shared/langs";
import { joinUrl } from "../shared/url";
import { languageList } from "./picker";
import { STRINGS } from "./strings";
import { mountStudentView } from "./view";

/** Best guess for the texts before the student has chosen. A German phone gets easy German. */
export function guessLang(preferred: readonly string[]): Lang {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (base === "de") return "de-simple";
    const match = LANGS.find((l) => l === base);
    if (match) return match;
  }
  return "en";
}

/** Digits out of whatever was typed or pasted: "12 34", "٤٨٢٧" or the whole join link. */
export function parseCode(raw: string): string {
  const link = /\/join\/?(?:\?(?:[^#\s]*&)?code=)?(\d{4})(?!\d)/.exec(raw);
  if (link) return link[1];
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\D/g, "")
    .slice(0, 4);
}

/** Keeps the screen on. Phones drop the lock whenever the page is hidden, so it is taken again on return. */
export function keepAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let done = false;
  const take = async () => {
    if (done || document.visibilityState !== "visible" || (lock && !lock.released)) return;
    try {
      const next = await navigator.wakeLock?.request("screen");
      if (done) void next?.release();
      else lock = next ?? null;
    } catch {
      // Battery saver can refuse it. The lesson works anyway.
    }
  };
  document.addEventListener("visibilitychange", take);
  void take();
  return () => {
    done = true;
    document.removeEventListener("visibilitychange", take);
    void lock?.release();
  };
}

/** 100dvh ignores the on-screen keyboard, visualViewport does not. */
function fitKeyboard(el: HTMLElement): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const fit = () => {
    const keyboard = vv.scale === 1 && window.innerHeight - vv.height > 80;
    el.style.blockSize = keyboard ? `${vv.height}px` : "";
    if (keyboard) window.scrollTo(0, 0);
  };
  vv.addEventListener("resize", fit);
  return () => vv.removeEventListener("resize", fit);
}

export const studentPage: Page = (root, param) => {
  const guess = guessLang(navigator.languages ?? []);
  let leaveScreen = () => {};
  let gone = false;

  const page = h("div", { class: "sv-page site paper" });
  root.replaceChildren(page);
  /** Joining happens on paper, the lesson on a dark subtitle screen. The phone's own bars follow. */
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const setDark = (dark: boolean) => {
    page.classList.toggle("is-lesson", dark);
    document.body.style.background = dark ? "var(--ink)" : "var(--sheet)";
    if (themeColor) themeColor.content = dark ? "#101418" : "#ffffff";
  };
  document.title = "ClassBridge";
  const unfit = fitKeyboard(page);

  function screen(lang: Lang, ...children: (Node | false)[]): void {
    leaveScreen();
    leaveScreen = () => {};
    const { bcp47, dir } = LANG_INFO[lang];
    document.documentElement.lang = bcp47;
    setDark(false);
    page.dataset.dir = dir;
    page.replaceChildren(h("main", { class: "sv-join", lang: bcp47, dir }, h("div", { class: "sv-join-in" }, logo(), ...children)));
  }

  function askCode(): void {
    const s = STRINGS[guess];
    history.replaceState(null, "", joinUrl());
    const cells = [0, 1, 2, 3].map(() => h("span", { "aria-hidden": "true" }));
    const input = h("input", { inputmode: "numeric", autocomplete: "off", "aria-label": s.codeTitle, "aria-describedby": "sv-code-hint", dir: "ltr" });
    const draw = () =>
      cells.forEach((cell, i) => {
        cell.textContent = input.value[i] ?? "";
        cell.classList.toggle("is-filled", i < input.value.length);
        cell.classList.toggle("is-next", i === input.value.length);
      });
    input.addEventListener("input", () => {
      input.value = parseCode(input.value);
      draw();
      if (input.value.length === 4) chooseLang(input.value);
    });
    draw();
    screen(guess, h("h1", {}, s.codeTitle), h("div", { class: "sv-code", dir: "ltr" }, ...cells, input), h("p", { class: "sv-join-hint", id: "sv-code-hint" }, s.codeHint));
    input.focus();
  }

  function chooseLang(code: string, failed = false): void {
    const s = STRINGS[guess];
    // A reload must not ask for the code again.
    history.replaceState(null, "", joinUrl(code));
    const title = h("h1", { tabindex: "-1" }, s.langTitle);
    screen(
      guess,
      title,
      failed && h("p", { role: "alert" }, s.roomFailed),
      languageList({ first: guess, onPick: (lang) => void openLesson(code, lang) }),
      h("button", { type: "button", class: "site-link sv-back", onclick: askCode }, s.changeCode),
    );
    title.focus({ preventScroll: true });
  }

  let opening = false;
  async function openLesson(code: string, lang: Lang): Promise<void> {
    if (opening) return;
    opening = true;
    try {
      const [{ openStudentBus, realtimeMode }, { createStudentRoom }] = await Promise.all([import("../bus/index"), import("../room/student")]);
      if (gone) return;
      const room = createStudentRoom({ bus: openStudentBus(code), lang });
      leaveScreen();
      const host = h("main", { class: "sv-lesson" });
      const local = realtimeMode() === "this-browser" && h("p", { class: "sv-test", lang: LANG_INFO[lang].bcp47, dir: LANG_INFO[lang].dir }, STRINGS[lang].testMode);
      setDark(true);
      page.replaceChildren(...(local ? [local, host] : [host]));
      const unmount = mountStudentView(host, room, { onLeave: askCode });
      const setDocLang = room.subscribe((state) => (document.documentElement.lang = LANG_INFO[state.lang].bcp47));
      const sleep = keepAwake();
      leaveScreen = () => {
        sleep();
        setDocLang();
        unmount();
        room.close();
      };
    } catch (err) {
      console.error(err);
      if (!gone) chooseLang(code, true);
    } finally {
      opening = false;
    }
  }

  const code = param ?? new URLSearchParams(location.search).get("code") ?? "";
  if (/^\d{4}$/.test(code)) chooseLang(code);
  else askCode();

  return () => {
    gone = true;
    leaveScreen();
    unfit();
    page.remove();
  };
};
