const synth = (): SpeechSynthesis | undefined => globalThis.speechSynthesis;

export const canSpeak = (): boolean => synth() !== undefined && typeof SpeechSynthesisUtterance !== "undefined";

function pickVoice(bcp47: string): SpeechSynthesisVoice | undefined {
  // Android writes "de_DE".
  const tag = (v: SpeechSynthesisVoice) => v.lang.replace("_", "-").toLowerCase();
  const wanted = bcp47.toLowerCase();
  const base = wanted.split("-")[0];
  const voices = synth()!.getVoices().filter((v) => tag(v).split("-")[0] === base);
  // Voices on this computer first: the others send the text to a server.
  return voices.sort((a, b) => Number(b.localService) - Number(a.localService) || Number(tag(b) === wanted) - Number(tag(a) === wanted))[0];
}

/** Chrome fills the voice list some time after page load. */
const voicesLoaded = (): Promise<void> =>
  new Promise((resolve) => {
    const s = synth()!;
    if (s.getVoices().length) return resolve();
    const finish = () => {
      clearTimeout(timer);
      s.removeEventListener("voiceschanged", finish);
      resolve();
    };
    const timer = setTimeout(finish, 1000);
    s.addEventListener("voiceschanged", finish);
  });

/** Chrome drops the end event when the utterance is garbage collected. */
const playing = new Set<SpeechSynthesisUtterance>();

/** Reads `text` aloud after anything already queued. `onDone` runs exactly once, also when speaking fails. */
export function speak(text: string, bcp47: string, onDone?: () => void): void {
  if (!canSpeak()) return onDone?.();
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    playing.delete(utterance);
    onDone?.();
  };
  const utterance = new SpeechSynthesisUtterance(text);
  const timer = setTimeout(done, 5000 + text.length * 150);
  utterance.lang = bcp47;
  utterance.onend = done;
  utterance.onerror = done;
  playing.add(utterance);
  void voicesLoaded().then(() => {
    const voice = pickVoice(bcp47);
    if (voice) utterance.voice = voice;
    synth()!.speak(utterance);
  });
}
