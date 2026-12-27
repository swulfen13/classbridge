/**
 * node video/render.mjs                     the whole film into submission/
 * node video/render.mjs --scene s03         one scene with sound into video/out/s03.mp4
 * node video/render.mjs --draft             half the frames, no supersampling, into video/out/
 * node video/render.mjs --stills s03:4.5,s05:2   single pictures into video/frames/
 */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { loudness, mix } from "./audio.mjs";
import { buildTimeline, DE, FPS } from "./story.mjs";
import { speakAll } from "./voice.mjs";

const run = promisify(execFile);
const here = import.meta.dirname;
const [VO_DIR, OUT, FRAMES, RESULT] = [join(here, "vo"), join(here, "out"), join(here, "frames"), join(here, "..", "submission")];
const { values: args } = parseArgs({
  options: { scene: { type: "string" }, draft: { type: "boolean" }, stills: { type: "string" }, jobs: { type: "string", default: "6" } },
});
const [WIDTH, HEIGHT] = [1920, 1080];
const LONGEST = 170;
/** Drawn at twice the size and scaled down, so slow camera moves glide instead of jumping from pixel to pixel. */
const QUALITY = args.draft ? { step: 2, scale: 1, jpeg: 85, crf: "23", preset: "veryfast" } : { step: 1, scale: 2, jpeg: 95, crf: "17", preset: "slow" };

let address = "";
async function openScene(browser, scene) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: QUALITY.scale, locale: "en-GB", timezoneId: "Europe/Berlin", reducedMotion: "no-preference", colorScheme: "light" });
  const problems = [];
  page.on("pageerror", (err) => problems.push(err));
  page.on("console", (message) => message.type() === "error" && problems.push(new Error(message.text())));
  await page.clock.install({ time: new Date("2027-01-11T10:00:00") });
  await page.goto(`${address}/video/film.html`);
  await page.waitForFunction(() => window.film);
  await page.evaluate((s) => window.film.open(s), scene);
  // From here on time only passes when a frame asks for it.
  await page.clock.pauseAt(new Date("2027-01-11T10:10:00"));
  // Phones say hello again after the jump in time.
  for (let i = 0; i < 20; i++) await page.clock.runFor(100);
  const session = await page.context().newCDPSession(page);
  let ticks = 0;
  return {
    async frame(index) {
      const due = Math.round((index * 1000) / FPS);
      if (due > ticks) await page.clock.runFor(due - ticks);
      ticks = due;
      await page.evaluate((t) => window.film.frame(t), index / FPS);
      if (problems.length) throw problems[0];
    },
    async shoot(format = "jpeg") {
      const { data } = await session.send("Page.captureScreenshot", { format, ...(format === "jpeg" && { quality: QUALITY.jpeg }), optimizeForSpeed: true });
      return Buffer.from(data, "base64");
    },
    close: () => page.close(),
  };
}

async function renderScene(scene) {
  const browser = await launch();
  try {
    const view = await openScene(browser, scene);
    const file = join(OUT, `${scene.id}${args.draft ? "-draft" : ""}-picture.mp4`);
    const ffmpeg = spawn("ffmpeg", [
      "-y", "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS / QUALITY.step), "-i", "-",
      "-vf", `scale=${WIDTH}:${HEIGHT}:flags=lanczos:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`,
      "-c:v", "libx264", "-crf", QUALITY.crf, "-preset", QUALITY.preset, "-g", "60",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-video_track_timescale", "30000", file,
    ], { stdio: ["pipe", "ignore", "inherit"] });
    const done = once(ffmpeg, "close");
    const count = Math.round(scene.duration * FPS);
    for (let i = 0; i < count; i++) {
      await view.frame(i);
      if (i % QUALITY.step === 0 && !ffmpeg.stdin.write(await view.shoot())) await once(ffmpeg.stdin, "drain");
    }
    ffmpeg.stdin.end();
    const [code] = await done;
    if (code !== 0) throw new Error(`ffmpeg stopped with ${code} in ${scene.id}`);
    console.log(`${scene.id}  ${scene.duration.toFixed(1)} s`);
    return file;
  } finally {
    await browser.close();
  }
}

const launch = () => chromium.launch({ channel: "chrome", args: ["--disable-lcd-text", "--force-color-profile=srgb", "--hide-scrollbars"] });

/** At most `size` at a time, results in order. */
async function pool(items, size, work) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]);
    }
  }));
  return results;
}

