import type { TeacherCaption } from "../shared/types";

/** Below this many students a number would point at a child, so only "marked" is shown. */
export const MIN_STUDENTS_FOR_NUMBERS = 3;

export type Mark =
  | { kind: "none" }
  /** Marked, but the class is too small for a number. */
  | { kind: "some" }
  | { kind: "count"; n: number; of: number };

export function markOf(unclear: number, students: number): Mark {
  if (unclear <= 0) return { kind: "none" };
  if (students < MIN_STUDENTS_FOR_NUMBERS) return { kind: "some" };
  // Someone who marked a sentence may have left since.
  return { kind: "count", n: Math.min(unclear, students), of: students };
}

/** Fill height 0..1. A small class always gets the same height, or the bar would give the number away. */
export const fillOf = (mark: Mark): number => (mark.kind === "none" ? 0 : mark.kind === "some" ? 0.5 : mark.n / mark.of);

/** The most-marked sentence that still needs attention; the newest one on a tie, or when numbers are hidden. */
export function hottest(captions: TeacherCaption[], students: number, needsAttention: (c: TeacherCaption) => boolean): TeacherCaption | undefined {
  let best: TeacherCaption | undefined;
  for (const c of captions) {
    if (!needsAttention(c)) continue;
    const fill = fillOf(markOf(c.unclear, students));
    if (fill > 0 && (!best || fill >= fillOf(markOf(best.unclear, students)))) best = c;
  }
  return best;
}
