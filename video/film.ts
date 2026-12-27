import "../src/styles/base.css";
import "../src/landing/site.css";
import "../src/signs/camera.css";
import "./film.css";
import { drawing } from "../src/landing/site";
import { h } from "../src/shared/dom";
import type { MountSignCamera } from "../src/student/deps";
import { hear, loadFonts, mountStudent, mountTeacher, openRoom, QUESTION, SENTENCES, setFilmTime, wait, type Lang } from "./classroom";
import { camera, clamp, draw, H, inOut, lerp, type Move, progress, reveal, seekAnimations, STAGE_H, type View, W } from "./engine";

interface Line { key: string; start: number; end: number; quiet: boolean; parts: { text: string; start: number; end: number }[] }
interface German { key: string; start: number; end: number; words: { text: string; at: number }[] }
interface SceneTime { id: string; duration: number; lines: Line[]; german: German[]; cues: Record<string, number> }

/** What a scene hands back: things that happen once, and things that follow the time. */
interface Shot {
  moves: Move[];
  events?: [number, () => void][];
  update?(t: number): void;
  /** Without the subtitle strip: covers and headlines that are read aloud. */
  full?: (t: number) => boolean;
}

const film = document.querySelector<HTMLElement>("#film")!;
const world = h("div", { class: "f-world" });
/** In front of the world, does not move with the camera. */
const fixed = h("div", { class: "f-fixed" });
const stage = h("div", { class: "f-stage" }, world, fixed);
const sub = h("p", { class: "f-sub" });
film.append(stage, h("div", { class: "f-band" }, sub));

// ---- building blocks ----

const at = (el: HTMLElement | SVGElement, x: number, y: number) => void Object.assign(el.style, { left: `${x}px`, top: `${y}px` });
function put<T extends HTMLElement | SVGElement>(el: T, x: number, y: number, w?: number, height?: number, parent: HTMLElement = world): T {
  at(el, x, y);
  if (w) el.style.width = `${w}px`;
  if (height) el.style.height = `${height}px`;
  parent.append(el);
  return el;
}
function paper(margin: number) {
  put(h("div", { class: "f-paper" }), -4800, -4800);
  put(h("div", { class: "f-margin" }), margin, -4800);
}
function cover(colour: string) {
  const el = h("div", { class: "f-cover", style: `--cover: var(--f-${colour})` });
  stage.prepend(el);
  return el;
}
function card(colour: string, size: number, ...lines: string[]) {
  const el = h("div", { class: "f-card", style: `--cover: var(--f-${colour})` }, h("h2", { style: `font-size: ${size}px` }, ...lines.map((line) => h("span", {}, line))));
  film.append(el);
  return el;
}
function device(kind: "phone" | "laptop", x: number, y: number, w: number, height: number, zoom = 1) {
  const screen = h("div", { class: "f-screen", style: `--zoom: ${zoom}` });
  put(h("div", { class: `f-dev f-${kind}` }, screen), x, y, w, height);
  return screen;
}
const headline = (text: string, x: number, y: number, size: number, colour = "pen") => put(h("p", { class: "f-big", style: `font-size: ${size}px; color: var(--f-${colour})` }, text), x, y);
const label = (text: string, x: number, y: number) => put(h("p", { class: "f-label" }, text), x, y);
const note = (text: string, size: number, width?: number) => put(h("p", { class: "f-note", style: `font-size: ${size}px` }, text), 0, 0, width);
const tapMark = (size = 1) => put(h("div", { class: "f-tap", style: `zoom: ${size}` }), 0, 0);
function stroke(viewBox: string, width: number, ...paths: string[]) {
  const svg = drawing(viewBox, "f-pen", ...paths);
  svg.setAttribute("stroke-width", String(width));
  return svg;
}

