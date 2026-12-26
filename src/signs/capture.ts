import type { HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Frame, HandFrame, Point, PoseFrame } from "./features";
import { appUrl } from "../shared/url";

/**
 * Camera → landmarks. The picture is read from the video element, turned into points, and forgotten.
 * Everything runs in this tab: no image is stored or sent.
 */
export type CaptureError =
  /** The user or the browser said no. */
  | "denied"
  | "no_camera"
  /** Another app holds the camera, or it was unplugged. */
  | "busy"
  /** Browsers only give a camera to https pages and localhost. */
  | "insecure"
  /** scripts/fetch-models.mjs was not run, or the files did not load. */
  | "model_missing"
  | "failed";

export interface CaptureCallbacks {
  /** Camera and models are running. */
  onReady(): void;
  onFrame(frame: Frame): void;
  /** Called at most once. Everything is already stopped then. */
  onError(error: CaptureError): void;
}
export interface Capture {
  /** Processed pictures per second, averaged over the last second. */
  readonly fps: number;
  readonly delegate: Delegate | null;
  close(): void;
}

type Delegate = "GPU" | "CPU";
interface Models {
  hands: HandLandmarker;
  pose: PoseLandmarker;
  delegate: Delegate;
}

const BASE = appUrl("mediapipe");
/** Shoulders and nose hardly move, so they are looked up less often than the hands. */
const POSE_EVERY = 3;
const POSE_MAX_AGE_MS = 600;
const MIN_VISIBILITY = 0.5;
const NOSE = 0;
const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;

class CaptureFailure extends Error {
  constructor(readonly code: CaptureError, cause?: unknown) {
    super(code, { cause });
  }
}

/**
 * MediaPipe reports usage metrics to Google (see its NOTICE file) and has no switch for that. This app is used by
 * children and promises that signing works on the device alone, so exactly this one address is answered locally.
 */
const METRICS_HOST = "odml.pa.googleapis.com";
let metricsBlocked = false;
function blockMetrics(): void {
  if (metricsBlocked) return;
  metricsBlocked = true;
  const original = window.fetch;
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    return url.hostname === METRICS_HOST ? Promise.resolve(new Response(null, { status: 204 })) : original.call(window, input, init);
  };
}

