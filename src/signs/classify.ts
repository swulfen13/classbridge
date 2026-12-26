import type { Dataset, Sample } from "./dataset";
import { FRAMES, HAND_SIZE, isTwoHanded, mirrored, POINTS, SCALE, type Features } from "./features";
import { letterByGloss, type SignKind } from "./vocab";

/**
 * k-nearest-neighbour: a new sign is compared with every recording, and the most similar ones decide.
 * There is no training step, so ten new recordings help at once.
 *
 * 1. A quick comparison at a few moments picks the best candidates of every gloss.
 * 2. Dynamic time warping (DTW) compares those exactly and forgives small differences in rhythm.
 * 3. The answer is "nothing" if even the best match is too far away, or if two glosses are too close.
 */

/** How many recordings of a gloss decide together. */
const K = 3;
const CANDIDATES_PER_GLOSS = 5;
const QUICK_FRAMES = [1, 6, 10, 14, 18] as const;
/** How many steps DTW may shift. */
const BAND = 3;

/*
 * Distances are in "hand sizes / shoulder widths" per frame. These limits are starting values from geometry,
 * NOT tuned on real recordings yet: check them with evaluate() and the live test in /train.
 */
const MAX_DISTANCE = 0.42;
const MIN_LIMIT = 0.16;
/** A gloss accepts what is up to this much further away than its own recordings are from each other. */
const LIMIT_FACTOR = 1.8;
const LIMIT_SAMPLES = 10;
/** The best gloss must be clearly closer than the second-best. */
const MAX_RATIO = 0.82;

const DEPTH_WEIGHT = 0.3;
/** The second hand supports, the dominant hand decides. */
const HAND_WEIGHTS = [1, 0.6] as const;
/** Squared distance for a hand that is there in one sign and missing in the other. */
const MISSING = 0.5;

/** Weighted values per hand: 60 for the shape, 4 for the place. */
const DIMS = POINTS * 3 + 4;

interface Vector {
  values: Float32Array;
  present: Uint8Array;
}
interface Entry {
  sample: Sample;
  vector: Vector;
}
interface GlossIndex {
  gloss: string;
  entries: Entry[];
  limit: number;
}
type Index = GlossIndex[];

/** Applies all weights once, so comparing is only subtracting and squaring. */
function toVector(f: Features, kind: SignKind): Vector {
  const values = new Float32Array(FRAMES * 2 * DIMS);
  const present = new Uint8Array(FRAMES * 2);
  // Letters are the same letter anywhere in the picture: only their movement counts, not the place.
  const origin = [0, 0];
  if (kind === "letter") {
    let n = 0;
    for (let i = 0; i < FRAMES * 2; i += 2) {
      const at = i * HAND_SIZE;
      if (!f.data[at]) continue;
      n++;
      origin[0]! += f.data[at + 1]!;
      origin[1]! += f.data[at + 2]!;
    }
    if (n) {
      origin[0]! /= n;
      origin[1]! /= n;
    }
  }
  const nose = kind === "sign" && f.nose ? f.nose : [0, 0];
  const xy = Math.sqrt(1 / POINTS) / SCALE;
  const depth = xy * Math.sqrt(DEPTH_WEIGHT);
  const place = Math.SQRT1_2;
  for (let i = 0; i < FRAMES * 2; i++) {
    const from = i * HAND_SIZE;
    if (!f.data[from]) continue;
    present[i] = 1;
    const hand = Math.sqrt(HAND_WEIGHTS[i % 2]!);
    const to = i * DIMS;
    for (let p = 0; p < POINTS * 3; p++) values[to + p] = f.data[from + 3 + p]! * (p % 3 === 2 ? depth : xy) * hand;
    const x = (f.data[from + 1]! - origin[0]!) / SCALE;
    const y = (f.data[from + 2]! - origin[1]!) / SCALE;
    // Half measured from the shoulders, half from the nose, so a tilted head matters a little.
    values[to + 60] = x * place * hand;
    values[to + 61] = y * place * hand;
    values[to + 62] = (x - nose[0]!) * place * hand;
    values[to + 63] = (y - nose[1]!) * place * hand;
  }
  return { values, present };
}

/** Squared distance between moment i of a and moment j of b. */
function momentDistance(a: Vector, i: number, b: Vector, j: number): number {
  let sum = 0;
  for (let hand = 0; hand < 2; hand++) {
    const inA = a.present[i * 2 + hand]!;
    const inB = b.present[j * 2 + hand]!;
    if (inA !== inB) sum += MISSING * HAND_WEIGHTS[hand]!;
    else if (inA) {
      let pa = (i * 2 + hand) * DIMS;
      let pb = (j * 2 + hand) * DIMS;
      for (const end = pa + DIMS; pa < end; pa++, pb++) {
        const d = a.values[pa]! - b.values[pb]!;
        sum += d * d;
      }
    }
  }
  return sum;
}