/** One picture at a given moment. Everything before it is played, because the app gets its state from there. */
async function stills(list, timeline) {
  await mkdir(FRAMES, { recursive: true });
  const wanted = Map.groupBy(list.split(",").map((s) => s.split(":")), ([id]) => id);
  await pool([...wanted], Number(args.jobs), async ([id, moments]) => {
    const scene = timeline.scenes.find((s) => s.id === id) ?? { id, duration: 1, lines: [], german: [], cues: {} };
    const browser = await launch();
    const view = await openScene(browser, scene);
    const at = moments.map(([, t]) => Math.round(Number(t ?? 0.5) * FPS)).sort((a, b) => a - b);
    for (let i = 0; i <= at.at(-1); i++) {
      await view.frame(i);
      if (at.includes(i)) await writeFile(join(FRAMES, `${id}-${(i / FPS).toFixed(2)}.png`), await view.shoot("png"));
    }
    await browser.close();
  });
}

const stamp = (seconds) => {
  const ms = Math.round(seconds * 1000);
  const two = (n) => String(Math.floor(n)).padStart(2, "0");
  return `${two(ms / 3_600_000)}:${two((ms / 60_000) % 60)}:${two((ms / 1000) % 60)},${String(ms % 1000).padStart(3, "0")}`;
};

/** Every spoken line, also those the picture already shows as a headline. German only where nobody speaks over it. */
function srt(timeline) {
  const all = timeline.scenes.flatMap((scene) => {
    const english = scene.lines.flatMap((line) => line.parts.map((part, i) => ({ start: part.start, end: line.parts[i + 1]?.start ?? line.end + 0.3, text: part.text })));
    const german = scene.german.filter((g) => !scene.lines.some((l) => l.start < g.end && l.end > g.start)).map((g) => ({ start: g.start, end: g.end, text: `[German] ${DE[g.key].text}` }));
    return [...english, ...german].map((x) => ({ ...x, start: scene.start + x.start, end: scene.start + x.end }));
  }).sort((a, b) => a.start - b.start);
  return all.map((x, i) => `${i + 1}\n${stamp(x.start)} --> ${stamp(Math.min(x.end, all[i + 1]?.start ?? Infinity))}\n${x.text}\n`).join("\n");
}

async function main() {
  const { meta, voices } = await speakAll(VO_DIR);
  const timeline = buildTimeline(meta);
  if (timeline.duration > LONGEST) throw new Error(`The film is ${timeline.duration.toFixed(1)} s long, the limit is ${LONGEST} s`);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "timeline.json"), JSON.stringify(timeline, null, 1));

  const server = await createServer({ configFile: join(here, "vite.config.ts"), logLevel: "error" });
  await server.listen();
  address = `http://localhost:${server.config.server.port}`;
  try {
    // Lets vite prepare everything once, or the first pages would be reloaded while they open.
    const browser = await launch();
    await (await openScene(browser, timeline.scenes[0])).close();
    await browser.close();

    if (args.stills) return await stills(args.stills, timeline);
    const scenes = timeline.scenes.filter((s) => !args.scene || s.id === args.scene);
    if (!scenes.length) throw new Error(`There is no scene ${args.scene}. Scenes: ${timeline.scenes.map((s) => s.id).join(", ")}`);
    console.log(`${timeline.duration.toFixed(1)} s, ${scenes.length} scenes`);
    const sound = await mix(timeline, voices, OUT);
    // Long scenes first, so no browser is left alone with one at the end.
    const byLength = [...scenes].sort((a, b) => b.duration - a.duration);
    const files = new Map((await pool(byLength, Number(args.jobs), async (s) => [s.id, await renderScene(s)])));

    const whole = !args.scene && !args.draft;
    const target = whole ? join(RESULT, "classbridge-demo.mp4") : join(OUT, `${args.scene ?? "film"}${args.draft ? "-draft" : ""}.mp4`);
    const list = join(OUT, "list.txt");
    await writeFile(list, scenes.map((s) => `file '${files.get(s.id).replaceAll("\\", "/")}'`).join("\n"));
    await mkdir(RESULT, { recursive: true });
    const cut = args.scene ? ["-ss", String(scenes[0].start), "-t", String(scenes[0].duration)] : [];
    await run("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, ...cut, "-i", sound.file, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-ac", "2", "-b:a", "192k", "-movflags", "+faststart", target]);
    if (whole) {
      await writeFile(join(RESULT, "classbridge-demo.srt"), srt(timeline));
      await stills("thumb:0.5", timeline);
      await run("ffmpeg", ["-y", "-v", "error", "-i", join(FRAMES, "thumb-0.50.png"), "-vf", `scale=${WIDTH}:${HEIGHT}:flags=lanczos`, join(RESULT, "classbridge-thumb.png")]);
      await Promise.all([...files.values()].map((f) => rm(f)));
    }
    console.log(target, await loudness(target));
  } finally {
    await server.close();
  }
}

await main();
process.exit(0);
