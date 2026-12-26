import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGS } from "../src/shared/langs";
import { classify, evaluate, lettersFor, rank, warmUp } from "../src/signs/classify";
import { EMPTY, exportDataset, mergeDatasets, parseDataset, type Dataset, type Sample } from "../src/signs/dataset";
import { extractFeatures, type Features, type Frame, type HandFrame, type Point } from "../src/signs/features";
import { appendLetter } from "../src/signs/recognize";
import { createSegmenter, MAX_SIGN_MS, type Segment } from "../src/signs/segment";
import { fill, phrase, STRINGS } from "../src/signs/strings";
import { GROUPS, LETTERS, SIGNS } from "../src/signs/vocab";

/*
 * Everything in this file is SYNTHETIC: made-up movements of a made-up hand, only to test the maths.
 * They are not DGS signs and say nothing about how well real signs are recognised.
 */
function randomFrom(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
}

/** 21 points in palm lengths around the wrist, fingers up. curl 0 = stretched, 1 = fist. */
function syntheticHand(curl: readonly number[], turn: number): Point[] {
  const points: Point[] = [{ x: 0, y: 0, z: 0 }];
  const base = [[-0.35, -0.25], [-0.3, -0.95], [-0.05, -1], [0.15, -0.95], [0.33, -0.85]];
  for (let finger = 0; finger < 5; finger++) {
    const [x, y] = base[finger]!;
    for (let joint = 0; joint < 4; joint++) {
      const reach = joint * 0.28 * (1 - 0.75 * curl[finger]!);
      const dir = finger === 0 ? -0.8 : (finger - 2) * 0.12;
      points.push({ x: x! + dir * reach, y: y! - reach, z: -curl[finger]! * joint * 0.15 });
    }
  }
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return points.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c, z: p.z }));
}

interface SyntheticSign {
  curl: readonly number[];
  turn: number;
  /** Place of the hand in shoulder widths from the middle of the shoulders, for u = 0..1. */
  path: (u: number) => [number, number];
  second?: { curl: readonly number[]; path: (u: number) => [number, number] };
}
interface Filming {
  scale?: number;
  dx?: number;
  dy?: number;
  ms?: number;
  fps?: number;
  noise?: number;
  seed?: number;
  leftHanded?: boolean;
  start?: number;
  pose?: boolean;
}

const PALM = 0.26;
function film(sign: SyntheticSign, o: Filming = {}): Frame[] {
  const { scale = 0.4, dx = 0.66, dy = 0.6, ms = 1000, fps = 30, noise = 0, seed = 1, leftHanded = false, start = 0, pose = true } = o;
  const random = randomFrom(seed);
  const m = leftHanded ? -1 : 1;
  const at = (x: number, y: number, z = 0): Point => ({
    x: dx + m * x * scale + random() * noise,
    y: dy + y * scale + random() * noise,
    z: z * scale + random() * noise,
  });
  const hand = (curl: readonly number[], turn: number, [x, y]: [number, number], dominant: boolean): HandFrame => ({
    side: dominant !== leftHanded ? "right" : "left",
    points: syntheticHand(curl, turn).map((p) => at(x + p.x * PALM, y + p.y * PALM, p.z * PALM)),
  });
  const count = Math.round((ms / 1000) * fps);
  return Array.from({ length: count + 1 }, (_, i) => {
    const u = i / count;
    const hands = [hand(sign.curl, sign.turn, sign.path(u), true)];
    if (sign.second) hands.push(hand(sign.second.curl, 0, sign.second.path(u), false));
    // The signer's right shoulder is on the left side of an unmirrored image.
    const [right, left] = leftHanded ? [at(0.5, 0), at(-0.5, 0)] : [at(-0.5, 0), at(0.5, 0)];
    return { t: start + u * ms, hands, pose: pose ? { nose: at(0, -0.6), leftShoulder: left, rightShoulder: right } : null };
  });
}

