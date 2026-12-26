/**
 * The real app on the devices of the start page. Rooms in memory, translations from the sample lesson,
 * the same teacher and student views as in class. Loaded after the text of the page is on the screen.
 */
import "../signs/camera.css";
import "./devices.css";
import { createMemoryRoom } from "../bus/memory";
import { scriptedTranslate, wait } from "../demo/classroom";
import { QUESTION, SENTENCES, SIGN, type SentenceId } from "../demo/lesson";
import { createStudentRoom } from "../room/student";
import { createTeacherRoom } from "../room/teacher";
import { h } from "../shared/dom";
import type { Lang } from "../shared/langs";
import type { DownMessage, StudentBus, StudentRoom, TeacherRoom } from "../shared/types";
import { SIGNS } from "../signs/vocab";
import { defaultDeps, type MountSignCamera } from "../student/deps";
import { mountStudentView } from "../student/view";
import { mountTeacherView } from "../teacher/view";
import { appUrl } from "../shared/url";

/** The memory bus delivers after 5 ms. */
const DELIVERED_MS = 12;
const JOIN_TIMEOUT_MS = 2000;

export interface Scene {
  play(): void;
  pause(): void;
  close(): void;
}

/** Runs while the tab is visible. Browsers slow the timers of hidden tabs down, and nobody should count as gone because of that. */
let hiddenSince = 0;
let hiddenFor = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenSince = Date.now();
  else if (hiddenSince) {
    hiddenFor += Date.now() - hiddenSince;
    hiddenSince = 0;
  }
});
const now = () => (hiddenSince || Date.now()) - hiddenFor;

interface Room {
  teacher: TeacherRoom;
  students: StudentRoom[];
  close(): void;
}

/** Translated captions arrive a little later on every next phone. The German text is there at once, as in class. */
const later = (bus: StudentBus, ms: () => number): StudentBus => ({
  ...bus,
  onMessage: (cb) =>
    bus.onMessage((message: DownMessage) => {
      if (ms() && message.type === "caption" && Object.keys(message.caption.t).length) setTimeout(() => cb(message), ms());
      else cb(message);
    }),
});

/** A class that has already heard `said`. Resolves once everybody is in and has read everything. */
async function openRoom(langs: Lang[], said: SentenceId[], pace: { translate: number; phone: number } = { translate: 0, phone: 0 }): Promise<Room> {
  let ready = false;
  const memory = createMemoryRoom();
  const translate = scriptedTranslate({ delay: () => (ready ? pace.translate : 0), onUnknown: () => {} });
  const teacher = createTeacherRoom({ code: "2026", bus: memory.teacher(), translate, now });
  const students = langs.map((lang, i) => createStudentRoom({ bus: later(memory.student(), () => (ready ? i * pace.phone : 0)), lang, now }));
  for (let waited = 0; teacher.state.students < langs.length && waited < JOIN_TIMEOUT_MS; waited += DELIVERED_MS) await wait(DELIVERED_MS);
  for (const id of said) await teacher.say(SENTENCES[id].de);
  await wait(2 * DELIVERED_MS);
  ready = true;
  return {
    teacher,
    students,
    close() {
      for (const student of students) student.close();
      teacher.close();
    },
  };
}

const teacherView = (root: HTMLElement, room: Room, compact: boolean) => mountTeacherView(root, room.teacher, { ui: "en", joinUrl: location.origin + appUrl("join"), compact, speech: false });
const studentView = (root: HTMLElement, student: StudentRoom, signCamera?: MountSignCamera) =>
  mountStudentView(root, student, {
    compact: true,
    deps: { speech: async () => ({ ...(await defaultDeps.speech()), canRecognize: () => false }), ...(signCamera && { signCamera: async () => signCamera }) },
  });