function quickDistance(a: Vector, b: Vector): number {
  let sum = 0;
  for (const i of QUICK_FRAMES) sum += momentDistance(a, i, b, i);
  return sum;
}

const rowA = new Float64Array(FRAMES + 1);
const rowB = new Float64Array(FRAMES + 1);

/** Average distance along the best alignment. The symmetric step weights make every path equally long. */
function dtw(a: Vector, b: Vector): number {
  let prev = rowA;
  let row = rowB;
  prev.fill(Infinity);
  prev[0] = 0;
  for (let i = 1; i <= FRAMES; i++) {
    row.fill(Infinity);
    const to = Math.min(FRAMES, i + BAND);
    for (let j = Math.max(1, i - BAND); j <= to; j++) {
      const d = momentDistance(a, i - 1, b, j - 1);
      row[j] = Math.min(prev[j - 1]! + 2 * d, prev[j]! + d, row[j - 1]! + d);
    }
    [prev, row] = [row, prev];
  }
  return Math.sqrt(prev[FRAMES]! / (2 * FRAMES));
}

/** Mean distance of the K closest recordings of one gloss, or null if there is nothing to compare with. */
function glossDistance(vector: Vector, entries: readonly Entry[], without?: string): number | null {
  const near = entries
    .filter((e) => e.sample.id !== without)
    .map((entry) => ({ entry, quick: quickDistance(vector, entry.vector) }))
    .sort((a, b) => a.quick - b.quick)
    .slice(0, CANDIDATES_PER_GLOSS)
    .map(({ entry }) => dtw(vector, entry.vector))
    .sort((a, b) => a - b)
    .slice(0, K);
  return near.length ? near.reduce((sum, d) => sum + d, 0) / near.length : null;
}

/** How far a gloss may reach: loosely recorded signs get more room, but never more than MAX_DISTANCE. */
function limitOf(entries: readonly Entry[], without?: string): number {
  const own = entries.filter((e) => e.sample.id !== without);
  if (own.length < K) return MAX_DISTANCE;
  const step = Math.max(1, Math.floor(own.length / LIMIT_SAMPLES));
  const typical = own
    .filter((_, i) => i % step === 0)
    .slice(0, LIMIT_SAMPLES)
    .map((e) => glossDistance(e.vector, own, e.sample.id)!)
    .sort((a, b) => a - b);
  // A high quantile instead of the maximum: one bad recording must not open the door.
  const spread = typical[Math.floor((typical.length - 1) * 0.8)]!;
  return Math.min(MAX_DISTANCE, Math.max(MIN_LIMIT, spread * LIMIT_FACTOR));
}

function buildIndex(samples: readonly Sample[], kind: SignKind): Index {
  const byGloss = new Map<string, Entry[]>();
  for (const sample of samples) {
    if (sample.kind !== kind || !isUsable(sample.features, kind)) continue;
    const entries = byGloss.get(sample.gloss) ?? [];
    entries.push({ sample, vector: toVector(sample.features, kind) });
    byGloss.set(sample.gloss, entries);
  }
  return [...byGloss].map(([gloss, entries]) => ({ gloss, entries, limit: limitOf(entries) }));
}

const cache = new WeakMap<Dataset, Partial<Record<SignKind, Index>>>();
function indexOf(dataset: Dataset, kind: SignKind): Index {
  let kinds = cache.get(dataset);
  if (!kinds) cache.set(dataset, (kinds = {}));
  return (kinds[kind] ??= buildIndex(dataset.samples, kind));
}

/** Without the shoulders nobody knows where the hand was, and for signs that matters. */
const isUsable = (f: Features, kind: SignKind) => kind === "letter" || f.nose !== null;

export interface Ranked {
  gloss: string;
  distance: number;
  /** Beyond this distance the gloss does not accept the sample. */
  limit: number;
}

function rankIndex(features: Features, index: Index, kind: SignKind, only?: ReadonlySet<string>, without?: Sample): Ranked[] {
  if (!isUsable(features, kind)) return [];
  const vectors = [toVector(features, kind)];
  // When both hands are busy, nobody can tell from the movement who is left-handed. So try both.
  if (kind === "sign" && isTwoHanded(features)) vectors.push(toVector(mirrored(features), kind));
  const ranked: Ranked[] = [];
  for (const { gloss, entries, limit } of index) {
    if (only && !only.has(gloss)) continue;
    const distance = Math.min(...vectors.map((v) => glossDistance(v, entries, without?.id) ?? Infinity));
    if (distance === Infinity) continue;
    ranked.push({ gloss, distance, limit: without?.gloss === gloss ? limitOf(entries, without.id) : limit });
  }
  return ranked.sort((a, b) => a.distance - b.distance);
}