/** Where something of the app is, in the coordinates of the world. */
function place(el: Element | null | undefined) {
  if (!el) throw new Error("film: this part of the app is missing");
  const scale = Number(world.dataset.scale ?? 1);
  const origin = world.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const [x, y, w, height] = [(r.left - origin.left) / scale, (r.top - origin.top) / scale, r.width / scale, r.height / scale];
  return { x, y, w, h: height, cx: x + w / 2, cy: y + height / 2 };
}
/** Runs once, as soon as `when` is reached. */
function once(when: number, run: () => void) {
  let done = false;
  return (t: number) => {
    if (done || t < when) return;
    done = true;
    run();
  };
}

/** A finger: a ring that closes on the button and lets go. */
function press(mark: HTMLElement, target: () => Element | null | undefined, when: number) {
  const zoom = Number(mark.style.zoom || 1);
  const arrive = once(when - 0.35, () => {
    const p = place(target());
    at(mark, p.cx / zoom, p.cy / zoom);
  });
  return (t: number) => {
    arrive(t);
    const down = progress(t, when - 0.35, 0.35, inOut);
    const up = progress(t, when + 0.08, 0.4);
    mark.style.scale = String(lerp(1.7, 0.9, down) + 0.5 * up);
    mark.style.opacity = String(clamp(down * 1.4) * (1 - up));
  };
}

/** The words arrive the way the recogniser hears them. */
function speech(line: German, final: number): [number, () => void][] {
  const words = line.words.map((w) => w.text);
  return [
    ...line.words.slice(0, -1).map((w, i): [number, () => void] => [w.at + 0.12, () => hear(words.slice(0, i + 1).join(" "))]),
    [final, () => hear(words.join(" "), true)],
  ];
}
const newest = (screen: HTMLElement) => screen.querySelector(".is-newest");
const unclearButton = (screen: HTMLElement) => screen.querySelector<HTMLElement>(".is-newest .sv-unclear");

// ---- the scenes ----

type Cue = (name: string) => number;

/** Two rows fill the screen. */
const ROWS = ["Der Zähler", "steht oben,", "der Nenner", "steht unten.", "Dafür", "braucht ihr", "zuerst einen", "gemeinsamen", "Nenner."];
const ROW = 432;

