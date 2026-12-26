import type { Lang } from "../shared/langs";
import type { TermHit } from "../shared/types";
import type { createRecognizer } from "../speech/recognize";
import type { canSpeak, speak } from "../speech/speak";

export type FindTerms = (de: string, lang: Lang) => TermHit[];
export type MountSignCamera = (
  root: HTMLElement,
  opts: { ui: Lang; onSign(sign: { gloss: string; de: string }): void; onClose(): void },
) => () => void;
export interface Speech {
  createRecognizer: typeof createRecognizer;
  canRecognize(): boolean;
  speak: typeof speak;
  canSpeak: typeof canSpeak;
}

/** Everything the view needs besides the room. All of it is extra: captions work without. */
export interface StudentDeps {
  glossary(): Promise<FindTerms>;
  speech(): Promise<Speech>;
  /** Big (hand tracking), so it is only fetched when the student wants to sign. */
  signCamera(): Promise<MountSignCamera>;
}

export const defaultDeps: StudentDeps = {
  async glossary() {
    const { loadGlossary, findTerms } = await import("../translate/glossary");
    await loadGlossary();
    return findTerms;
  },
  async speech() {
    const [recognize, speak] = await Promise.all([import("../speech/recognize"), import("../speech/speak")]);
    return { ...recognize, ...speak };
  },
  signCamera: async () => (await import("../signs/camera")).mountSignCamera,
};
