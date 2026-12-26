import "../landing/site.css";
import "./teacher.css";
import { newRoomCode, openTeacherBus, realtimeMode } from "../bus/index";
import type { Page } from "../main";
import { createTeacherRoom } from "../room/teacher";
import { h } from "../shared/dom";
import type { TeacherRoom, Translator } from "../shared/types";
import { joinUrl as joinPath } from "../shared/url";
import { createCloud, type Cloud } from "../translate/cloud";
import { createTranslator } from "../translate/index";
import { logo } from "../landing/site";
import { mountJoinScreen } from "./join-screen";
import { STRINGS, type Ui } from "./strings";
import { mountTeacherView } from "./view";

export const teacherPage: Page = (root) => {
  let ui: Ui = navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
  const onUi = (next: Ui) => {
    ui = next;
    document.documentElement.lang = next;
  };
  onUi(ui);

  let room: TeacherRoom | undefined;
  let unmount = () => {};
  let teaching = false;
  let gone = false;

  async function open() {
    const t = STRINGS[ui];
    const host = h("div", { class: "tv-message site paper", role: "status" }, logo(), h("p", {}, t.opening));
    root.replaceChildren(host);
    try {
      const cloud = createCloud();
      const translator = createTranslator(cloud);
      const code = await newRoomCode();
      if (gone) return;
      room = createTeacherRoom({ code, bus: openTeacherBus(code), translate: translator.translate });
      showJoin(room, translator, cloud);
    } catch (err) {
      console.error(err);
      host.replaceChildren(logo(), h("p", {}, t.roomFailed), h("button", { class: "site-btn site-btn-main", type: "button", onclick: () => void open() }, t.retry));
    }
  }

  function showJoin(current: TeacherRoom, translator: Translator, cloud: Cloud) {
    const joinUrl = location.origin + joinPath(current.state.code);
    const phonesCanJoin = realtimeMode() !== "this-browser";
    const onStart = () => {
      unmount();
      teaching = true;
      unmount = mountTeacherView(root, current, { ui, joinUrl, translator, cloud, onUi, phonesCanJoin });
      root.querySelector<HTMLElement>(".tv-mic:enabled, .tv-input")?.focus();
    };
    root.replaceChildren();
    unmount = mountJoinScreen(root, current, { ui, joinUrl, translator, onUi, onStart, phonesCanJoin });
  }

  const askBeforeLeaving = (e: BeforeUnloadEvent) => {
    if (teaching && room && !room.state.ended) e.preventDefault();
  };
  const leave = () => {
    gone = true;
    unmount();
    if (room && !room.state.ended) room.end();
    room?.close();
  };
  // The browser's back button would bring back a dead room from its page cache.
  const revive = (e: PageTransitionEvent) => {
    if (e.persisted) location.reload();
  };
  addEventListener("beforeunload", askBeforeLeaving);
  addEventListener("pagehide", leave);
  addEventListener("pageshow", revive);
  void open();

  return () => {
    removeEventListener("beforeunload", askBeforeLeaving);
    removeEventListener("pagehide", leave);
    removeEventListener("pageshow", revive);
    leave();
  };
};
