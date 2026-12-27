/** Mixes the sound of the film: narrator, German voices in a classroom, and a few quiet synthetic sounds. */
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { RATE } from "./voice.mjs";

const run = promisify(execFile);
const VOICE_LUFS = -16;
const GERMAN_LUFS = -20;

async function writeWav(file, samples) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.length * 4, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); // 32 bit float
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(32, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length * 4, 40);
  await writeFile(file, Buffer.concat([header, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]));
}

export async function loudness(file) {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-map", "0:a", "-af", "ebur128=peak=true", "-f", "null", "-"]);
  const last = stderr.slice(stderr.lastIndexOf("Summary:"));
  const value = (name) => Number(new RegExp(`${name}:\\s+(-?[\\d.]+)`).exec(last)?.[1]);
  return { integrated: value("I"), range: value("LRA"), truePeak: value("Peak") };
}

function random(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function lowpass(samples, hz) {
  const a = 1 - Math.exp((-2 * Math.PI * hz) / RATE);
  let y = 0;
  return samples.map((x) => (y += a * (x - y)));
}

/** A voice at the front of a room: less bass, less air, and short diffuse reflections. */
function inRoom(dry) {
  const bass = lowpass(dry, 170);
  const thin = lowpass(dry.map((x, i) => x - 0.85 * bass[i]), 5200);
  const next = random(7);
  const taps = Array.from({ length: 420 }, () => {
    const at = 0.011 + 0.36 * next() ** 1.4;
    return [Math.round(at * RATE), (next() < 0.5 ? -1 : 1) * Math.exp(-at / 0.085) * 0.085];
  });
  const wet = new Float32Array(dry.length + Math.round(0.42 * RATE));
  for (const [offset, gain] of taps) for (let i = 0; i < thin.length; i++) wet[i + offset] += thin[i] * gain;
  const soft = lowpass(wet, 2600);
  return soft.map((x, i) => x + (thin[i] ?? 0));
}

const tone = (length, make) => Float32Array.from({ length: Math.round(length * RATE) }, (_, i) => make(i / RATE));
const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t);
const pluck = (t, decay) => Math.min(1, t / 0.006) * Math.exp(-t / decay);
const noise = random(3);
const SOUNDS = {
  /** A caption lands. */
  land: tone(0.6, (t) => pluck(t, 0.11) * (0.05 * sine(784, t) + 0.016 * sine(1568, t))),
  /** A sign reaches the teacher: two calm notes. */
  sign: tone(1.6, (t) => 0.06 * (pluck(t, 0.32) * sine(587.33, t) + (t > 0.17 ? pluck(t - 0.17, 0.42) * sine(880, t - 0.17) : 0)) + 0.012 * pluck(t, 0.2) * sine(1174.7, t)),
  tap: tone(0.12, (t) => 0.13 * pluck(t, 0.018) * sine(210 - 500 * t, t)),
  tick: tone(0.2, (t) => 0.035 * pluck(t, 0.05) * sine(988, t)),
  /** Paper, when a cover is turned. */
  page: lowpass(lowpass(tone(0.34, (t) => 0.42 * Math.sin(Math.PI * Math.min(1, t / 0.34)) ** 2 * (noise() * 2 - 1)), 2400), 2400),
};

function add(track, samples, seconds, gain = 1) {
  const from = Math.round(seconds * RATE);
  for (let i = 0; i < samples.length && from + i < track.length; i++) track[from + i] += samples[i] * gain;
}

export async function mix(timeline, voices, dir) {
  const length = Math.round(timeline.duration * RATE);
  const [narrator, german, sounds] = [0, 1, 2].map(() => new Float32Array(length));
  const room = Object.fromEntries(Object.entries(voices.de).map(([key, samples]) => [key, inRoom(samples)]));
  const together = (list) => Float32Array.from(list.flatMap((s) => [...s]));

  await writeWav(`${dir}/voice.wav`, together(Object.values(voices.vo)));
  await writeWav(`${dir}/german.wav`, together(Object.values(room)));
  const gain = async (file, target) => 10 ** ((target - (await loudness(file)).integrated) / 20);
  const [voiceGain, germanGain] = [await gain(`${dir}/voice.wav`, VOICE_LUFS), await gain(`${dir}/german.wav`, GERMAN_LUFS)];

  for (const scene of timeline.scenes) {
    for (const line of scene.lines) add(narrator, voices.vo[line.key], scene.start + line.start, voiceGain);
    for (const line of scene.german) add(german, room[line.key], scene.start + line.start, germanGain * line.gain);
    for (const sound of scene.sounds) add(sounds, SOUNDS[sound.kind], scene.start + sound.at, sound.gain);
  }
  const all = narrator.map((x, i) => x + german[i] + sounds[i]);
  // Nothing starts or stops with a click.
  const fade = RATE * 0.25;
  for (let i = 0; i < fade; i++) all[length - 1 - i] *= i / fade;
  await writeWav(`${dir}/mix.wav`, all);
  // Only the rare loudest syllable touches the limiter.
  await run("ffmpeg", ["-y", "-v", "error", "-i", `${dir}/mix.wav`, "-af", "aresample=192000,alimiter=limit=0.8:attack=4:release=60:level=disabled,aresample=48000", "-c:a", "pcm_s24le", `${dir}/sound.wav`]);
  return { file: `${dir}/sound.wav`, voiceGain, germanGain };
}
