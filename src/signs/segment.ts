import { isPlausibleBody, palmCenter, palmSize, shoulderWidth, type Frame } from "./features";

/**
 * Finds where one sign begins and ends, so nobody has to press a button.
 *
 * "sign":   from the moment a hand appears or starts to move until it rests or leaves the picture.
 * "letter": a hand shape held still ("hold"), or a movement that ends in stillness ("move").
 */
export type SegmentKind = "sign" | "hold" | "move";
export interface Segment {
  kind: SegmentKind;
  frames: Frame[];
}
export interface Segmenter {
  /** Feed every frame in order. Returns what was completed by this frame. */
  push(frame: Frame): Segment[];
  /** True while a movement is being followed. */
  readonly active: boolean;
  reset(): void;
}

// Speeds in shoulder widths per second. Starting values, to be checked once there are real recordings.
const START_SPEED = 0.6;
const STOP_SPEED = 0.35;
/** Speed is measured over this span, because single frames jitter. */
const SPEED_SPAN_MS = 100;
const GONE_MS = 200;
const REST_MS = 450;
export const MIN_SIGN_MS = 300;
export const MAX_SIGN_MS = 4000;
/** Lowering the hands after a finished sign is not a sign of its own. */
const LOWERING_MS = 700;
const HOLD_MS = 500;
const MIN_MOVE_MS = 200;
const MAX_MOVE_MS = 1800;
/** Finger movement counts too, but less than moving the whole hand. */
const FINGER_WEIGHT = 0.4;
const TIPS = [4, 8, 12, 16, 20] as const;
const DEFAULT_UNIT_PER_PALM = 1 / 0.26;

interface HandPosition {
  side: "left" | "right";
  x: number;
  y: number;
  tips: { x: number; y: number }[];
}
interface Entry {
  t: number;
  hands: HandPosition[];
}

function positions(frame: Frame): HandPosition[] {
  return frame.hands.map(({ side, points }) => {
    const palm = palmCenter(points);
    return { side, ...palm, tips: TIPS.map((i) => ({ x: points[i]!.x - palm.x, y: points[i]!.y - palm.y })) };
  });
}

/** Tracks the speed of the fastest hand in shoulder widths per second. */
class Speedometer {
  private history: Entry[] = [];
  private unit = 0;

  measure(frame: Frame): number {
    const palm = Math.max(0, ...frame.hands.map((hand) => palmSize(hand.points)));
    if (frame.pose && isPlausibleBody(frame.pose, palm)) this.unit = shoulderWidth(frame.pose);
    else if (!this.unit && palm > 0) this.unit = palm * DEFAULT_UNIT_PER_PALM;

    const now: Entry = { t: frame.t, hands: positions(frame) };
    this.history.push(now);
    while (this.history.length > 2 && frame.t - this.history[1]!.t >= SPEED_SPAN_MS) this.history.shift();
    const then = this.history[0]!;
    const seconds = (now.t - then.t) / 1000;
    if (seconds <= 0 || !this.unit) return 0;

    let fastest = 0;
    for (const hand of now.hands) {
      // Nearest earlier hand, not the same label: labels flip now and then.
      let best: HandPosition | null = null;
      for (const old of then.hands) {
        if (!best || Math.hypot(old.x - hand.x, old.y - hand.y) < Math.hypot(best.x - hand.x, best.y - hand.y)) best = old;
      }
      if (!best) continue;
      const moved = Math.hypot(hand.x - best.x, hand.y - best.y);
      const fingers = hand.tips.reduce((sum, tip, i) => sum + Math.hypot(tip.x - best.tips[i]!.x, tip.y - best.tips[i]!.y), 0) / TIPS.length;
      fastest = Math.max(fastest, (moved + FINGER_WEIGHT * fingers) / this.unit / seconds);
    }
    return fastest;
  }

  reset() {
    this.history = [];
    this.unit = 0;
  }
}

const cut = (frames: Frame[], until: number) => frames.filter((f) => f.t <= until);
const duration = (frames: Frame[]) => (frames.length ? frames[frames.length - 1]!.t - frames[0]!.t : 0);

