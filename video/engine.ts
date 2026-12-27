/** Everything on screen is a function of the time inside a scene. Nothing here has a clock of its own. */

export const W = 1920;
export const H = 1080;
/** The white strip at the bottom belongs to the subtitles. */
export const BAND = 124;
export const STAGE_H = H - BAND;

export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

/** cubic-bezier(x1, y1, x2, y2) as in CSS. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  return (x: number) => {
    if (x <= 0 || x >= 1) return clamp(x);
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}
export const out = bezier(0.16, 1, 0.3, 1);
export const inOut = bezier(0.65, 0, 0.2, 1);
export const progress = (t: number, at: number, dur: number, ease = out) => ease((t - at) / dur);

/** What the camera looks at: the middle of the picture and how large everything is. */
export interface View {
  x: number;
  y: number;
  s: number;
}
export interface Move {
  at: number;
  /** A function is asked when the move begins, because only then the app shows what the camera goes to. */
  to: View | (() => View);
  dur?: number;
  /** Growth per second after that, so no picture stands dead still. */
  drift?: number;
}

export function camera(moves: Move[]) {
  const targets = new Map<Move, View>();
  const target = (m: Move) => {
    let view = targets.get(m);
    if (!view) targets.set(m, (view = typeof m.to === "function" ? m.to() : m.to));
    return view;
  };
  return (t: number): View => {
    let now: View | undefined;
    for (const [i, m] of moves.entries()) {
      if (i && t < m.at) break;
      const until = Math.min(t, moves[i + 1]?.at ?? Infinity);
      const to = { ...target(m) };
      to.s *= 1 + (m.drift ?? 0.004) * Math.max(0, until - m.at);
      if (!now || !m.dur) {
        now = to;
        continue;
      }
      const p = inOut((until - m.at) / m.dur);
      const s = Math.exp(lerp(Math.log(now.s), Math.log(to.s), p));
      now = { x: lerp(now.x, to.x, p), y: lerp(now.y, to.y, p), s };
    }
    return now!;
  };
}

/** Appears: rises a little and fades in. Gone before `at` and after `until`. */
export function reveal(el: HTMLElement | SVGElement, t: number, at: number, { dur = 0.55, y = 28, until = Infinity, from = 1 }: { dur?: number; y?: number; until?: number; from?: number } = {}) {
  const p = progress(t, at, dur);
  const gone = until === Infinity ? 0 : progress(t, until, 0.25);
  el.style.opacity = String(clamp(p * 1.6) * (1 - gone));
  el.style.translate = `0 ${(1 - p) * y}px`;
  if (from !== 1) el.style.scale = String(lerp(from, 1, p));
}

/** Draws the strokes of an SVG one after the other, like a pen. */
export function draw(svg: SVGElement, t: number, at: number, dur: number) {
  const paths = [...svg.querySelectorAll("path")];
  const each = dur / paths.length;
  paths.forEach((path, i) => {
    path.setAttribute("pathLength", "1");
    const p = progress(t, at + i * each * 0.8, each, inOut);
    path.style.strokeDasharray = "1 1";
    path.style.strokeDashoffset = String(1 - p);
    path.style.opacity = p > 0 ? "1" : "0";
  });
}

const known = new WeakMap<Animation, number>();
/** CSS animations and transitions of the app follow the time of the film, including those that have just begun. */
export function seekAnimations(t: number) {
  const documents = [document, ...[...document.querySelectorAll("iframe")].flatMap((f) => (f.contentDocument ? [f.contentDocument] : []))];
  for (const doc of documents)
    for (const animation of doc.getAnimations()) {
      let since = known.get(animation);
      if (since === undefined) {
        known.set(animation, (since = t));
        animation.pause();
      }
      const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
      const ms = (t - since) * 1000;
      if (ms >= end) animation.finish();
      else animation.currentTime = ms;
    }
}
