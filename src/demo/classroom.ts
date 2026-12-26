import { createMemoryRoom } from "../bus/memory";
import { createStudentRoom } from "../room/student";
import { createTeacherRoom } from "../room/teacher";
import { LANGS, type AnyLang, type Lang } from "../shared/langs";
import type { StudentRoom, TeacherRoom, Translate } from "../shared/types";
import { PHONES, QUESTION, SENTENCES, SIGN, TIMELINE, type Event, type Sentence } from "./lesson";

/** The memory bus delivers after 5 ms. */
const DELIVERED_MS = 12;
const JOIN_TIMEOUT_MS = 2000;

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One teacher and four students, connected by the real rooms. */
export interface Classroom {
  teacher: TeacherRoom;
  students: StudentRoom[];
  /** Plays the part of an event that belongs to the rooms. Events that only move the screens do nothing here. */
  apply(event: Event): Promise<void> | void;
  close(): void;
}

const ALL: readonly Sentence[] = [...Object.values(SENTENCES), QUESTION];

const written = (text: string, lang: AnyLang): Sentence | undefined =>
  ALL.find((s) => (lang === "de" ? s.de : s.t[lang]) === text) ?? ALL.find((s) => s.de === text || LANGS.some((l) => s.t[l] === text));

/** Looks translations up instead of making them. For any other text it fails the way a real translator can fail. */
export function scriptedTranslate(opts: { delay(): number; onUnknown(): void }): Translate {
  return async ({ text, from, to }) => {
    const delay = opts.delay();
    if (delay) await wait(delay);
    const found = written(text, from);
    if (!found) {
      opts.onUnknown();
      return { ok: false, error: "failed" };
    }
    // English always comes along, so a juror who switches a phone to English reads it at once.
    const langs: AnyLang[] = from === "de" ? [...new Set([...to, "en" as const])] : to;
    return { ok: true, t: Object.fromEntries(langs.map((lang) => [lang, lang === "de" ? found.de : found.t[lang]])) };
  };
}

export function createClassroom(opts: { langs: readonly Lang[]; translate: Translate; now(): number }): Classroom {
  const memory = createMemoryRoom();
  const teacher = createTeacherRoom({ code: "2026", bus: memory.teacher(), translate: opts.translate, now: opts.now });
  const students = opts.langs.map((lang) => createStudentRoom({ bus: memory.student(), lang, now: opts.now }));

  function apply(event: Event): Promise<void> | void {
    switch (event.do) {
      case "interim":
        return teacher.interim(event.text);
      case "say":
        return teacher.say(SENTENCES[event.sentence].de);
      case "unclear": {
        const student = students[event.phone]!;
        const caption = [...student.state.captions].reverse().find((c) => c.de === SENTENCES[event.sentence].de);
        // The juror may have tapped it already.
        if (caption && !student.state.unclear.has(caption.id)) student.toggleUnclear(caption.id);
        return;
      }
      case "sign":
        return students[event.phone]!.sign({ gloss: SIGN.gloss, de: SIGN.de });
      case "answered":
        for (const item of teacher.state.inbox) if (item.kind === "sign" && item.gloss === SIGN.gloss) teacher.dismiss(item.id);
        return;
      case "ask":
        return students[event.phone]!.ask(QUESTION.t[students[event.phone]!.state.lang]);
    }
  }

  return {
    teacher,
    students,
    apply,
    close() {
      for (const student of students) student.close();
      teacher.close();
    },
  };
}

const LASTING = new Set<Event["do"]>(["say", "unclear", "sign", "ask", "answered"]);

/** The rooms as they are after everything before `position` has happened. Takes a fraction of a second. */
export async function classroomAt(position: number, open: () => Classroom, cancelled: () => boolean = () => false): Promise<Classroom | null> {
  const room = open();
  for (let waited = 0; room.teacher.state.students < PHONES.length && waited < JOIN_TIMEOUT_MS; waited += DELIVERED_MS) await wait(DELIVERED_MS);
  for (const event of TIMELINE) {
    if (event.at >= position || cancelled()) break;
    if (!LASTING.has(event.do)) continue;
    await room.apply(event);
    await wait(DELIVERED_MS);
  }
  if (!cancelled()) return room;
  room.close();
  return null;
}