function signSegmenter(): Segmenter {
  const speed = new Speedometer();
  let buffer: Frame[] = [];
  /** idle: waiting, following: inside a sign, spent: too long, waiting for rest. */
  let state: "idle" | "following" | "spent" = "idle";
  let hadHands = false;
  /** The hands were resting in view right after a sign, so the next short movement may only be lowering them. */
  let afterSign = false;
  let mayBeLowering = false;
  let lastSeen = -Infinity;
  let lastMoved = -Infinity;

  const finish = (until: number, leftPicture: boolean): Segment[] => {
    const frames = cut(buffer, until);
    const wasFollowing = state === "following";
    const lowering = mayBeLowering && leftPicture && duration(frames) < LOWERING_MS;
    buffer = [];
    state = "idle";
    mayBeLowering = false;
    if (!wasFollowing || lowering || duration(frames) < MIN_SIGN_MS) {
      if (leftPicture) afterSign = false;
      return [];
    }
    afterSign = !leftPicture;
    return [{ kind: "sign", frames }];
  };

  return {
    get active() {
      return state === "following";
    },
    push(frame) {
      const v = speed.measure(frame);
      const visible = frame.hands.length > 0;
      if (visible) lastSeen = frame.t;
      const appeared = visible && !hadHands;
      if (visible) hadHands = true;
      else if (frame.t - lastSeen > GONE_MS) hadHands = false;

      if (state === "idle") {
        // Keep a little run-up, so the start of the movement is not cut off.
        buffer = buffer.filter((f) => frame.t - f.t <= SPEED_SPAN_MS && f.hands.length > 0);
        if (visible) buffer.push(frame);
        if (appeared || (visible && v > START_SPEED)) {
          state = "following";
          mayBeLowering = afterSign && !appeared;
          lastMoved = frame.t;
          if (appeared) buffer = [frame];
        }
        return [];
      }

      buffer.push(frame);
      if (visible && v > STOP_SPEED) lastMoved = frame.t;
      if (frame.t - lastSeen > GONE_MS) return finish(lastSeen, true);
      if (visible && frame.t - lastMoved > REST_MS) return finish(lastMoved + SPEED_SPAN_MS, false);
      if (duration(buffer) > MAX_SIGN_MS) {
        state = "spent";
        buffer = [frame];
      }
      return [];
    },
    reset() {
      speed.reset();
      buffer = [];
      state = "idle";
      hadHands = afterSign = mayBeLowering = false;
      lastSeen = lastMoved = -Infinity;
    },
  };
}

function letterSegmenter(): Segmenter {
  const speed = new Speedometer();
  let moving: Frame[] = [];
  let holding: Frame[] = [];
  /** A held shape is reported once; the hand has to move before the next one counts. */
  let reported = false;
  let lastSeen = -Infinity;
  let lastMoved = -Infinity;
  const clear = () => {
    moving = [];
    holding = [];
    reported = false;
  };

  return {
    get active() {
      return moving.length > 0 || (holding.length > 0 && !reported);
    },
    push(frame) {
      const v = speed.measure(frame);
      if (frame.hands.length === 0) {
        if (frame.t - lastSeen <= GONE_MS) return [];
        const frames = moving;
        clear();
        // The hand left the picture right after moving.
        return duration(frames) >= MIN_MOVE_MS && duration(frames) <= MAX_MOVE_MS ? [{ kind: "move", frames }] : [];
      }
      lastSeen = frame.t;

      // Two thresholds, so a speed near the limit does not flicker between moving and holding.
      if (v > (moving.length ? STOP_SPEED : START_SPEED)) {
        if (!moving.length) moving = holding.filter((f) => frame.t - f.t <= SPEED_SPAN_MS);
        moving.push(frame);
        lastMoved = frame.t;
        holding = [];
        reported = false;
        return [];
      }

      if (frame.t - lastMoved > SPEED_SPAN_MS) holding.push(frame);
      else if (moving.length) moving.push(frame);
      if (reported) {
        holding = holding.slice(-1);
        return [];
      }
      if (duration(holding) < HOLD_MS) return [];

      const segments: Segment[] = [];
      if (duration(moving) >= MIN_MOVE_MS && duration(moving) <= MAX_MOVE_MS) segments.push({ kind: "move", frames: moving });
      segments.push({ kind: "hold", frames: holding });
      moving = [];
      holding = [];
      reported = true;
      return segments;
    },
    reset() {
      speed.reset();
      clear();
      lastSeen = lastMoved = -Infinity;
    },
  };
}

export const createSegmenter = (mode: "sign" | "letter"): Segmenter => (mode === "sign" ? signSegmenter() : letterSegmenter());
