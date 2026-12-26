import type { Bus, DownMessage, StudentBus, TeacherBus, UpMessage } from "../shared/types";
import { busCore } from "./core";

const DELAY_MS = 5;

type Core<In> = ReturnType<typeof busCore<In>>;

/**
 * A room inside one page, for tests and the demo. Behaves like the real thing: opens and delivers later,
 * keeps the order of one sender, copies messages, and students never see what other students send.
 */
export function createMemoryRoom(): { teacher(): TeacherBus; student(): StudentBus } {
  const teachers = new Set<Core<UpMessage>>();
  const students = new Set<Core<DownMessage>>();

  function open<Out, In>(own: Set<Core<In>>, others: Set<Core<Out>>): Bus<Out, In> {
    const core = busCore<In>("connecting");
    setTimeout(() => {
      if (core.status() === "closed") return;
      own.add(core);
      core.setStatus("open");
    }, 0);
    return {
      async send(message) {
        if (core.status() === "closed") return;
        const copy = structuredClone(message);
        setTimeout(() => {
          for (const other of [...others]) other.emit(structuredClone(copy));
        }, DELAY_MS);
      },
      onMessage: core.onMessage,
      onStatus: core.onStatus,
      close() {
        own.delete(core);
        core.setStatus("closed");
      },
    };
  }

  return {
    teacher: () => open<DownMessage, UpMessage>(teachers, students),
    student: () => open<UpMessage, DownMessage>(students, teachers),
  };
}
