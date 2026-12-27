/**
 * The film as data: what is said, by whom, and what happens when. Read by the renderer (sound, subtitles) and
 * by the page (picture), so both always agree. The length of every scene follows from the length of the voice.
 */

/** English narrator, Kokoro. An array = one breath, shown as several subtitles. `say` = spelled the way it should sound.
 *  `splits` = seconds where the subtitle changes, for a line without a pause there. */
export const VO = {
  imagine: { text: ["Imagine sitting in class,", "and not understanding a single word."] },
  everyday: { text: ["For many children in Germany,", "that is every school day."] },
  title: { text: ["ClassBridge lets every student follow."], say: "Class Bridge lets every student follow." },
  talks: { text: ["The teacher simply talks."] },
  reads: { text: ["Every student reads along on their own phone,", "in their own language."] },
  arabic: { text: ["Arabic."] },
  ukrainian: { text: ["Ukrainian."] },
  turkish: { text: ["Turkish."] },
  seven: { text: ["Seven languages,", "plus easy German for students who cannot hear."] },
  hard: { text: ["School words are the hard part."] },
  term: { text: ["So each one comes with a translation", "and a short explanation,", "from our own open glossary."] },
  lost: { text: ["Lost?", "One tap."] },
  radar: { text: ["The teacher sees which sentence lost the class."] },
  never: { text: ["Never who."] },
  again: { text: ["So the teacher says it again, more simply."] },
  deaf: { text: ["And a deaf student can answer."] },
  finds: { text: ["The phone finds the points of the hands", "in the camera picture,", "and compares them with recorded signs."], splits: [2.0, 3.45] },
  leaves: { text: ["The picture never leaves the phone."] },
  hears: { text: ["The teacher reads the answer, and hears it."] },
  notfull: { text: ["This is not full German Sign Language."] },
  fixed: { text: ["It is a fixed list of thirty classroom signs,", "plus the finger alphabet."] },
  built: { text: ["The recognition is built."] },
  next: { text: ["Next, we record real signers."] },
  ask: { text: ["Students ask in the language they think in."] },
  german: { text: ["The teacher reads it in German."] },
  account: { text: ["No account."] },
  stored: { text: ["Lessons are not stored."] },
  picture: { text: ["The camera picture stays on the phone."] },
  speaks: { text: ["The teacher speaks German."] },
  along: { text: ["Every student reads along."] },
  try: { text: ["Try the ninety-second demo lesson."] },
};

/** German in the classroom, voices of Windows. Stefan = the teacher, Katja = the teacher's laptop reading a sign aloud. */
export const DE = {
  parts: { text: "Der Zähler steht oben, der Nenner steht unten.", voice: "Stefan", rate: 0.95 },
  common: { text: "Dafür braucht ihr zuerst einen gemeinsamen Nenner.", voice: "Stefan", rate: 0.95 },
  same: { text: "Bei beiden Brüchen muss unten die gleiche Zahl stehen.", voice: "Stefan", rate: 1.0 },
  repeat: { text: "Bitte wiederholen.", voice: "Katja", rate: 0.95 },
};

export const FPS = 30;
const frames = (seconds) => Math.round(seconds * FPS) / FPS;

