import { FRAMES, HAND_SIZE, POINTS, SCALE, type Features, type Frame, type Point } from "./features";

/** Which hand landmarks are connected by a bone. */
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
] as const;

const SIGN = "#4de3ff";
const BODY = "#b4c0ca";
const INK = "#101418";

type Place = (p: { x: number; y: number }) => [number, number];

function line(ctx: CanvasRenderingContext2D, width: number, color: string, draw: () => void): void {
  // A dark edge keeps the lines visible on any background.
  for (const [w, c] of [[width + 3, INK], [width, color]] as const) {
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.beginPath();
    draw();
    ctx.stroke();
  }
}

function drawHand(ctx: CanvasRenderingContext2D, points: readonly { x: number; y: number }[], place: Place, width: number): void {
  line(ctx, width, SIGN, () => {
    for (const [a, b] of BONES) {
      ctx.moveTo(...place(points[a]!));
      ctx.lineTo(...place(points[b]!));
    }
  });
}

/** Live overlay. The canvas is mirrored together with the video by CSS, so nothing is flipped here. */
export function drawFrame(canvas: HTMLCanvasElement, frame: Frame | null, aspect: number): void {
  const height = 480;
  const width = Math.round(height * aspect);
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, width, height);
  if (!frame) return;
  ctx.lineCap = ctx.lineJoin = "round";
  const place: Place = (p) => [p.x * height, p.y * height];
  if (frame.pose) {
    const { leftShoulder, rightShoulder } = frame.pose;
    line(ctx, 3, BODY, () => {
      ctx.moveTo(...place(leftShoulder));
      ctx.lineTo(...place(rightShoulder));
    });
  }
  for (const hand of frame.hands) drawHand(ctx, hand.points, place, 4);
}

/** One moment of a recording, seen as in a mirror, like the live preview. */
function drawMoment(canvas: HTMLCanvasElement, f: Features, moment: number): void {
  const ctx = canvas.getContext("2d")!;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = ctx.lineJoin = "round";
  // Enough room for a hand above the head and one next to the hip.
  const unit = width / 3.2;
  const place: Place = (p) => [width / 2 - p.x * unit, height * 0.62 + p.y * unit];
  if (f.nose) {
    const [x, y] = f.nose;
    line(ctx, 2, BODY, () => {
      ctx.moveTo(...place({ x: -0.5, y: 0 }));
      ctx.lineTo(...place({ x: 0.5, y: 0 }));
      const [cx, cy] = place({ x, y });
      ctx.moveTo(cx + unit * 0.26, cy);
      ctx.ellipse(cx, cy, unit * 0.26, unit * 0.34, 0, 0, Math.PI * 2);
    });
  }
  for (let slot = 0; slot < 2; slot++) {
    const base = (moment * 2 + slot) * HAND_SIZE;
    if (!f.data[base]) continue;
    const size = f.sizes[slot]!;
    const points: Point[] = [{ x: 0, y: 0, z: 0 }];
    for (let p = 0; p < POINTS; p++) {
      const at = base + 3 + p * 3;
      points.push({ x: (f.data[at]! / SCALE) * size, y: (f.data[at + 1]! / SCALE) * size, z: 0 });
    }
    const palm = [0, 5, 9, 13, 17].reduce((sum, i) => ({ x: sum.x + points[i]!.x / 5, y: sum.y + points[i]!.y / 5 }), { x: 0, y: 0 });
    const dx = f.data[base + 1]! / SCALE - palm.x;
    const dy = f.data[base + 2]! / SCALE - palm.y;
    drawHand(ctx, points.map((p) => ({ x: p.x + dx, y: p.y + dy })), place, 2);
  }
}

/** Plays a recording in a loop. With reduced motion it shows the middle of the sign instead. Returns stop(). */
export function playFeatures(canvas: HTMLCanvasElement, f: Features): () => void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    drawMoment(canvas, f, FRAMES >> 1);
    return () => undefined;
  }
  const step = Math.max(30, f.ms / FRAMES);
  const pause = 8;
  let i = 0;
  const show = () => {
    drawMoment(canvas, f, Math.min(i, FRAMES - 1));
    i = (i + 1) % (FRAMES + pause);
  };
  show();
  const timer = setInterval(show, step);
  return () => clearInterval(timer);
}