/** The app answers unknown paths with index.html, so "200 OK" alone does not mean the model is there. */
async function fetchModel(name: string): Promise<Uint8Array> {
  const response = await fetch(`${BASE}/${name}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const isZip = bytes[2] === 0x50 && bytes[3] === 0x4b;
  if (!response.ok || !isZip) throw new CaptureFailure("model_missing", `${name}: HTTP ${response.status}`);
  return bytes;
}

async function checkWasm(): Promise<void> {
  const response = await fetch(`${BASE}/wasm/vision_wasm_internal.js`, { method: "HEAD" });
  if (!response.ok || !response.headers.get("content-type")?.includes("javascript")) throw new CaptureFailure("model_missing", "wasm");
}

async function createModels(delegate: Delegate): Promise<Models> {
  const [{ FilesetResolver, HandLandmarker, PoseLandmarker }, handBytes, poseBytes] = await Promise.all([
    import("@mediapipe/tasks-vision"),
    fetchModel("hand_landmarker.task"),
    fetchModel("pose_landmarker_lite.task"),
    checkWasm(),
  ]);
  blockMetrics();
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  const hands = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: handBytes, delegate },
    runningMode: "VIDEO",
    numHands: 2,
  });
  try {
    const pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: poseBytes, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
    });
    return { hands, pose, delegate };
  } catch (err) {
    hands.close();
    throw err;
  }
}

async function createWithFallback(): Promise<Models> {
  try {
    return await createModels("GPU");
  } catch (err) {
    if (err instanceof CaptureFailure) throw err;
    console.info("Sign recognition: no GPU, using the CPU.", err);
    return createModels("CPU");
  }
}

// Loading takes seconds, so the models stay ready while the page is open. Only the camera stops.
let models: Promise<Models> | null = null;
function loadModels(): Promise<Models> {
  models ??= createWithFallback().catch((err: unknown) => {
    models = null;
    throw err;
  });
  return models;
}

/** The GPU was accepted but fails while running: start over on the CPU. */
function replaceWithCpu(broken: Models): Promise<Models> {
  broken.hands.close();
  broken.pose.close();
  models = createModels("CPU").catch((err: unknown) => {
    models = null;
    throw err;
  });
  return models;
}

async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CaptureFailure("insecure");
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") throw new CaptureFailure("denied", err);
    if (name === "NotFoundError" || name === "OverconstrainedError") throw new CaptureFailure("no_camera", err);
    if (name === "NotReadableError" || name === "AbortError") throw new CaptureFailure("busy", err);
    throw err;
  }
}

/** Both directions in units of the image height, so circles stay circles. MediaPipe's z has the scale of x. */
const scaled = (points: readonly Point[], aspect: number): Point[] => points.map((p) => ({ x: p.x * aspect, y: p.y, z: p.z * aspect }));

export function startCapture(video: HTMLVideoElement, callbacks: CaptureCallbacks): Capture {
  let closed = false;
  let stream: MediaStream | null = null;
  let active: Models | null = null;
  let frameRequest = 0;
  let videoRequest = 0;
  let times: number[] = [];
  let count = 0;
  let pose: { at: number; value: PoseFrame } | null = null;

  const close = () => {
    closed = true;
    cancelAnimationFrame(frameRequest);
    if (videoRequest) video.cancelVideoFrameCallback(videoRequest);
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    video.srcObject = null;
  };
  const fail = (err: unknown) => {
    if (closed) return;
    close();
    const code = err instanceof CaptureFailure ? err.code : "failed";
    // A refused or missing camera is a normal situation. Anything else is worth a look.
    if (code === "failed" || code === "model_missing") console.error("Sign recognition stopped:", err);
    callbacks.onError(code);
  };

  function readPose(now: number, aspect: number): PoseFrame | null {
    if (count % POSE_EVERY === 0) {
      const points = active!.pose.detectForVideo(video, now).landmarks[0];
      const wanted = points && [points[NOSE]!, points[LEFT_SHOULDER]!, points[RIGHT_SHOULDER]!];
      if (wanted?.every((p) => (p.visibility ?? 1) >= MIN_VISIBILITY)) {
        const [nose, leftShoulder, rightShoulder] = scaled(wanted, aspect) as [Point, Point, Point];
        pose = { at: now, value: { nose, leftShoulder, rightShoulder } };
      }
    }
    return pose && now - pose.at <= POSE_MAX_AGE_MS ? pose.value : null;
  }

  function process(): void {
    // A frozen or not yet started video has no size; MediaPipe would throw.
    if (document.hidden || video.readyState < 2 || !video.videoWidth) return;
    const now = performance.now();
    const aspect = video.videoWidth / video.videoHeight;
    const result = active!.hands.detectForVideo(video, now);
    const hands = result.landmarks.map((points, i): HandFrame => ({
      side: result.handedness[i]?.[0]?.categoryName === "Left" ? "left" : "right",
      points: scaled(points, aspect),
    }));
    const frame: Frame = { t: now, hands, pose: readPose(now, aspect) };
    count++;
    times = [...times.filter((t) => now - t < 1000), now];
    callbacks.onFrame(frame);
  }

  function schedule(): void {
    if (closed) return;
    // Once per camera picture where the browser can tell us, otherwise once per screen refresh.
    if ("requestVideoFrameCallback" in video) videoRequest = video.requestVideoFrameCallback(() => void tick());
    else frameRequest = requestAnimationFrame(() => void tick());
  }

  async function tick(): Promise<void> {
    if (closed) return;
    try {
      process();
    } catch (err) {
      if (active!.delegate === "CPU") return fail(err);
      console.info("Sign recognition: GPU failed, switching to the CPU.", err);
      try {
        active = await replaceWithCpu(active!);
      } catch (cpuError) {
        return fail(cpuError);
      }
    }
    schedule();
  }

  async function start(): Promise<void> {
    const loading = loadModels();
    // If the camera is refused we leave before awaiting this; its error must not surface as unhandled.
    loading.catch(() => undefined);
    const opened = await openCamera();
    if (closed) {
      for (const track of opened.getTracks()) track.stop();
      return;
    }
    stream = opened;
    stream.getVideoTracks()[0]?.addEventListener("ended", () => fail(new CaptureFailure("busy")));
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play().catch((err: unknown) => {
      // Closing during start interrupts play(); that is not an error.
      if (!closed) throw err;
    });
    active = await loading;
    if (closed) return;
    callbacks.onReady();
    schedule();
  }

  start().catch(fail);

  return {
    get fps() {
      const now = performance.now();
      return times.filter((t) => now - t < 1000).length;
    },
    get delegate() {
      return active?.delegate ?? null;
    },
    close,
  };
}
