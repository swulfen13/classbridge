import { z } from "zod";
import { DATA_SIZE, FRAMES, HAND_SIZE, type Features } from "./features";
import { letterByGloss, signByGloss, type SignKind } from "./vocab";
import { appUrl } from "../shared/url";

/**
 * Recordings as numbers only: hand landmarks relative to the body, never an image.
 * `signer` is a freely chosen letter, never a name.
 */
export interface Sample {
  id: string;
  kind: SignKind;
  gloss: string;
  signer: string;
  features: Features;
}
/** Never changed in place: every edit makes a new object, which is what the index in classify.ts relies on. */
export interface Dataset {
  version: 1;
  samples: readonly Sample[];
}

export const EMPTY: Dataset = { version: 1, samples: [] };
export const DATASET_URL = appUrl("signs/dataset.json");
const MAX_SAMPLES = 20_000;

export const isKnownGloss = (kind: SignKind, gloss: string) => (kind === "sign" ? signByGloss : letterByGloss).has(gloss);

function encode(data: Int8Array): string {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(binary);
}

function decode(text: string): Int8Array | null {
  try {
    const binary = atob(text);
    if (binary.length !== DATA_SIZE) return null;
    const data = Int8Array.from(binary, (c) => c.charCodeAt(0));
    let hands = 0;
    for (let at = 0; at < DATA_SIZE; at += HAND_SIZE) {
      if (data[at] !== 0 && data[at] !== 1) return null;
      hands += data[at]!;
    }
    return hands > 0 ? data : null;
  } catch {
    return null;
  }
}

const small = z.number().min(-20).max(20);

// strictObject: a file with extra fields (a name, a picture) is refused instead of silently carried along.
const sampleSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/i),
    kind: z.enum(["sign", "letter"]),
    gloss: z.string().max(40),
    signer: z.string().regex(/^[A-Z]$/, "signer must be one letter A-Z"),
    ms: z.number().int().min(0).max(20_000),
    nose: z.tuple([small, small]).nullable(),
    sizes: z.tuple([z.number().min(0).max(20), z.number().min(0).max(20)]),
    data: z.string().max(DATA_SIZE * 2),
  })
  .transform((raw, ctx): Sample => {
    if (!isKnownGloss(raw.kind, raw.gloss)) {
      ctx.addIssue({ code: "custom", path: ["gloss"], message: `unknown ${raw.kind} "${raw.gloss}"` });
      return z.NEVER;
    }
    const data = decode(raw.data);
    if (!data) {
      ctx.addIssue({ code: "custom", path: ["data"], message: `data is not ${FRAMES} frames of landmarks` });
      return z.NEVER;
    }
    const { id, kind, gloss, signer, ms, nose, sizes } = raw;
    return { id, kind, gloss, signer, features: { ms, nose, sizes, data } };
  });

const datasetSchema = z.strictObject({ version: z.literal(1), samples: z.array(sampleSchema).max(MAX_SAMPLES) });

export type ParseResult = { ok: true; dataset: Dataset } | { ok: false; error: string };

/** For files from outside. The error names the first thing that is wrong. */
export function parseDataset(text: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "not JSON" };
  }
  const result = datasetSchema.safeParse(json);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    return { ok: false, error: `${issue.path.join(".") || "file"}: ${issue.message}` };
  }
  return { ok: true, dataset: mergeDatasets(EMPTY, result.data) };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export function exportDataset(dataset: Dataset): string {
  const samples = dataset.samples.map(({ id, kind, gloss, signer, features: f }) =>
    JSON.stringify({
      id,
      kind,
      gloss,
      signer,
      ms: Math.round(f.ms),
      nose: f.nose && f.nose.map(round),
      sizes: f.sizes.map(round),
      data: encode(f.data),
    }),
  );
  // One recording per line keeps diffs readable.
  return `{ "version": 1, "samples": [${samples.length ? `\n${samples.join(",\n")}\n` : ""}] }\n`;
}

/** Recordings with an id that is already there are skipped, so importing the same file twice changes nothing. */
export function mergeDatasets(a: Dataset, b: Dataset): Dataset {
  const byId = new Map<string, Sample>();
  for (const sample of [...a.samples, ...b.samples]) if (!byId.has(sample.id)) byId.set(sample.id, sample);
  return { version: 1, samples: [...byId.values()] };
}

/** The published recordings. Throws if the file is missing or broken; an empty file is a normal result. */
export async function loadDataset(url = DATASET_URL): Promise<Dataset> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const result = parseDataset(await response.text());
  if (!result.ok) throw new Error(`${url}: ${result.error}`);
  return result.dataset;
}
