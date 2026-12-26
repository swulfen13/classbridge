import { z } from "zod";
import { LANGS } from "../shared/langs";
import type { DownMessage, UpMessage } from "../shared/types";

/** Longest texts allowed on the wire. The rooms cut to these before sending. */
export const LIMITS = {
  id: 40,
  caption: 1000,
  /** Translations of a 1000-character German sentence can be clearly longer than the original. */
  translation: 2000,
  question: 300,
  gloss: 60,
  signText: 300,
  stateCaptions: 30,
} as const;

const id = z.string().min(1).max(LIMITS.id);
const lang = z.enum(LANGS);

const caption = z.object({
  id,
  de: z.string().min(1).max(LIMITS.caption),
  t: z.partialRecord(lang, z.string().max(LIMITS.translation)),
  at: z.number().nonnegative(),
});

const down = z.discriminatedUnion("type", [
  z.object({ type: z.literal("caption"), caption }),
  z.object({ type: z.literal("interim"), text: z.string().max(LIMITS.caption) }),
  z.object({ type: z.literal("state"), captions: z.array(caption).max(LIMITS.stateCaptions) }),
  z.object({ type: z.literal("end") }),
]);

const up = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), student: id, lang }),
  z.object({ type: z.literal("bye"), student: id }),
  z.object({ type: z.literal("unclear"), student: id, captionId: id, on: z.boolean() }),
  z.object({ type: z.literal("question"), student: id, id, lang, text: z.string().min(1).max(LIMITS.question) }),
  z.object({
    type: z.literal("sign"),
    student: id,
    id,
    gloss: z.string().min(1).max(LIMITS.gloss),
    de: z.string().min(1).max(LIMITS.signText),
  }),
]);

/** The channel is public, so anything can arrive. Returns null for everything that is not a valid message. */
export const parseDown = (raw: unknown): DownMessage | null => down.safeParse(raw).data ?? null;
export const parseUp = (raw: unknown): UpMessage | null => up.safeParse(raw).data ?? null;