const scenes: Record<string, (time: SceneTime, cue: Cue) => Promise<Shot> | Shot> = {
  /** A page full of German. Then nothing is left of it but the gaps. */
  s01(time, cue) {
    paper(0);
    const words: { el: HTMLElement; text: HTMLElement; gap: HTMLElement; at: number }[] = [];
    const write = (row: number, x: number, text: string[], when: () => number) => {
      const p = put(h("p", { class: "f-word" }), x, row * ROW);
      for (const word of text) {
        const letters = h("b", {}, word);
        const gap = h("i");
        const el = h("span", {}, letters, gap);
        p.append(el);
        words.push({ el, text: letters, gap, at: when() });
      }
      return x + p.offsetWidth;
    };
    const spoken = time.german.flatMap((line) => line.words);
    const starts: number[] = [];
    const ends = ROWS.map((row, i) => {
      starts[i] = spoken[0]!.at;
      return write(i, 96, row.split(" "), () => spoken.shift()!.at);
    });
    // The lesson goes on all around: more German than anybody can take in.
    const more = Object.values(SENTENCES).slice(4).map((s) => s.de).join(" ").split(" ");
    const wall = cue("wall");
    let n = 0;
    for (let row = 0; row < 14; row++)
      for (let x = Math.max(ends[row] ?? 96, row < ROWS.length ? 2000 : 0); x < 5600; ) x = write(row, x, [more[n++ % more.length]!], () => wall + (n % 5) * 0.06);
    const [from, to] = [cue("gaps"), cue("gapsEnd")];
    return {
      moves: [
        { at: 0, to: { x: 912, y: 440, s: 1 }, drift: 0.008 },
        ...[2, 4, 6].map((row): Move => ({ at: starts[row]! - 0.3, to: { x: 912, y: row * ROW + 440, s: 1 }, dur: 0.5, drift: 0.008 })),
        { at: wall - 0.2, to: { x: 2080, y: 6.4 * ROW, s: 0.44 }, dur: 1.5, drift: -0.012 },
      ],
      update(t) {
        words.forEach(({ el, text, gap, at }, i) => {
          const here = progress(t, at, 0.2);
          el.style.opacity = String(clamp(here * 2));
          el.style.scale = String(lerp(0.95, 1, here));
          const left = progress(t, from + ((to - from) * ((i * 37) % words.length)) / words.length, 0.4, inOut);
          text.style.opacity = String(1 - left);
          gap.style.scale = `${left} 1`;
        });
      },
    };
  },

  s02(time, cue) {
    cover("yellow").classList.add("f-fold");
    const mark = put(stroke("2 6 28 22", 4, "M4 10h24", "M7 26v-5a9 9 0 0 1 18 0v5"), 246, 150, 300, 236, fixed);
    const name = put(h("p", { class: "f-big", style: "font-size: 320px" }, "ClassBridge"), 226, 440, undefined, undefined, fixed);
    const claim = put(h("p", { class: "f-label", style: "font-size: 96px; color: var(--f-deep)" }, "Every student can follow."), 246, 800, undefined, undefined, fixed);
    return {
      moves: [{ at: 0, to: { x: 0, y: 0, s: 1 } }],
      full: () => true,
      update(t) {
        draw(mark, t, cue("mark"), 0.7);
        reveal(name, t, 0.25, { y: 60, dur: 0.7 });
        reveal(claim, t, time.lines[0]!.start + 0.75, { y: 30 });
      },
    };
  },

  /** One sentence goes from the laptop to four phones. */
  async s03(time, cue) {
    paper(-160);
    const langs: Lang[] = ["ar", "uk", "tr", "de-simple"];
    const room = await openRoom(langs, ["today"]);
    const laptop = device("laptop", 0, 0, 1360, 860);
    mountTeacher(laptop, room, { mic: true });
    const X = [1600, 2140, 2680, 3220];
    X.forEach((x, i) => mountStudent(device("phone", x, 0, 470, 720, 1.12), room.students[i]!));
    const labels = ["Arabic", "Ukrainian", "Turkish"].map((text, i) => label(text, X[i]! + 8, -112));
    const easy = ["Easy", "German"].map((text, i) => headline(text, X[3]! + 550, 190 + i * 140, 150));
    const names = put(h("p", { class: "f-names" }, ...["العربية", "Українська", "Türkçe", "Русский", "Polski", "Română", "English"].map((n) => h("span", {}, n))), 1604, -330);
    const final = cue("final");
    room.delays.splice(0, 4, cue("land1") - final, cue("land2") - final, cue("land3") - final, cue("land3") - final);
    const focus = [cue("ar"), cue("uk"), cue("tr")];
    const phone = (i: number, s: number): View => ({ x: X[i]! + 235, y: 262, s });
    return {
      events: speech(time.german[0]!, final),
      moves: [
        { at: 0, to: { x: 560, y: 330, s: 1.36 }, drift: 0.012 },
        { at: cue("toPhones"), to: { x: 2375, y: 325, s: 1.1 }, dur: 1.5, drift: 0.008 },
        { at: focus[0]! - 0.35, to: phone(0, 1.2), dur: 1.0 },
        { at: focus[1]! - 0.35, to: phone(1, 1.2), dur: 0.9 },
        { at: focus[2]! - 0.35, to: phone(2, 1.2), dur: 0.9 },
        { at: cue("easy") - 0.2, to: { x: 2645, y: 190, s: 0.82 }, dur: 1.3 },
        { at: cue("easyClose"), to: { x: X[3]! + 520, y: 350, s: 1.36 }, dur: 1.4, drift: 0.01 },
      ],
      update(t) {
        focus.forEach((when, i) => reveal(labels[i]!, t, when + 0.1));
        easy.forEach((el, i) => reveal(el, t, cue("easyClose") + 0.5 + i * 0.12));
        [...names.children].forEach((el, i) => reveal(el as HTMLElement, t, cue("easy") + 0.45 + i * 0.09, { dur: 0.4 }));
      },
    };
  },

  /** One tap on a school word. */
  async s04(_time, cue) {
    paper(-160);
    const room = await openRoom(["en"], ["today", "parts"]);
    const phone = device("phone", 0, 0, 470, 800, 1.12);
    mountStudent(phone, room.students[0]!);
    const chip = () => [...phone.querySelectorAll<HTMLElement>(".is-newest .sv-chip")].at(-1);
    const finger = press(tapMark(0.6), chip, cue("tap"));
    const notes = [
      { el: note("Translation", 30), when: cue("translation"), target: chip, up: 32 },
      { el: note("Explained in easy German", 30), when: cue("explanation"), target: () => phone.querySelector(".is-newest .sv-explain:not([hidden])"), up: 24 },
    ].map((n) => {
      const arrow = put(stroke("0 0 100 40", 5, "M97 20H6", "M20 6 5 20l15 14"), 0, 0, 74, 30);
      const attach = once(n.when, () => {
        const p = place(n.target());
        at(arrow, 482, p.cy - 15);
        at(n.el, 570, p.cy - n.up);
      });
      return { ...n, arrow, attach };
    });
    return {
      events: [[cue("tap"), () => chip()!.click()]],
      moves: [
        { at: 0, to: () => ({ x: 330, y: place(newest(phone)).y + 110, s: 1.6 }), drift: 0.012 },
        { at: cue("tap") + 0.15, to: () => ({ x: 470, y: place(chip()).cy + 14, s: 1.8 }), dur: 1.5, drift: 0.008 },
      ],
      update(t) {
        finger(t);
        for (const n of notes) {
          n.attach(t);
          draw(n.arrow, t, n.when, 0.45);
          reveal(n.el, t, n.when + 0.15, { y: 14 });
        }
      },
    };
  },

  /** Three taps, one strip. Nobody sees who. */
  async s05(time, cue) {
    cover("pink");
    const room = await openRoom(["ar", "en", "tr", "de-simple"], ["today", "parts", "task", "common"]);
    const title = card("pink", 290, "Lost?", "One tap.");
    const phones = [74, 674, 1274].map((x, i) => {
      const screen = device("phone", x, -330, 540, 940, 1.3);
      screen.classList.add("f-short");
      mountStudent(screen, room.students[i]!);
      return screen;
    });
    const radar = put(h("div", { class: "f-radar" }), 60, 560, 1800);
    mountTeacher(radar, room, { compact: true });
    // The teacher tries again: laptop and one phone, out of sight until the cut.
    const OFF = 4000;
    const laptop = device("laptop", OFF, 30, 1290, 860);
    mountTeacher(laptop, room, { mic: true });
    const own = device("phone", OFF + 1180, 110, 560, 860, 1.32);
    own.classList.add("f-short");
    own.parentElement!.classList.add("f-cut");
    mountStudent(own, room.students[1]!);

    const order = [phones[1]!, phones[0]!, phones[2]!];
    const when = [cue("tap1"), cue("tap2"), cue("tap3")];
    const fingers = when.map((time, i) => press(tapMark(), () => unclearButton(order[i]!), time));
    const final = cue("final");
    return {
      events: [
        ...when.map((time, i): [number, () => void] => [time, () => unclearButton(order[i]!)!.click()]),
        [cue("speak") - 0.05, () => void room.delays.fill(cue("landed") - final)],
        ...speech(time.german[0]!, final),
      ],
      full: (t) => t < cue("phones"),
      moves: [
        { at: 0, to: { x: 960, y: 478, s: 1 }, drift: 0.006 },
        { at: cue("toRadar"), to: () => { const p = place(radar.querySelector(".tv-radar")); return { x: 960, y: p.y + p.h + 50 - STAGE_H / 2.08, s: 1.04 }; }, dur: 1.6, drift: 0.006 },
        { at: cue("speak"), to: { x: OFF + 900, y: 462, s: 1.06 }, drift: 0.008 },
      ],
      update(t) {
        title.hidden = t >= cue("phones");
        const [one, two] = [...title.querySelectorAll<HTMLElement>("span")];
        reveal(one!, t, 0.1, { y: 50 });
        reveal(two!, t, time.lines[0]!.parts[1]!.start - 0.08, { y: 50 });
        for (const finger of fingers) finger(t);
      },
    };
  },

  /** The heart of the film. The recognition is drawn as a diagram, never as a hand. */
  async s06(_time, cue) {
    cover("cyan");
    const title = card("cyan", 236, "A deaf student", "can answer.");
    const room = await openRoom(["de-simple", "ar", "uk", "tr"], ["today", "parts", "common"]);
    const phone = device("phone", 0, 0, 560, 930, 1.32);
    const laptop = device("laptop", 1260, 20, 1400, 890);
    mountTeacher(laptop, room, { mic: true });

    const NS = "http://www.w3.org/2000/svg";
    const shape = (name: string, attributes: Record<string, string | number>) => {
      const el = document.createElementNS(NS, name);
      for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
      return el;
    };
    /** 21 points per hand, as MediaPipe counts them. The heights mean nothing. */
    const row = (seed: number, y: number, size: number) =>
      Array.from({ length: 21 }, (_, i) => {
        const v = Math.sin(i * (0.55 + seed * 0.23) + seed * 2.1) * 0.6 + Math.sin(i * 1.7 + seed) * 0.4;
        return shape("circle", { cx: 26 + i * 17.4, cy: y + v * size, r: 0, fill: "#1d3fc4" });
      });
    const [MATCH, ROW_Y, ROW_GAP] = [1, 236, 62];
    const glow = shape("rect", { x: 10, y: ROW_Y + MATCH * ROW_GAP - 28, width: 0, height: 56, rx: 10, fill: "#4de3ff" });
    const live = row(3, 108, 40);
    const recorded = [5, 3, 8].map((seed, i) => row(seed, ROW_Y + i * ROW_GAP, 18));
    const plot = shape("svg", { viewBox: "0 0 400 408" });
    plot.append(glow, ...live, ...recorded.flat());
    const seen = h("p", { style: "top: 4.5%" });
    const finder = stroke("0 0 100 100", 2.4, "M4 22V4h18", "M78 4h18v18", "M96 78v18H78", "M22 96H4V78");
    Object.assign(finder.style, { inset: "24% 22% auto", width: "56%", height: "55%" });
    const stored = h("p", { style: "top: 43%" }, "Recorded signs");
    const bar = h("div", { class: "sc-bar", hidden: true });
    const view = h("div", { class: "f-cam-view" }, plot as unknown as HTMLElement, finder, seen, stored, bar);
    const scripted = h("p", { class: "f-scripted" }, "Sign input scripted for this video");
    film.append(scripted);

    let send: (() => void) | undefined;
    const panel: MountSignCamera = (root, { onSign }) => {
      send = () => onSign({ gloss: "WIEDERHOLEN", de: "Bitte wiederholen." });
      root.append(h("div", { class: "f-cam", lang: "en" }, view));
      return () => root.replaceChildren();
    };
    mountStudent(phone, room.students[0]!, panel);
    phone.querySelector<HTMLElement>(".sv-act-sign")!.click();
    while (!send) await wait(20);

    const english = ["“Please", "repeat.”"].map((text) => headline(text, 0, 0, 84, "deep"));
    const stays = note("The picture stays here", 44);
    const ring = put(stroke("0 0 400 400", 7, "M44 18C150 4 290 5 366 15c28 8 28 90 26 190 0 100 2 168-24 178-110 13-240 12-332 2C8 378 9 290 8 200 8 110 4 34 66 12"), 0, 0);
    ring.setAttribute("preserveAspectRatio", "none");
    const item = () => laptop.querySelector(".tv-item-sign");
    const circle = once(cue("stay"), () => {
      const p = place(view);
      put(ring, p.x - 40, p.y - 30, p.w + 80, p.h + 60);
      at(stays, p.x + p.w + 90, p.cy - 40);
    });
    const translate = once(cue("english"), () => {
      const y = place(item()).y;
      english.forEach((el, i) => at(el, 2720 + (i ? 32 : 0), y + 20 + i * 82));
    });
    return {
      full: (t) => t < cue("phone"),
      events: [
        [cue("propose"), () => {
          // The same parts and the same 1.5 seconds as in src/signs/camera.ts.
          bar.replaceChildren(
            h("div", { class: "sc-bar-text" }, h("p", { class: "sc-bar-own" }, "Bitte wiederholen."), h("p", { class: "sc-bar-note" }, "Wird gesendet …")),
            h("div", { class: "sc-count", style: "animation-duration: 1500ms" }),
            h("button", { type: "button", class: "sc-cancel" }, "Abbrechen"),
          );
          bar.hidden = false;
        }],
        [cue("send"), () => void (bar.hidden = true)],
        [cue("arrive") - 0.02, () => send!()],
      ],
      moves: [
        { at: 0, to: { x: 760, y: 465, s: 0.98 }, drift: 0.01 },
        { at: cue("points") - 0.75, to: () => ({ x: 280, y: place(view).cy, s: 1.72 }), dur: 1.6, drift: 0.006 },
        { at: cue("stay") - 0.15, to: { x: 560, y: 480, s: 1.02 }, dur: 1.3 },
        { at: cue("toTeacher"), to: { x: 1960, y: 465, s: 1.0 }, dur: 1.15, drift: 0.004 },
        { at: cue("arrive") + 1.15, to: () => { const p = place(item()); return { x: p.x - 62 + W / 3.7, y: p.cy + 100, s: 1.85 }; }, dur: 1.7, drift: 0.006 },
      ],
      update(t) {
        title.hidden = t >= cue("phone");
        [...title.querySelectorAll<HTMLElement>("span")].forEach((el, i) => reveal(el, t, 0.1 + i * 0.35, { y: 50 }));
        const pointing = t >= cue("points");
        seen.textContent = pointing ? "Points of the hands" : "Camera picture";
        finder.style.opacity = String(1 - progress(t, cue("points") - 0.1, 0.3));
        live.forEach((dot, i) => dot.setAttribute("r", String(6.4 * progress(t, cue("points") + 0.2 + i * 0.075, 0.3))));
        stored.style.opacity = String(progress(t, cue("compare") - 0.1, 0.4));
        const match = progress(t, cue("match"), 0.45);
        glow.setAttribute("width", String(380 * match));
        recorded.forEach((dots, k) =>
          dots.forEach((dot, i) => {
            dot.setAttribute("r", String(3.8 * progress(t, cue("compare") + k * 0.22 + i * 0.012, 0.3)));
            dot.setAttribute("opacity", String(k === MATCH ? 1 : 1 - 0.72 * match));
          }),
        );
        circle(t);
        draw(ring, t, cue("stay") + 0.1, 0.9);
        ring.style.opacity = String(1 - progress(t, cue("toTeacher"), 0.3));
        reveal(stays, t, cue("stay") + 0.55, { until: cue("toTeacher") });
        translate(t);
        english.forEach((el, i) => reveal(el, t, cue("english") + i * 0.1, { y: 16 }));
      },
    };
  },

  /** What it is not, and what comes next. */
  async s07(_time, cue) {
    paper(144);
    const not = [headline("Not full German", 240, 84, 190), headline("Sign Language", 240, 276, 190)];
    const thirty = headline("30 classroom signs", 240, 588, 112, "deep");
    const letters = headline("+ the finger alphabet", 240, 732, 112, "deep");
    const X = 6000;
    const frame = h("iframe", { src: `${import.meta.env.BASE_URL}train` });
    const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
    device("laptop", X, 40, 1392, 912).append(frame);
    await loaded;
    const page = frame.contentDocument!;
    while (!page.querySelector("h1, h2")) await wait(50);
    [...page.querySelectorAll("button")].find((b) => /^english$/i.test(b.textContent!.trim()))?.click();
    await wait(200);
    await page.fonts.ready;
    return {
      full: (t) => t < cue("train"),
      moves: [
        { at: 0, to: { x: 960, y: 540, s: 1 }, drift: 0.004 },
        { at: cue("train"), to: { x: X + 696, y: 470, s: 1.04 }, drift: 0.01 },
        { at: cue("list"), to: { x: X + 696, y: 420, s: 1.32 }, dur: 2.2, drift: 0.006 },
      ],
      update(t) {
        not.forEach((el, i) => reveal(el, t, cue("notfull") + i * 0.12, { y: 50 }));
        reveal(thirty, t, cue("thirty"));
        reveal(letters, t, cue("alphabet"));
      },
    };
  },

  async s08(_time, cue) {
    cover("green");
    const room = await openRoom(["uk", "ar", "tr", "de-simple"], ["today", "parts", "common"]);
    const phone = device("phone", 150, 140, 590, 780, 1.28);
    mountStudent(phone, room.students[0]!);
    phone.querySelector<HTMLElement>(".sv-act-ask")!.click();
    const field = phone.querySelector("textarea")!;
    const asked = put(h("div", { class: "f-asked" }), 850, 250, 960);
    mountTeacher(asked, room, { compact: true });
    const labels = [label("Ukrainian", 160, 44), label("German", 860, 154)];
    for (const el of labels) el.style.color = "var(--f-deep)";
    const asking = headline("Ukrainian", 800, 560, 128, "deep");
    const english = note("“Can we also use 8 as the common denominator?”", 40);
    const send = () => phone.querySelector<HTMLElement>(".sv-send");
    const finger = press(tapMark(), send, cue("ask"));
    const text = QUESTION.t.uk;
    let typed = 0;
    const translate = once(cue("english"), () => {
      const p = place(asked);
      at(english, p.x, p.y + p.h + 34);
    });
    return {
      events: [[cue("ask"), () => send()!.click()]],
      moves: [
        { at: 0, to: { x: 740, y: 590, s: 1.34 }, drift: 0.01 },
        { at: cue("move"), to: { x: 965, y: 478, s: 1 }, dur: 1.1, drift: 0.008 },
      ],
      update(t) {
        const n = Math.round(text.length * clamp((t - cue("type")) / (cue("typed") - cue("type"))));
        if (n !== typed) {
          typed = n;
          field.value = text.slice(0, n);
          field.dispatchEvent(new Event("input", { bubbles: true }));
        }
        finger(t);
        asked.style.visibility = asked.querySelector(".tv-item") ? "visible" : "hidden";
        reveal(asked, t, cue("arrive") - 0.1, { y: 60 });
        reveal(asking, t, 0.25, { until: cue("move") });
        reveal(labels[0]!, t, cue("move") + 0.6);
        reveal(labels[1]!, t, cue("arrive") + 0.15);
        translate(t);
        reveal(english, t, cue("english"), { y: 18 });
      },
    };
  },

  s09(_time, cue) {
    paper(144);
    const Y = [148, 388, 628];
    const lines = [headline("No account.", 432, Y[0]!, 134), headline("Lessons are not stored.", 432, Y[1]!, 134), headline("The camera picture", 432, Y[2]!, 134), headline("stays on the phone.", 432, Y[2]! + 144, 134)];
    const ticks = Y.map((y) => put(stroke("0 0 100 80", 15, "M6 44 36 74 94 6"), 240, y + 24, 130, 104));
    const when = [cue("line1"), cue("line2"), cue("line3")];
    return {
      full: () => true,
      moves: [{ at: 0, to: { x: 960, y: 540, s: 1 }, drift: 0.005 }],
      update(t) {
        lines.forEach((el, i) => reveal(el, t, i === 3 ? when[2]! + 0.35 : when[i]!));
        ticks.forEach((el, i) => draw(el, t, when[i]! + 0.05, 0.4));
      },
    };
  },

  async s10(time, cue) {
    paper(144);
    put(h("div", { class: "f-foot" }), -4800, 864, 14400, 2000);
    const room = await openRoom(["ar"], ["today", "parts"]);
    const phone = device("phone", 1400, 1120, 420, 620, 1.02);
    mountStudent(phone, room.students[0]!);
    const one = headline("The teacher speaks German.", 236, 96, 130);
    const two = headline("Every student reads along.", 236, 250, 130);
    const rule = put(stroke("0 0 1000 22", 5, "M2 6 997 3", "M5 19 992 17"), 240, 398, 100, 26);
    rule.setAttribute("preserveAspectRatio", "none");
    const address = put(h("p", { class: "f-address" }, "swulfen13.github.io/classbridge"), 240, 552);
    const demo = put(h("p", { class: "f-button" }, "Try the 90-second demo lesson"), 240, 680);
    const credits = put(h("p", { class: "f-credits" }, "Voice: Kokoro, generated locally. Built with Claude Code."), 240, 948);
    return {
      full: () => true,
      moves: [{ at: 0, to: { x: 960, y: 540, s: 1 }, drift: 0 }],
      update(t) {
        rule.style.width = `${two.offsetWidth - 12}px`;
        reveal(one, t, cue("one"), { y: 44 });
        reveal(two, t, cue("two"), { y: 44 });
        draw(rule, t, cue("rule"), 0.7);
        const rise = progress(t, cue("address"), 1.1);
        phone.parentElement!.style.top = `${lerp(1120, 540, rise)}px`;
        reveal(address, t, cue("address"));
        reveal(demo, t, time.lines[2]!.start - 0.05);
        reveal(credits, t, time.lines[2]!.start + 0.5);
      },
    };
  },

  /** One still for the video page. */
  async thumb() {
    paper(144);
    put(h("div", { class: "f-foot" }), -4800, 768, 14400, 2000);
    headline("One teacher.", 236, 72, 214);
    headline("Seven languages.", 236, 288, 214);
    const room = await openRoom(["ar", "uk", "en"], ["today", "parts"]);
    [240, 800, 1360].forEach((x, i) => {
      const screen = device("phone", x, 576, 500, 690, 1.2);
      screen.parentElement!.style.boxShadow = "0 0 0 8px #fff";
      mountStudent(screen, room.students[i]!);
    });
    return { full: () => true, moves: [{ at: 0, to: { x: 960, y: 540, s: 1 }, drift: 0 }] };
  },
};

