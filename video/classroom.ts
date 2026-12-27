/** The real rooms and the real views of the app, with a scripted microphone. No server, no camera, no network. */
import { createMemoryRoom } from "../src/bus/memory";
import { scriptedTranslate, wait } from "../src/demo/classroom";
import { QUESTION, SENTENCES, type SentenceId } from "../src/demo/lesson";
import { createStudentRoom } from "../src/room/student";
import { createTeacherRoom } from "../src/room/teacher";
import { h } from "../src/shared/dom";
import type { Lang } from "../src/shared/langs";
import type { DownMessage, StudentBus, StudentRoom, TeacherRoom } from "../src/shared/types";
import { defaultDeps, type MountSignCamera } from "../src/student/deps";
import { mountStudentView } from "../src/student/view";
import { mountTeacherView } from "../src/teacher/view";

export { QUESTION, SENTENCES, wait, type Lang, type SentenceId };

// ---- the microphone: hears exactly the words of the script and hands them to the recogniser of the app ----

type Result = { isFinal: boolean; 0: { transcript: string } };
class ScriptedRecognition {
  static current: ScriptedRecognition | null = null;
  static available = async () => "available";
  onstart: (() => void) | null = null;
  onresult: ((e: { results: Result[] }) => void) | null = null;
  onend: (() => void) | null = null;
  results: Result[] = [];
  start() {
    ScriptedRecognition.current = this;
    setTimeout(() => this.onstart?.(), 10);
  }
  stop() {
    if (ScriptedRecognition.current === this) ScriptedRecognition.current = null;
    setTimeout(() => this.onend?.(), 10);
  }
}
const replace = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true });
replace("SpeechRecognition", ScriptedRecognition);
replace("webkitSpeechRecognition", ScriptedRecognition);
/** The sound of the film is mixed later. Here "speaking" only takes time. */
replace("SpeechSynthesisUtterance", class { constructor(readonly text: string) {} });
replace(
  "speechSynthesis",
  Object.assign(new EventTarget(), {
    getVoices: () => [{ lang: "de-DE", localService: true }],
    speak: (utterance: { onend?: () => void }) => void setTimeout(() => utterance.onend?.(), 1600),
    cancel() {},
  }),
);

export function hear(text: string, final = false) {
  const rec = ScriptedRecognition.current;
  if (!rec) throw new Error("film: the microphone is off");
  if (rec.results.at(-1)?.isFinal === false) rec.results.pop();
  rec.results.push({ isFinal: final, 0: { transcript: text } });
  rec.onresult?.({ results: rec.results });
}

// ---- rooms ----

/** 10:02 on the clock of the lesson. Independent of the real time, so every render shows the same. */
const LESSON = new Date(2027, 0, 11, 10, 2).getTime();
let lessonTime = LESSON;
export const setFilmTime = (seconds: number) => void (lessonTime = LESSON + 7 * 60_000 + seconds * 1000);

export interface Room {
  teacher: TeacherRoom;
  students: StudentRoom[];
  /** Seconds until phone i gets the translated version of a new sentence. */
  delays: number[];
}

const later = (bus: StudentBus, seconds: () => number): StudentBus => ({
  ...bus,
  onMessage: (cb) =>
    bus.onMessage((message: DownMessage) => {
      if (seconds() && message.type === "caption" && Object.keys(message.caption.t).length) setTimeout(() => cb(message), seconds() * 1000);
      else cb(message);
    }),
});

/** A class that has already heard `said`. */
export async function openRoom(langs: Lang[], said: SentenceId[]): Promise<Room> {
  const now = () => lessonTime;
  lessonTime = LESSON;
  const memory = createMemoryRoom();
  const onUnknown = () => console.error("film: no translation for this text");
  const teacher = createTeacherRoom({ code: "2026", bus: memory.teacher(), translate: scriptedTranslate({ delay: () => 0, onUnknown }), now });
  const delays = langs.map(() => 0);
  const students = langs.map((lang, i) => createStudentRoom({ bus: later(memory.student(), () => delays[i]!), lang, now }));
  while (teacher.state.students < langs.length) await wait(12);
  for (const id of said) {
    await teacher.say(SENTENCES[id].de);
    lessonTime += 60_000;
  }
  setFilmTime(0);
  await wait(700);
  return { teacher, students, delays };
}

export function mountTeacher(root: HTMLElement, room: Room, opts: { compact?: boolean; mic?: boolean } = {}) {
  mountTeacherView(root, room.teacher, { ui: "en", joinUrl: "https://swulfen13.github.io/classbridge/join", compact: opts.compact ?? false, speech: !opts.compact });
  if (opts.mic) root.querySelector<HTMLElement>(".tv-mic")!.click();
}

export function mountStudent(root: HTMLElement, student: StudentRoom, signCamera?: MountSignCamera) {
  mountStudentView(root, student, {
    compact: true,
    deps: { speech: async () => ({ ...(await defaultDeps.speech()), canRecognize: () => false }), ...(signCamera && { signCamera: async () => signCamera }) },
  });
}

/** Draws every text of the film once, so all fonts are there before the first picture. */
export async function loadFonts(root: HTMLElement) {
  const all = [...Object.values(SENTENCES), QUESTION].flatMap((s) => [s.de, ...Object.values(s.t)]).join(" ");
  const names = "The quick brown fox äöüß ĄąĆćĘęŁłŃńÓóŚśŹźŻż ăâîșț ğışçöü العربية Українська Türkçe Русский Polski Română English";
  const box = h("div", { class: "f-fonts" });
  for (const font of ["Gabarito Variable", "Atkinson Hyperlegible Next Variable", "Noto Sans Variable", "Noto Sans Arabic Variable"])
    for (const weight of [400, 700]) {
      const p = h("p", {}, `${all} ${names}`);
      p.style.font = `${weight} 10px "${font}"`;
      box.append(p);
    }
  root.append(box);
  for (let i = 0; i < 3; i++) {
    void box.offsetHeight;
    await document.fonts.ready;
    await wait(60);
  }
  box.remove();
}