const FLAT = [0, 0, 0, 0, 0];
const FIST = [1, 1, 1, 1, 1];
const POINT = [1, 0, 1, 1, 1];
const wave: SyntheticSign = { curl: FLAT, turn: 0, path: (u) => [-0.3 + 0.35 * Math.sin(u * 9), -0.3] };
const atFace: SyntheticSign = { curl: POINT, turn: 0.3, path: (u) => [-0.2, -0.5 + 0.1 * u] };
const atChest: SyntheticSign = { curl: POINT, turn: 0.3, path: (u) => [-0.2, 0.4 + 0.1 * u] };
const twoHands: SyntheticSign = { curl: FIST, turn: 0, path: (u) => [-0.4 + 0.3 * u, 0.3], second: { curl: FLAT, path: (u) => [0.4 - 0.3 * u, 0.3] } };

const features = (sign: SyntheticSign, o?: Filming): Features => extractFeatures(film(sign, o))!;
const biggestDifference = (a: Features, b: Features) => a.data.reduce((max, v, i) => Math.max(max, Math.abs(v - b.data[i]!)), 0);
const sample = (gloss: string, signer: string, f: Features, id: string, kind: Sample["kind"] = "sign"): Sample => ({ id, kind, gloss, signer, features: f });

const NAMES = ["FRAGE", "JA", "NEIN", "DANKE"];
const KNOWN = [wave, atFace, atChest, twoHands];
function syntheticSet(signers: string[], takes: number): Dataset {
  const samples = NAMES.flatMap((gloss, g) =>
    signers.flatMap((signer, p) =>
      Array.from({ length: takes }, (_, i) => {
        const seed = g * 1000 + p * 100 + i + 1;
        const f = features(KNOWN[g]!, { seed, noise: 0.004, scale: 0.35 + p * 0.06, ms: 900 + i * 40, leftHanded: p === 1 });
        return sample(gloss, signer, f, `${gloss}-${signer}-${i}`);
      }),
    ),
  );
  return { version: 1, samples };
}