/** Walks through its steps in a circle, one at a time, and can stop anywhere. */
function loop(steps: { after: number; run(): void }[]) {
  let i = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => {
    timer = setTimeout(() => {
      steps[i]!.run();
      i = (i + 1) % steps.length;
      next();
    }, steps[i]!.after);
  };
  return {
    play: () => void (timer ?? next()),
    pause() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

const HERO_LANGS: Lang[] = ["ar", "uk", "de-simple"];
const WORD_MS = 260;
const READ_MS = 5200;

/** The teacher says a sentence, and one phone after the other shows it. */
export async function heroScene(laptop: HTMLElement, phones: HTMLElement[]): Promise<Scene> {
  const room = await openRoom(HERO_LANGS, ["today", "parts"], { translate: 500, phone: 650 });
  const cleanups = [teacherView(laptop, room, false), ...phones.map((phone, i) => studentView(phone, room.students[i]!))];
  const { play, pause } = loop(
    (["common", "same", "easy", "homework", "today", "parts"] as const).flatMap((id) => {
      const words = SENTENCES[id].de.split(" ");
      return [
        ...words.slice(0, -1).map((_, i) => ({ after: i ? WORD_MS : READ_MS, run: () => room.teacher.interim(words.slice(0, i + 1).join(" ")) })),
        { after: WORD_MS, run: () => void room.teacher.say(SENTENCES[id].de) },
      ];
    }),
  );
  return {
    play,
    pause,
    close() {
      pause();
      for (const fn of cleanups) fn();
      room.close();
    },
  };
}

/** What the phone offers next to the camera. There is no camera on this page, and nothing here shows how a sign is made. */
const phrases: MountSignCamera = (root) => {
  const shown = ["LANGSAM"];
  root.append(
    h("div", { class: "sc-root on-ink" }, h("div", { class: "sc-inner" }, h("div", { class: "sc-phrases", lang: "de" }, ...SIGNS.filter((s) => shown.includes(s.gloss)).map((s) => h("button", { type: "button", class: "sc-phrase" }, s.de))))),
  );
  return () => root.replaceChildren();
};

/** A sign arrives at the teacher. It is already there, and arrives once more when the reader gets here. */
export async function signScene(phone: HTMLElement, screen: HTMLElement): Promise<Scene> {
  const room = await openRoom(["de-simple"], ["common"]);
  const student = room.students[0]!;
  let send = () => {};
  const cleanups = [
    teacherView(screen, room, true),
    studentView(phone, student, (root, opts) => {
      send = () => opts.onSign({ gloss: SIGN.gloss, de: SIGN.de });
      return phrases(root, opts);
    }),
  ];
  phone.querySelector<HTMLElement>(".sv-act-sign")?.click();
  await wait(DELIVERED_MS);
  send();
  await wait(2 * DELIVERED_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let played = false;
  return {
    play() {
      if (played) return;
      played = true;
      for (const item of room.teacher.state.inbox) room.teacher.dismiss(item.id);
      timer = setTimeout(() => send(), 1100);
    },
    pause() {},
    close() {
      clearTimeout(timer);
      for (const fn of cleanups) fn();
      room.close();
    },
  };
}

/** The visitor is one of four students. Two others have already tapped the last sentence. */
export async function unclearScene(phone: HTMLElement, radar: HTMLElement, onCount: (n: number, of: number) => void): Promise<Scene> {
  const room = await openRoom(["en", "ar", "tr", "uk"], ["today", "parts", "again", "task", "common"]);
  const [me, ...others] = room.students;
  const mark = (student: StudentRoom, id: SentenceId) => student.toggleUnclear(student.state.captions.find((c) => c.de === SENTENCES[id].de)!.id);
  mark(others[0]!, "parts");
  mark(others[0]!, "common");
  mark(others[1]!, "common");
  await wait(2 * DELIVERED_MS);
  const cleanups = [
    teacherView(radar, room, true),
    studentView(phone, me!),
    room.teacher.subscribe(({ captions, students }) => onCount(captions.at(-1)?.unclear ?? 0, students)),
  ];
  // The visitor is the student who taps the last sentence, nothing else.
  for (const el of phone.querySelectorAll(".sv-head, .sv-cap:not(.is-newest)")) el.toggleAttribute("inert", true);
  return {
    play() {},
    pause() {},
    close() {
      for (const fn of cleanups) fn();
      room.close();
    },
  };
}

/** A question on its way from Ukrainian to German. */
export async function questionScene(phone: HTMLElement, screen: HTMLElement): Promise<Scene> {
  const room = await openRoom(["uk"], ["common"]);
  room.students[0]!.ask(QUESTION.t.uk);
  await wait(3 * DELIVERED_MS);
  const cleanups = [teacherView(screen, room, true), studentView(phone, room.students[0]!)];
  phone.querySelector<HTMLElement>(".sv-act-ask")?.click();
  // The phone still shows what was typed.
  const field = phone.querySelector("textarea");
  if (field) {
    field.value = QUESTION.t.uk;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return {
    play() {},
    pause() {},
    close() {
      for (const fn of cleanups) fn();
      room.close();
    },
  };
}