export interface Match {
  gloss: string;
  /** 0..1, how clear the match is. A score for comparing, not a probability. */
  confidence: number;
}

function decide(ranked: readonly Ranked[]): Match | null {
  const [best, second] = ranked;
  if (!best || best.distance > best.limit) return null;
  const ratio = second ? best.distance / second.distance : 0;
  if (ratio > MAX_RATIO) return null;
  const closeness = 1 - best.distance / best.limit;
  const clearness = 1 - ratio / MAX_RATIO;
  return { gloss: best.gloss, confidence: Math.round((0.5 + 0.25 * closeness + 0.25 * clearness) * 100) / 100 };
}

/** All glosses by similarity, before anything is rejected. For the live test, which shows why nothing matched. */
export const rank = (sample: Features, dataset: Dataset, kind: SignKind, only?: ReadonlySet<string>): Ranked[] =>
  rankIndex(sample, indexOf(dataset, kind), kind, only);

/** `only` limits the answer to some glosses, e.g. to the letters that move. */
export const classify = (sample: Features, dataset: Dataset, kind: SignKind, only?: ReadonlySet<string>): Match | null =>
  decide(rank(sample, dataset, kind, only));

/** Prepares the comparison data, so the first real sign is as fast as all others. */
export function warmUp(dataset: Dataset, kind: SignKind): void {
  indexOf(dataset, kind);
}

const movingLetters: ReadonlySet<string> = new Set([...letterByGloss.values()].filter((l) => l.moves).map((l) => l.gloss));
const stillLetters: ReadonlySet<string> = new Set([...letterByGloss.values()].filter((l) => !l.moves).map((l) => l.gloss));
/** Which letters can match a held shape ("hold") or a movement ("move"). */
export const lettersFor = (segment: "hold" | "move") => (segment === "move" ? movingLetters : stillLetters);

export interface Evaluation {
  /**
   * leave-one-person-out: every signer is tested against recordings of the others only. This is the honest number
   * for a new student. leave-one-out: only one signer exists, so it says nothing about other people.
   */
  method: "leave-one-person-out" | "leave-one-out" | "none";
  signers: string[];
  /** Different glosses among the tested recordings. With only a few of them, a high accuracy means little. */
  glosses: number;
  /** Recordings that were tested. */
  tested: number;
  correct: number;
  /** Answered "nothing", which is the harmless mistake. */
  rejected: number;
  wrong: number;
  /** correct ÷ tested, or null if nothing could be tested. */
  accuracy: number | null;
  /** Left out, because nobody else recorded that gloss (or there is only one recording). */
  skipped: number;
  confusions: { truth: string; predicted: string; count: number }[];
}

export function evaluate(dataset: Dataset, kind: SignKind = "sign"): Evaluation {
  const samples = dataset.samples.filter((s) => s.kind === kind && isUsable(s.features, kind));
  const signers = [...new Set(samples.map((s) => s.signer))].sort();
  const byPerson = signers.length >= 2;
  const result: Evaluation = {
    method: "none", signers, glosses: 0, tested: 0, correct: 0, rejected: 0, wrong: 0, accuracy: null, skipped: 0, confusions: [],
  };
  const tested = new Set<string>();
  const pairs = new Map<string, Evaluation["confusions"][number]>();

  const test = (sample: Sample, index: Index, without?: Sample) => {
    const known = index.find((g) => g.gloss === sample.gloss)?.entries.some((e) => e.sample !== without);
    if (!known) {
      result.skipped++;
      return;
    }
    // Same rule as the camera: a held shape is only compared with still letters.
    const only = kind === "letter" ? lettersFor(movingLetters.has(sample.gloss) ? "move" : "hold") : undefined;
    const match = decide(rankIndex(sample.features, index, kind, only, without));
    result.tested++;
    tested.add(sample.gloss);
    if (!match) result.rejected++;
    else if (match.gloss === sample.gloss) result.correct++;
    else {
      result.wrong++;
      const key = `${sample.gloss}\n${match.gloss}`;
      const pair = pairs.get(key) ?? { truth: sample.gloss, predicted: match.gloss, count: 0 };
      pair.count++;
      pairs.set(key, pair);
    }
  };

  if (byPerson) {
    for (const signer of signers) {
      const index = buildIndex(samples.filter((s) => s.signer !== signer), kind);
      for (const sample of samples) if (sample.signer === signer) test(sample, index);
    }
  } else {
    const index = buildIndex(samples, kind);
    for (const sample of samples) test(sample, index, sample);
  }

  if (result.tested) {
    result.method = byPerson ? "leave-one-person-out" : "leave-one-out";
    result.accuracy = result.correct / result.tested;
  }
  result.glosses = tested.size;
  result.confusions = [...pairs.values()].sort((a, b) => b.count - a.count);
  return result;
}
