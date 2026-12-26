import type { BusStatus } from "../shared/types";

/** Listener bookkeeping shared by all transports. */
export function busCore<In>(initial: BusStatus) {
  const messages = new Set<(message: In) => void>();
  const statuses = new Set<(status: BusStatus) => void>();
  let status = initial;
  return {
    status: (): BusStatus => status,
    emit(message: In) {
      if (status !== "closed") for (const cb of [...messages]) cb(message);
    },
    /** "closed" is final. */
    setStatus(next: BusStatus) {
      if (status === next || status === "closed") return;
      status = next;
      for (const cb of [...statuses]) cb(next);
    },
    onMessage(cb: (message: In) => void) {
      messages.add(cb);
      return () => void messages.delete(cb);
    },
    onStatus(cb: (status: BusStatus) => void) {
      statuses.add(cb);
      cb(status);
      return () => void statuses.delete(cb);
    },
  };
}

/** Works on plain http too (phones in the LAN during development), unlike crypto.randomUUID. */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
