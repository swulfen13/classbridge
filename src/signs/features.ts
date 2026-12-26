/**
 * From raw landmarks to a compact description of one sign that does not depend on who signs where.
 *
 * - Position and distance to the camera drop out: hand shape is measured in hand sizes from the wrist,
 *   hand position in shoulder widths from the middle of the shoulders.
 * - Where the hand is relative to the body stays in, because it tells signs apart.
 * - Left-handed signers are mirrored, so hand 0 is always the dominant hand, drawn as a right hand.
 * - Every sign is resampled to FRAMES steps, so slow and fast signing can be compared.
 */

export interface Point {
  x: number;
  y: number;
  z: number;
}
/** Coordinates in units of the image HEIGHT for both x and y (x grows to the right of the unmirrored image). */
export interface HandFrame {
  /** The signer's own left or right hand. */
  side: "left" | "right";
  /** 21 MediaPipe hand landmarks. */
  points: readonly Point[];
}
export interface PoseFrame {
  nose: Point;
  leftShoulder: Point;
  rightShoulder: Point;
}
export interface Frame {
  /** Milliseconds, any origin. */
  t: number;
  hands: readonly HandFrame[];
  pose: PoseFrame | null;
}

export const FRAMES = 20;
/** Landmark 0 is the wrist and always the origin, so only 1..20 are stored. */
export const POINTS = 20;
/** Per hand and frame: present, palm x, palm y, then 20 × (x, y, z). */
export const HAND_SIZE = 3 + POINTS * 3;
export const DATA_SIZE = FRAMES * 2 * HAND_SIZE;
/** Values are stored as one signed byte in steps of 1/50, which is finer than the camera's own noise. */
export const SCALE = 50;

export interface Features {
  /** How long the sign took. */
  ms: number;
  /** Nose relative to the middle of the shoulders, or null if the body was not visible. */
  nose: readonly [number, number] | null;
  /** Hand size in shoulder widths, dominant hand first. Only used for drawing. */
  sizes: readonly [number, number];
  data: Int8Array;
}

/** Typical palm length ÷ shoulder width. Stands in for the shoulders when only a hand is visible (finger alphabet). */
const PALM_PER_SHOULDERS = 0.26;
/** Hand tracking gaps up to this long are filled in. */
const MAX_GAP_MS = 250;
const PALM = [0, 5, 9, 13, 17] as const;

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const dist2d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export function palmCenter(points: readonly Point[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const i of PALM) {
    x += points[i]!.x;
    y += points[i]!.y;
  }
  return { x: x / PALM.length, y: y / PALM.length };
}

/** Largest of several palm lengths, so a hand seen from the side is not mistaken for a small hand. */
export function palmSize(points: readonly Point[]): number {
  return Math.max(dist(points[0]!, points[5]!), dist(points[0]!, points[9]!), dist(points[0]!, points[17]!));
}

export const shoulderWidth = (pose: PoseFrame) => dist2d(pose.leftShoulder, pose.rightShoulder);

/**
 * The body model sometimes finds nonsense, e.g. when arms cover the shoulders. A real body has its nose above the
 * shoulders, and shoulders clearly wider than a palm. Seen on a real photo, where it took a wrist for the shoulders.
 */
