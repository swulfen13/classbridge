import type { DownMessage, StudentBus, TeacherBus, UpMessage } from "../shared/types";
import { openBroadcastBus } from "./broadcast";
import { randomId } from "./core";
import { openSupabaseBus, type Topics } from "./supabase";
import { parseDown, parseUp } from "./validate";

const config = () => ({
  url: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  key: import.meta.env.VITE_SUPABASE_KEY as string | undefined,
});

/** "this-browser" means only tabs of the same browser can join. */
export function realtimeMode(): "supabase" | "this-browser" {
  const { url, key } = config();
  return url && key ? "supabase" : "this-browser";
}

function open<Out, In>(topics: Topics<In>) {
  const { url, key } = config();
  return url && key ? openSupabaseBus<Out, In>(url, key, topics) : openBroadcastBus<Out, In>(topics);
}

export const openTeacherBus = (code: string): TeacherBus =>
  open<DownMessage, UpMessage>({ sendTopic: `cb-${code}-down`, listenTopic: `cb-${code}-up`, parse: parseUp });

export const openStudentBus = (code: string): StudentBus =>
  open<UpMessage, DownMessage>({ sendTopic: `cb-${code}-up`, listenTopic: `cb-${code}-down`, parse: parseDown });

/**
 * Says hello like a student and waits for any sign of a teacher (who answers after about 500 ms).
 * The bye follows at once, so the other class never counts the visitor for long or translates for them.
 * No connection counts as free: starting the lesson matters more than the check.
 */
export function isRoomTaken(bus: StudentBus, openMs = 4000, answerMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let greeted = false;
    const finish = (taken: boolean) => {
      clearTimeout(timer);
      bus.close();
      resolve(taken);
    };
    let timer = setTimeout(finish, openMs, false);
    bus.onMessage(() => finish(true));
    bus.onStatus((status) => {
      if (status !== "open" || greeted) return;
      greeted = true;
      const student = randomId();
      void Promise.allSettled([
        bus.send({ type: "hello", student, lang: "de-simple" }),
        bus.send({ type: "bye", student }),
      ]);
      clearTimeout(timer);
      timer = setTimeout(finish, answerMs, false);
    });
  });
}

const randomCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 10_000).padStart(4, "0");

/** Four random digits that no other teacher is using right now. */
export async function newRoomCode(): Promise<string> {
  let code = randomCode();
  for (let tries = 0; tries < 5 && (await isRoomTaken(openStudentBus(code))); tries++) code = randomCode();
  return code;
}
