import { DURATION, TIMELINE, type Event } from "./lesson";

const TICK_MS = 50;
/** A blocked page must not skip half the lesson when it comes back. */
const MAX_TICK_MS = 250;

export interface Player {
  readonly position: number;
  readonly playing: boolean;
  play(): void;
  pause(): void;
  /** Only moves the clock. What the screens show at that moment is the business of the page. */
  seek(position: number): void;
  close(): void;
}

/** Walks through the timeline and hands out each event once, in order. */
export function createPlayer(opts: { onEvent(event: Event): void; onChange(): void; now?: () => number }): Player {
  const { now = () => performance.now() } = opts;
  let position = 0;
  let next = 0;
  let last = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  function tick() {
    const time = now();
    position = Math.min(DURATION, position + Math.min(MAX_TICK_MS, time - last));
    last = time;
    while (next < TIMELINE.length && TIMELINE[next]!.at <= position) opts.onEvent(TIMELINE[next++]!);
    if (position >= DURATION) stop();
    opts.onChange();
  }
  function stop() {
    clearInterval(timer);
    timer = undefined;
  }

  return {
    get position() {
      return position;
    },
    get playing() {
      return timer !== undefined;
    },
    play() {
      if (timer !== undefined || position >= DURATION) return;
      last = now();
      timer = setInterval(tick, TICK_MS);
      opts.onChange();
    },
    pause() {
      if (timer === undefined) return;
      stop();
      opts.onChange();
    },
    seek(to) {
      position = Math.max(0, Math.min(DURATION, to));
      next = TIMELINE.findIndex((event) => event.at >= position);
      if (next < 0) next = TIMELINE.length;
      opts.onChange();
    },
    close: stop,
  };
}
