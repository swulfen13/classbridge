import type { Bus } from "../shared/types";
import { busCore } from "./core";
import type { Topics } from "./supabase";

/** Fallback without a server: connects the tabs of one browser. */
export function openBroadcastBus<Out, In>({ sendTopic, listenTopic, parse }: Topics<In>): Bus<Out, In> {
  const core = busCore<In>("open");
  const out = new BroadcastChannel(sendTopic);
  const incoming = new BroadcastChannel(listenTopic);
  incoming.onmessage = (event) => {
    const message = parse(event.data);
    if (message) core.emit(message);
  };
  return {
    async send(message) {
      if (core.status() !== "closed") out.postMessage(message);
    },
    onMessage: core.onMessage,
    onStatus: core.onStatus,
    close() {
      core.setStatus("closed");
      incoming.close();
      out.close();
    },
  };
}