// ---- what the renderer calls ----

let shot: Shot;
let time: SceneTime;
let look: (t: number) => View;
let events: [number, () => void][] = [];

/** Builds a scene. The clock of the page still runs by itself here. */
async function open(scene: SceneTime) {
  time = scene;
  await loadFonts(film);
  const cue: Cue = (name) => {
    const value = scene.cues[name];
    if (value === undefined) throw new Error(`film: cue ${name} is missing in ${scene.id}`);
    return value;
  };
  shot = await scenes[scene.id]!(scene, cue);
  look = camera(shot.moves);
  events = [...(shot.events ?? [])].sort((a, b) => a[0] - b[0]);
  await wait(700);
  await document.fonts.ready;
}

function frame(t: number) {
  setFilmTime(t);
  while (events.length && events[0]![0] <= t) events.shift()![1]();
  const full = shot.full?.(t) ?? false;
  film.classList.toggle("f-full", full);
  const view = look(t);
  world.dataset.scale = String(view.s);
  world.style.transform = `translate(${W / 2 - view.x * view.s}px, ${(full ? H : STAGE_H) / 2 - view.y * view.s}px) scale(${view.s})`;
  shot.update?.(t);
  const line = time.lines.find((l) => !l.quiet && t >= l.start - 0.04 && t < l.end + 0.35);
  const part = line?.parts.findLast((p) => t >= p.start - 0.04) ?? line?.parts[0];
  sub.textContent = part?.text ?? "";
  seekAnimations(t);
}

Object.assign(window, { film: { open, frame } });
