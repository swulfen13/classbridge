// Puts everything the sign recognition needs into public/mediapipe, so the app never loads code or models
// from a CDN. Safe to run again: files that are already there with the right checksum are kept.
// Usage: node scripts/fetch-models.mjs
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packageDir = join(root, "node_modules/@mediapipe/tasks-vision");
const outDir = join(root, "public/mediapipe");

// The wasm files must match the JavaScript of the installed package exactly, so its version is pinned too.
const TASKS_VISION_VERSION = "1.5.0";
const WASM = {
  "vision_wasm_internal.js": "67b4ad679449712b3711f2979a580f893980e05e6ccec74c89149094387ed8b4",
  "vision_wasm_internal.wasm": "19a52123f13011bc106556d5c40f5deda922e01220ebb9acca9b2c7292bd0122",
};

// "/1/" is a fixed model version ("latest" could change under us).
const MODEL_BASE = "https://storage.googleapis.com/mediapipe-models";
const MODELS = {
  "hand_landmarker.task": {
    url: `${MODEL_BASE}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
    sha256: "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
  },
  "pose_landmarker_lite.task": {
    url: `${MODEL_BASE}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
    sha256: "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
  },
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function isCurrent(file, expected) {
  try {
    return sha256(await readFile(file)) === expected;
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
}

function verify(name, bytes, expected) {
  const actual = sha256(bytes);
  if (actual !== expected) throw new Error(`${name}: checksum mismatch\n  expected ${expected}\n  got      ${actual}`);
}

async function main() {
  const { version } = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"));
  if (version !== TASKS_VISION_VERSION) {
    throw new Error(`@mediapipe/tasks-vision is ${version}, this script expects ${TASKS_VISION_VERSION}. Update the version and the checksums together.`);
  }
  await mkdir(join(outDir, "wasm"), { recursive: true });

  for (const [name, hash] of Object.entries(WASM)) {
    const target = join(outDir, "wasm", name);
    if (await isCurrent(target, hash)) {
      console.log(`ok       wasm/${name}`);
      continue;
    }
    const source = join(packageDir, "wasm", name);
    verify(name, await readFile(source), hash);
    await copyFile(source, target);
    console.log(`copied   wasm/${name}`);
  }

  for (const [name, { url, sha256: hash }] of Object.entries(MODELS)) {
    const target = join(outDir, name);
    if (await isCurrent(target, hash)) {
      console.log(`ok       ${name}`);
      continue;
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status} from ${url}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    verify(name, bytes, hash);
    // Write next to the target first, so an interrupted run never leaves half a model behind.
    await writeFile(`${target}.part`, bytes);
    await rename(`${target}.part`, target);
    console.log(`fetched  ${name}`);
  }
}

main().catch((err) => {
  console.error(`fetch-models failed: ${err.message}`);
  process.exitCode = 1;
});