/** `meta` = measured lengths: { vo: { id: { duration, splits: [seconds] } }, de: { id: { duration, words: [{ text, at }] } } } */
export function buildTimeline(meta) {
  const scenes = [];
  let filmTime = 0;

  function scene(id, write) {
    let cursor = 0;
    const own = { id, start: filmTime, duration: 0, lines: [], german: [], cues: {}, sounds: [] };
    const s = {
      get now() {
        return cursor;
      },
      wait: (seconds) => (cursor += seconds),
      to: (time) => (cursor = Math.max(cursor, time)),
      /** quiet = the words already stand in the picture, so the subtitle would only repeat them. */
      vo(key, { gap = 0, quiet = false } = {}) {
        const { duration, splits } = meta.vo[key];
        const start = cursor + gap;
        const edges = [0, ...splits, duration];
        const parts = VO[key].text.map((text, i) => ({ text, start: start + edges[i], end: start + edges[i + 1] }));
        const line = { key, start, end: start + duration, parts, quiet };
        own.lines.push(line);
        cursor = line.end;
        return line;
      },
      de(key, { at = cursor, gain = 1 } = {}) {
        const { duration, words } = meta.de[key];
        const line = { key, start: at, end: at + duration, gain, words: words.map((w) => ({ text: w.text, at: at + w.at })) };
        own.german.push(line);
        return line;
      },
      cue: (name, at = cursor) => (own.cues[name] = at),
      at: (name) => own.cues[name],
      sound: (kind, at = cursor, gain = 1) => own.sounds.push({ kind, at, gain }),
    };
    write(s);
    own.duration = frames(cursor);
    filmTime = frames(filmTime + own.duration);
    scenes.push(own);
  }

  scene("s01", (s) => {
    s.wait(0.5);
    const one = s.de("parts");
    const two = s.de("common", { at: one.end + 0.35 });
    s.to(two.end - 0.1);
    const line = s.vo("imagine", { gap: 0.35 });
    s.cue("wall", line.start - 0.1);
    s.cue("gaps", line.parts[1].start + 0.2);
    s.cue("gapsEnd", line.end + 0.1);
    s.vo("everyday", { gap: 0.6 });
    s.wait(0.8);
  });

  scene("s02", (s) => {
    s.sound("page", 0);
    s.cue("mark", 0.1);
    s.vo("title", { gap: 0.55, quiet: true });
    s.wait(0.85);
  });

  scene("s03", (s) => {
    s.vo("talks", { gap: 0.45 });
    const said = s.de("parts", { at: s.now + 0.35 });
    s.cue("final", said.end + 0.1);
    s.cue("toPhones", said.end - 0.75);
    // Translated text lands on one phone after the other.
    s.cue("land1", said.end + 0.75);
    s.cue("land2", said.end + 1.25);
    s.cue("land3", said.end + 1.75);
    for (const [i, name] of ["land1", "land2", "land3"].entries()) s.sound("land", s.cue(name, said.end + 0.75 + i * 0.5), 1 - i * 0.12);
    s.to(said.end + 0.55);
    s.vo("reads");
    s.cue("ar", s.now + 0.3);
    s.vo("arabic", { gap: 0.75 });
    s.cue("uk", s.now + 0.45);
    s.vo("ukrainian", { gap: 0.85 });
    s.cue("tr", s.now + 0.45);
    s.vo("turkish", { gap: 0.85 });
    s.cue("easy", s.now + 0.5);
    const seven = s.vo("seven", { gap: 1.15 });
    s.cue("easyClose", seven.parts[1].start + 0.25);
    s.wait(1.5);
  });

  scene("s04", (s) => {
    s.vo("hard", { gap: 0.45 });
    s.cue("tap", s.now + 0.45);
    s.sound("tap", s.now + 0.45);
    const line = s.vo("term", { gap: 0.75 });
    s.cue("translation", line.parts[0].end - 0.75);
    s.cue("explanation", line.parts[1].end - 0.7);
    s.wait(1.5);
  });

  scene("s05", (s) => {
    s.sound("page", 0);
    s.vo("lost", { gap: 0.3, quiet: true });
    s.cue("phones", s.now + 0.45);
    s.cue("tap1", s.now + 1.35);
    s.cue("tap2", s.now + 1.95);
    s.cue("tap3", s.now + 2.4);
    for (const n of [1, 2, 3]) s.sound("tap", s.at(`tap${n}`));
    s.cue("toRadar", s.now + 2.55);
    s.to(s.at("tap3") + 1.0);
    s.vo("radar");
    s.vo("never", { gap: 0.35 });
    s.wait(0.55);
    s.cue("speak");
    s.vo("again", { gap: 0.3 });
    const said = s.de("same", { at: s.now + 0.3 });
    s.cue("final", said.end + 0.1);
    s.sound("land", s.cue("landed", said.end + 0.7));
    s.to(said.end + 2.4);
  });

  scene("s06", (s) => {
    s.sound("page", 0);
    s.vo("deaf", { gap: 0.4, quiet: true });
    s.cue("phone", s.now + 0.6);
    const line = s.vo("finds", { gap: 1.5 });
    s.cue("points", line.start + 0.3);
    s.cue("compare", line.parts[2].start);
    s.cue("match", line.end - 0.35);
    s.cue("stay", s.now + 0.55);
    s.vo("leaves", { gap: 0.6 });
    s.cue("back", s.now + 0.35);
    // The real countdown of the app: 1.5 s to cancel, then it goes to the teacher.
    s.cue("propose", s.now + 1.0);
    s.sound("tick", s.now + 1.0);
    s.cue("send", s.now + 2.5);
    s.cue("toTeacher", s.now + 2.35);
    s.cue("arrive", s.now + 3.1);
    s.sound("sign", s.now + 3.1);
    const read = s.de("repeat", { at: s.now + 3.75, gain: 1.15 });
    s.cue("english", read.end + 0.05);
    s.to(read.end + 0.45);
    s.vo("hears");
    s.wait(1.6);
  });

  scene("s07", (s) => {
    s.cue("notfull", 0.3);
    s.vo("notfull", { gap: 0.45, quiet: true });
    const line = s.vo("fixed", { gap: 0.55, quiet: true });
    s.cue("thirty", line.start + 0.1);
    s.cue("alphabet", line.parts[1].start);
    s.wait(0.75);
    s.cue("train");
    s.vo("built", { gap: 0.6 });
    s.cue("list", s.now + 0.2);
    s.vo("next", { gap: 0.5 });
    s.wait(1.3);
  });

  scene("s08", (s) => {
    s.sound("page", 0);
    s.cue("type", 0.5);
    const line = s.vo("ask", { gap: 0.6 });
    s.cue("typed", Math.max(line.end + 0.1, 3.1));
    s.cue("ask", s.at("typed") + 0.45);
    s.sound("tap", s.at("ask"));
    s.cue("move", s.at("ask") + 0.25);
    s.cue("arrive", s.at("ask") + 0.75);
    s.sound("land", s.at("arrive"), 1.1);
    s.to(s.at("arrive") + 0.6);
    s.vo("german");
    s.cue("english", s.now - 0.2);
    s.wait(2.1);
  });

  scene("s09", (s) => {
    for (const [i, key] of ["account", "stored", "picture"].entries()) {
      const line = s.vo(key, { gap: i ? 0.5 : 0.4, quiet: true });
      s.cue(`line${i + 1}`, line.start - 0.05);
    }
    s.wait(1.0);
  });

  scene("s10", (s) => {
    s.sound("page", 0);
    const one = s.vo("speaks", { gap: 0.4, quiet: true });
    s.cue("one", one.start - 0.1);
    const two = s.vo("along", { gap: 0.25, quiet: true });
    s.cue("two", two.start - 0.1);
    s.cue("rule", two.end - 0.35);
    s.cue("address", s.now + 0.35);
    s.vo("try", { gap: 0.7, quiet: true });
    s.wait(4);
  });

  return { fps: FPS, duration: filmTime, scenes };
}