export function isPlausibleBody(pose: PoseFrame, handSize: number): boolean {
  const width = shoulderWidth(pose);
  const shoulderY = (pose.leftShoulder.y + pose.rightShoulder.y) / 2;
  return width > handSize * 1.6 && shoulderY - pose.nose.y > width * 0.15;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

interface Tracked {
  t: number;
  hands: [readonly Point[] | null, readonly Point[] | null];
}

/**
 * MediaPipe sometimes flips left and right for a few frames. Hands are matched to where they just were;
 * the label only decides when there is no recent position. Index 0 = right hand, 1 = left hand.
 */
function trackHands(frames: readonly Frame[]): Tracked[] {
  const last: ({ x: number; y: number; t: number } | null)[] = [null, null];
  return frames.map(({ t, hands }) => {
    const found = hands.slice(0, 2).map((hand) => ({ hand, at: palmCenter(hand.points), size: palmSize(hand.points) }));
    /** Lower is a better match of this hand to this side. */
    const cost = (i: number, side: number) => {
      const { hand, at, size } = found[i]!;
      const label = (hand.side === "right") === (side === 0) ? 0 : 1;
      const prev = last[side];
      if (!prev || t - prev.t > MAX_GAP_MS) return label * 0.5 + 1;
      return label * 0.5 + Math.min(2, dist2d(at, prev) / Math.max(size, 1e-6));
    };
    const out: Tracked = { t, hands: [null, null] };
    const place = (i: number, side: number) => {
      out.hands[side] = found[i]!.hand.points;
      last[side] = { ...found[i]!.at, t };
    };
    if (found.length === 1) {
      place(0, cost(0, 0) <= cost(0, 1) ? 0 : 1);
    } else if (found.length === 2) {
      const straight = cost(0, 0) + cost(1, 1);
      const crossed = cost(0, 1) + cost(1, 0);
      // Same label twice and no history: in an unmirrored image the signer's right hand is on the left.
      const rightIsFirst = straight === crossed ? found[0]!.at.x <= found[1]!.at.x : straight < crossed;
      place(0, rightIsFirst ? 0 : 1);
      place(1, rightIsFirst ? 1 : 0);
    }
    return out;
  });
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

/** The hand at time t, blended from the neighbouring frames, or null if it was gone. */
function handAt(track: readonly Tracked[], side: 0 | 1, t: number): readonly Point[] | null {
  let before: Tracked | null = null;
  let after: Tracked | null = null;
  for (const entry of track) {
    if (!entry.hands[side]) continue;
    if (entry.t <= t) before = entry;
    else {
      after = entry;
      break;
    }
  }
  if (before?.t === t) return before.hands[side];
  if (before && after && after.t - before.t <= MAX_GAP_MS) {
    const f = (t - before.t) / (after.t - before.t);
    const a = before.hands[side]!;
    const b = after.hands[side]!;
    return a.map((p, i) => ({ x: lerp(p.x, b[i]!.x, f), y: lerp(p.y, b[i]!.y, f), z: lerp(p.z, b[i]!.z, f) }));
  }
  return null;
}

/** How much a hand does: frames visible plus the way it travels, in shoulder widths. */
function activity(track: readonly Tracked[], side: 0 | 1, unit: number): number {
  let seen = 0;
  let path = 0;
  let prev: { x: number; y: number } | null = null;
  for (const entry of track) {
    const points = entry.hands[side];
    if (!points) continue;
    seen++;
    const at = palmCenter(points);
    if (prev) path += dist2d(at, prev);
    prev = at;
  }
  return seen === 0 ? 0 : seen / track.length + path / unit;
}

const quantise = (value: number) => Math.max(-127, Math.min(127, Math.round(value * SCALE)));

/** Returns null if there is no usable hand in these frames. */
export function extractFeatures(frames: readonly Frame[]): Features | null {
  if (frames.length === 0) return null;
  const track = trackHands(frames);

  const sizes = [0, 1].map((side) => {
    const all = track.flatMap((entry) => (entry.hands[side] ? [palmSize(entry.hands[side]!)] : []));
    return all.length ? median(all) : 0;
  }) as [number, number];
  const handSize = Math.max(...sizes);
  if (!(handSize > 0)) return null;

  // The body barely moves during one sign, so its median is steadier than single frames.
  const poses = frames.flatMap((f) => (f.pose && isPlausibleBody(f.pose, handSize) ? [f.pose] : []));
  let unit = handSize / PALM_PER_SHOULDERS;
  let origin: { x: number; y: number };
  let nose: [number, number] | null = null;
  if (poses.length) {
    unit = median(poses.map(shoulderWidth));
    origin = {
      x: median(poses.map((p) => (p.leftShoulder.x + p.rightShoulder.x) / 2)),
      y: median(poses.map((p) => (p.leftShoulder.y + p.rightShoulder.y) / 2)),
    };
    nose = [(median(poses.map((p) => p.nose.x)) - origin.x) / unit, (median(poses.map((p) => p.nose.y)) - origin.y) / unit];
  } else {
    // No body in view: the middle of the hand's own path is the origin, so movement survives but not the place.
    const centers = track.flatMap((entry) => entry.hands.flatMap((points) => (points ? [palmCenter(points)] : [])));
    origin = { x: median(centers.map((c) => c.x)), y: median(centers.map((c) => c.y)) };
  }

  // With two equally busy hands this stays "right-handed"; classify.ts then also tries the mirrored version.
  const leftHanded = activity(track, 1, unit) > activity(track, 0, unit) * 1.3;
  const order: [0 | 1, 0 | 1] = leftHanded ? [1, 0] : [0, 1];
  const mirror = leftHanded ? -1 : 1;

  const start = track[0]!.t;
  const ms = track[track.length - 1]!.t - start;
  const data = new Int8Array(DATA_SIZE);
  for (let f = 0; f < FRAMES; f++) {
    const t = start + (ms * f) / (FRAMES - 1);
    order.forEach((side, slot) => {
      const points = handAt(track, side, t);
      if (!points) return;
      const base = (f * 2 + slot) * HAND_SIZE;
      const palm = palmCenter(points);
      data[base] = 1;
      data[base + 1] = quantise((mirror * (palm.x - origin.x)) / unit);
      data[base + 2] = quantise((palm.y - origin.y) / unit);
      const wrist = points[0]!;
      for (let p = 1; p <= POINTS; p++) {
        const at = base + 3 + (p - 1) * 3;
        data[at] = quantise((mirror * (points[p]!.x - wrist.x)) / sizes[side]);
        data[at + 1] = quantise((points[p]!.y - wrist.y) / sizes[side]);
        data[at + 2] = quantise((points[p]!.z - wrist.z) / sizes[side]);
      }
    });
  }

  return {
    ms: Math.round(ms),
    nose: nose && [mirror * nose[0], nose[1]],
    sizes: [sizes[order[0]] / unit, sizes[order[1]] / unit],
    data,
  };
}

/** Both hands swapped and mirrored, as if signed the other way round. */
export function mirrored(f: Features): Features {
  const data = new Int8Array(DATA_SIZE);
  for (let i = 0; i < FRAMES * 2; i++) {
    const from = i * HAND_SIZE;
    const to = (i ^ 1) * HAND_SIZE;
    data[to] = f.data[from]!;
    // Every value after "present" is x, y or part of a point; x sits at 1 and then at every first of three.
    for (let k = 1; k < HAND_SIZE; k++) data[to + k] = k === 1 || (k >= 3 && k % 3 === 0) ? -f.data[from + k]! : f.data[from + k]!;
  }
  return { ms: f.ms, nose: f.nose && [-f.nose[0], f.nose[1]], sizes: [f.sizes[1], f.sizes[0]], data };
}

/** Whether the second hand is part of the sign and not just passing through. */
export function isTwoHanded(f: Features): boolean {
  let seen = 0;
  for (let i = 1; i < FRAMES * 2; i += 2) seen += f.data[i * HAND_SIZE]!;
  return seen >= FRAMES / 3;
}