describe("vocab", () => {
  it("has 30 signs and the German finger alphabet, each once", () => {
    expect(SIGNS).toHaveLength(30);
    expect(LETTERS).toHaveLength(31);
    expect(new Set(SIGNS.map((s) => s.gloss)).size).toBe(30);
    expect(new Set(SIGNS.map((s) => s.de)).size).toBe(30);
    expect(LETTERS.filter((l) => l.moves).map((l) => l.gloss)).toEqual(["J", "Z", "Ä", "Ö", "Ü", "ß"]);
    for (const s of SIGNS) expect(GROUPS).toContain(s.group);
    for (const s of [...SIGNS, ...LETTERS]) expect(s.lookup).toMatch(/^https:\/\//);
  });
});

describe("camera texts", () => {
  it("has every phrase in every language", () => {
    for (const lang of LANGS) {
      const texts = SIGNS.map((s) => phrase(s.gloss, lang));
      expect(new Set(texts).size).toBe(30);
      if (lang !== "de-simple") SIGNS.forEach((s, i) => expect(texts[i], `${lang} ${s.gloss}`).not.toBe(s.de));
      expect(fill(STRINGS[lang].vocabulary, { n: 3, all: 30 })).toMatch(/3.*30|30.*3/);
    }
  });
  it("replaces a plain letter by its moving version", () => {
    expect(appendLetter(["B", "A"], "Ä")).toEqual(["B", "Ä"]);
    expect(appendLetter(["B", "E"], "Ä")).toEqual(["B", "E", "Ä"]);
    expect(appendLetter([], "SCH")).toEqual(["SCH"]);
  });
});

describe("features (synthetic)", () => {
  it("does not depend on where the signer stands", () => {
    expect(biggestDifference(features(wave), features(wave, { dx: 0.9, dy: 0.4 }))).toBeLessThanOrEqual(1);
  });
  it("does not depend on the distance to the camera", () => {
    expect(biggestDifference(features(twoHands), features(twoHands, { scale: 0.2 }))).toBeLessThanOrEqual(1);
  });
  it("does not depend on speed or frame rate", () => {
    expect(biggestDifference(features(atFace), features(atFace, { ms: 1900, fps: 24 }))).toBeLessThanOrEqual(2);
  });
  it("mirrors left-handed signers onto right-handed ones", () => {
    for (const sign of [wave, atFace]) {
      const left = features(sign, { leftHanded: true });
      expect(biggestDifference(features(sign), left)).toBeLessThanOrEqual(1);
      expect(left.nose![0]).toBeCloseTo(0, 5);
    }
  });
  it("keeps the place of the hand, which tells signs apart", () => {
    expect(biggestDifference(features(atFace), features(atChest))).toBeGreaterThan(30);
  });
  it("survives a short tracking gap and flipped left/right labels", () => {
    const broken = film(wave).map((f, i): Frame => {
      if (i === 10 || i === 11) return { ...f, hands: [] };
      return i % 7 === 3 ? { ...f, hands: f.hands.map((h) => ({ ...h, side: "left" as const })) } : f;
    });
    expect(biggestDifference(features(wave), extractFeatures(broken)!)).toBeLessThanOrEqual(5);
  });
  it("sorts two hands that carry the same label", () => {
    const same = film(twoHands).map((f): Frame => ({ ...f, hands: f.hands.map((h) => ({ ...h, side: "right" as const })) }));
    expect(biggestDifference(features(twoHands), extractFeatures(same)!)).toBeLessThanOrEqual(1);
  });
  it("ignores a body that cannot be one", () => {
    const wrong = film(wave).map((f): Frame => {
      const at = f.hands[0]!.points[0]!;
      return { ...f, pose: { nose: at, leftShoulder: { ...at, x: at.x + 0.05 }, rightShoulder: at } };
    });
    expect(extractFeatures(wrong)!.nose).toBeNull();
  });
  it("copes without hands and without a body", () => {
    expect(extractFeatures([])).toBeNull();
    expect(extractFeatures(film(wave).map((f) => ({ ...f, hands: [] })))).toBeNull();
    const f = features(wave, { pose: false });
    expect(f.nose).toBeNull();
    expect(f.data.some((v) => v !== 0)).toBe(true);
  });
});

describe("segment (synthetic)", () => {
  const run = (frames: Frame[], mode: "sign" | "letter" = "sign"): Segment[] => {
    const segmenter = createSegmenter(mode);
    return frames.flatMap((f) => segmenter.push(f));
  };
  const nothing = (start: number, ms: number): Frame[] =>
    film(wave, { start, ms }).map((f) => ({ ...f, hands: [] }));
  const still = (start: number, ms: number, curl = FLAT, noise = 0.001) =>
    film({ curl, turn: 0, path: () => [-0.3, 0.2] }, { start, ms, noise, seed: start + 1 });

  it("finds one sign between empty pictures", () => {
    const found = run([...nothing(0, 500), ...film(wave, { start: 533, ms: 1000 }), ...nothing(1566, 600)]);
    expect(found).toHaveLength(1);
    const { frames } = found[0]!;
    expect(frames[0]!.t).toBeGreaterThanOrEqual(533);
    expect(frames[frames.length - 1]!.t).toBeLessThanOrEqual(1540);
    expect(frames.length).toBeGreaterThan(25);
  });
  it("finds two signs separated by resting hands", () => {
    const found = run([
      ...nothing(0, 300), ...film(wave, { start: 333, ms: 1000 }), ...still(1366, 900),
      ...film(wave, { start: 2300, ms: 1000 }), ...nothing(3333, 500),
    ]);
    expect(found).toHaveLength(2);
  });
  it("ignores resting hands, a hand that flashes up, and lowering the hands afterwards", () => {
    expect(run([...still(0, 3000)]).length).toBeLessThanOrEqual(1);
    expect(run([...nothing(0, 300), ...film(wave, { start: 333, ms: 150 }), ...nothing(500, 600)])).toHaveLength(0);
    const lower: SyntheticSign = { curl: FLAT, turn: 0, path: (u) => [-0.3, 0.2 + 1.2 * u] };
    const found = run([
      ...nothing(0, 300), ...film(wave, { start: 333, ms: 1000 }), ...still(1366, 900),
      ...film(lower, { start: 2300, ms: 400 }), ...nothing(2733, 500),
    ]);
    expect(found).toHaveLength(1);
  });
  it("gives up on endless movement", () => {
    const long: SyntheticSign = { ...wave, path: (u) => [0.4 * Math.sin(u * 60), 0] };
    expect(run([...nothing(0, 300), ...film(long, { start: 333, ms: MAX_SIGN_MS + 2000 }), ...nothing(6400, 500)])).toHaveLength(0);
  });
  it("reports a held letter once, and the next one after a movement", () => {
    const shift: SyntheticSign = { curl: FLAT, turn: 0, path: (u) => [-0.3 + 0.2 * Math.sin(u * Math.PI), 0.2] };
    const found = run([...still(0, 2000), ...film(shift, { start: 2033, ms: 400 }), ...still(2466, 1500)], "letter");
    expect(found.filter((s) => s.kind === "hold")).toHaveLength(2);
    expect(found.filter((s) => s.kind === "move")).toHaveLength(1);
  });
});

describe("classify (synthetic)", () => {
  const set = syntheticSet(["A", "B", "C"], 6);

  it("recognises known movements of a new person", () => {
    KNOWN.forEach((sign, i) => {
      const match = classify(features(sign, { seed: 77, noise: 0.004, scale: 0.3, ms: 1300 }), set, "sign");
      expect(match?.gloss).toBe(NAMES[i]);
      expect(match!.confidence).toBeGreaterThan(0.5);
      expect(match!.confidence).toBeLessThanOrEqual(1);
    });
  });
  it("rejects movements it does not know", () => {
    const unknown: SyntheticSign[] = [
      { curl: FIST, turn: 1.5, path: (u) => [0.4 - 0.8 * u, -0.9] },
      { curl: [0, 1, 1, 1, 0], turn: -1, path: (u) => [0.3 * Math.cos(u * 6), 0.8 + 0.3 * Math.sin(u * 6)] },
    ];
    for (const sign of unknown) {
      const f = features(sign, { noise: 0.004 });
      expect(classify(f, set, "sign")).toBeNull();
      expect(rank(f, set, "sign")).toHaveLength(4);
    }
  });
  it("rejects a tie between two glosses", () => {
    const twins: Dataset = { version: 1, samples: ["JA", "NEIN"].flatMap((g) => [1, 2, 3].map((i) => sample(g, "A", features(wave, { seed: i, noise: 0.004 }), `${g}${i}`))) };
    expect(classify(features(wave, { seed: 9, noise: 0.004 }), twins, "sign")).toBeNull();
  });
  it("answers nothing with an empty dataset, or for a sign without a visible body", () => {
    expect(classify(features(wave), EMPTY, "sign")).toBeNull();
    expect(classify(features(wave, { pose: false }), set, "sign")).toBeNull();
  });
  it("reads letters anywhere in the picture and without a body", () => {
    const letter = (curl: number[], x: number): SyntheticSign => ({ curl, turn: 0, path: () => [x, 0] });
    const letters: Dataset = {
      version: 1,
      samples: ([["B", FLAT], ["S", FIST], ["D", POINT]] as const).flatMap(([g, curl]) =>
        [1, 2, 3].map((i) => sample(g, "A", features(letter([...curl], 0), { seed: i, noise: 0.003, ms: 500 }), `${g}${i}`, "letter")),
      ),
    };
    const shown = features(letter([...POINT], 0.5), { seed: 9, noise: 0.003, ms: 500, pose: false });
    expect(classify(shown, letters, "letter", lettersFor("hold"))?.gloss).toBe("D");
    expect(classify(shown, letters, "letter", lettersFor("move"))).toBeNull();
  });

  it("stays fast with 40 glosses × 50 recordings", () => {
    const glosses = Array.from({ length: 40 }, (_, i) => `X${i}`);
    const random = randomFrom(5);
    const big: Dataset = {
      version: 1,
      samples: glosses.flatMap((gloss, g) => {
        const [a, b, c] = [random(), random(), random()];
        const sign: SyntheticSign = { curl: FLAT.map(() => Math.abs(random())), turn: a, path: (u) => [b * 0.5 + 0.3 * Math.sin(u * 6 * c), c * 0.6], second: g % 2 ? { curl: FIST, path: () => [0.4, a] } : undefined };
        return Array.from({ length: 50 }, (_, i) => sample(gloss, "A", features(sign, { seed: g * 50 + i + 1, noise: 0.004 }), `${gloss}-${i}`));
      }),
    };
    const warmStart = performance.now();
    warmUp(big, "sign");
    const warm = performance.now() - warmStart;
    const tests = big.samples.filter((_, i) => i % 40 === 0);
    for (const t of tests.slice(0, 10)) classify(t.features, big, "sign");
    const start = performance.now();
    for (const t of tests) classify(t.features, big, "sign");
    const each = (performance.now() - start) / tests.length;
    console.log(`classify: ${each.toFixed(1)} ms per sign, index: ${warm.toFixed(0)} ms (2000 synthetic recordings, this PC)`);
    // A phone is roughly 3-4 times slower than this PC, so 30 ms there means under 8 ms here.
    // Generous limit, so a busy build machine does not fail.
    expect(each).toBeLessThan(20);
  }, 60_000);
});

describe("evaluate (synthetic)", () => {
  it("tests every person against the others", () => {
    const set = syntheticSet(["A", "B"], 5);
    const result = evaluate(set);
    expect(result.method).toBe("leave-one-person-out");
    expect(result.signers).toEqual(["A", "B"]);
    expect(result.tested).toBe(40);
    expect(result.correct + result.wrong + result.rejected).toBe(result.tested);
    expect(result.accuracy).toBe(1);
  });
  it("never uses a person's own recordings for them", () => {
    // A and B use the same two names for opposite movements, so testing on the other person must fail completely.
    const takes = (signer: string, gloss: string, sign: SyntheticSign) =>
      [1, 2, 3, 4].map((i) => sample(gloss, signer, features(sign, { seed: i, noise: 0.004 }), `${signer}${gloss}${i}`));
    const set: Dataset = { version: 1, samples: [...takes("A", "JA", wave), ...takes("A", "NEIN", atChest), ...takes("B", "JA", atChest), ...takes("B", "NEIN", wave)] };
    const result = evaluate(set);
    expect(result.correct).toBe(0);
    expect(result.confusions).toEqual(expect.arrayContaining([{ truth: "JA", predicted: "NEIN", count: 8 }]));
  });
  it("says so when there is only one person, and skips what cannot be tested", () => {
    const one = syntheticSet(["A"], 4);
    expect(evaluate(one)).toMatchObject({ method: "leave-one-out", glosses: 4, tested: 16, accuracy: 1, skipped: 0 });
    const lonely = mergeDatasets(syntheticSet(["A", "B"], 3), { version: 1, samples: [sample("HILFE", "A", features(wave), "lonely")] });
    expect(evaluate(lonely)).toMatchObject({ method: "leave-one-person-out", tested: 24, skipped: 1 });
    expect(evaluate(EMPTY)).toMatchObject({ method: "none", accuracy: null, tested: 0 });
  });
});

describe("dataset", () => {
  const set = syntheticSet(["A", "B"], 1);
  const text = exportDataset(set);
  const edit = (change: (s: Record<string, unknown>) => void) => {
    const json = JSON.parse(text);
    change(json.samples[0]);
    return parseDataset(JSON.stringify(json));
  };

  it("survives export and import unchanged", () => {
    const back = parseDataset(text);
    expect(back.ok && back.dataset.samples.map((s) => [s.id, s.gloss, s.signer])).toEqual(set.samples.map((s) => [s.id, s.gloss, s.signer]));
    expect(back.ok && back.dataset.samples[0]!.features.data).toEqual(set.samples[0]!.features.data);
  });
  it("refuses broken files with a reason", () => {
    expect(parseDataset("nope")).toEqual({ ok: false, error: "not JSON" });
    expect(parseDataset('{"version":2,"samples":[]}')).toMatchObject({ ok: false });
    expect(edit((s) => (s["signer"] = "Paula"))).toMatchObject({ ok: false, error: expect.stringContaining("signer") });
    expect(edit((s) => (s["gloss"] = "GIBTSNICHT"))).toMatchObject({ ok: false, error: expect.stringContaining("GIBTSNICHT") });
    expect(edit((s) => (s["image"] = "data:image/png;base64,"))).toMatchObject({ ok: false });
    expect(edit((s) => (s["data"] = "AAAA"))).toMatchObject({ ok: false });
    expect(edit((s) => (s["data"] = "%%"))).toMatchObject({ ok: false });
  });
  it("merges without duplicates", () => {
    expect(mergeDatasets(set, set).samples).toHaveLength(8);
    expect(mergeDatasets(set, syntheticSet(["C"], 1)).samples).toHaveLength(12);
  });
  it("ships a valid file", () => {
    const shipped = parseDataset(readFileSync(new URL("../public/signs/dataset.json", import.meta.url), "utf8"));
    expect(shipped).toMatchObject({ ok: true });
  });
});
