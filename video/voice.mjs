/** Speaks every line once and keeps it in video/vo. Changed lines are spoken again, the others come from the folder. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { DE, VO } from "./story.mjs";

const run = promisify(execFile);
export const RATE = 48000;
const KOKORO = process.env.KOKORO_DIR ?? "C:\\Users\\Admin\\claude projekts\\tools\\tts-kokoro";
const VOICE = "af_heart";
const SPEED = "0.97";
/** Bump when the processing below changes. */
const VERSION = 3;

const hash = (...parts) => createHash("sha256").update(JSON.stringify([VERSION, ...parts])).digest("hex").slice(0, 10);

export async function readSamples(file, filters = "anull") {
  const { stdout } = await run("ffmpeg", ["-v", "error", "-i", file, "-af", filters, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"], { encoding: "buffer", maxBuffer: 1 << 28 });
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength));
}

/** Loudness in windows of 10 ms. */
function envelope(samples) {
  const size = RATE / 100;
  return Array.from({ length: Math.floor(samples.length / size) }, (_, i) => {
    let sum = 0;
    for (let k = i * size; k < (i + 1) * size; k++) sum += samples[k] ** 2;
    return Math.sqrt(sum / size);
  });
}

/** First and last moment with sound, in seconds, with a little air so no consonant is cut. */
function bounds(samples) {
  const env = envelope(samples);
  const from = env.findIndex((v) => v > 0.006);
  const to = env.findLastIndex((v) => v > 0.004);
  return [Math.max(0, from / 100 - 0.03), Math.min(samples.length / RATE, to / 100 + 0.09)];
}

/** Where the subtitles of one breath change: the quietest spot near the place the letters suggest. */
function splitsOf(samples, texts) {
  const env = envelope(samples);
  const total = texts.join(" ").length;
  let letters = 0;
  return texts.slice(0, -1).map((text) => {
    letters += text.length + 1;
    const guess = (letters / total) * env.length;
    const reach = env.length * 0.16;
    let best = guess;
    let bestScore = Infinity;
    for (let i = Math.max(4, Math.round(guess - reach)); i < Math.min(env.length - 4, guess + reach); i++) {
      const quiet = (env[i - 3] + env[i - 2] + env[i - 1] + env[i] + env[i + 1] + env[i + 2] + env[i + 3]) / 7;
      const score = quiet + 0.012 * (Math.abs(i - guess) / reach);
      if (score < bestScore) [best, bestScore] = [i, score];
    }
    return best / 100;
  });
}

const slice = (samples, [from, to]) => samples.slice(Math.round(from * RATE), Math.round(to * RATE));

export async function speakAll(dir, log = console.log) {
  await mkdir(dir, { recursive: true });
  const meta = { vo: {}, de: {} };
  const voices = { vo: {}, de: {} };

  // One after the other: every process loads the whole model.
  for (const [key, { text, say = text.join(" "), splits }] of Object.entries(VO)) {
    const base = join(dir, `en-${key}-${hash(say, VOICE, SPEED)}`);
    if (!existsSync(`${base}.wav`)) {
      await writeFile(`${base}.txt`, say, "utf8");
      const { stdout } = await run(join(KOKORO, ".venv", "Scripts", "python.exe"), [join(KOKORO, "say.py"), "--file", `${base}.txt`, `${base}.wav`, VOICE, SPEED]);
      log(stdout.trim().split(/[\\/]/).at(-1));
    }
    const raw = await readSamples(`${base}.wav`);
    const samples = slice(raw, bounds(raw));
    voices.vo[key] = samples;
    meta.vo[key] = { duration: samples.length / RATE, splits: splits ?? splitsOf(samples, text) };
  }

  const jobs = [];
  const files = Object.entries(DE).map(([key, line]) => {
    const base = join(dir, `de-${key}-${hash(line)}`);
    if (!existsSync(`${base}.wav`)) jobs.push({ ...line, wav: `${base}.wav`, words: `${base}.json` });
    return [key, base];
  });
  if (jobs.length) {
    await writeFile(join(dir, "jobs.json"), JSON.stringify(jobs), "utf8");
    const { stdout } = await run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dirname, "german.ps1"), join(dir, "jobs.json")]);
    log(stdout.trim());
  }
  for (const [key, base] of files) {
    const raw = await readSamples(`${base}.wav`);
    const [from, to] = bounds(raw);
    voices.de[key] = slice(raw, [from, to]);
    // The voice reports words without punctuation; the picture wants them as they are written.
    const written = DE[key].text.split(" ");
    const words = JSON.parse(await readFile(`${base}.json`, "utf8"));
    if (words.length !== written.length) throw new Error(`${key}: ${words.length} spoken words, ${written.length} written`);
    meta.de[key] = { duration: to - from, words: words.map((w, i) => ({ text: written[i], at: Math.max(0, w.at - from) })) };
  }
  return { meta, voices };
}
