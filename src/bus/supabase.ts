import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { Bus } from "../shared/types";
import { busCore } from "./core";

export interface Topics<In> {
  sendTopic: string;
  listenTopic: string;
  parse: (raw: unknown) => In | null;
}

const EVENT = "m";
const SEND_TIMEOUT_MS = 5000;
/** A silently dead connection is noticed after two of these. */
const HEARTBEAT_MS = 10_000;
/** How long a connection may take to answer a ping after the phone woke up. */
const PROBE_MS = 2000;
const RETRY_MS = 2000;
const PUBLIC = { config: { private: false } };

let shared: Promise<SupabaseClient> | undefined;

/** One client per page, loaded on first use, so the landing page does not pay for it. */
function getClient(url: string, key: string): Promise<SupabaseClient> {
  shared ??= import("@supabase/supabase-js")
    .then(({ createClient }) =>
      createClient(url, key, {
        // Nobody logs in here and nothing may be stored on the device.
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: {
          heartbeatIntervalMs: HEARTBEAT_MS,
          reconnectAfterMs: (tries: number) => [500, 1000, 2000][tries - 1] ?? 3000,
        },
        global: {
          // keepalive lets the last small message ("bye") survive closing the tab. Browsers cap its size.
          fetch: (input, init) =>
            fetch(input, { ...init, keepalive: typeof init?.body === "string" && init.body.length < 2000 }),
        },
      }),
    )
    .catch((err) => {
      shared = undefined;
      throw err;
    });
  return shared;
}

/**
 * Listens on one public broadcast channel over WebSocket and sends to the other over HTTP, so a
 * student device is never subscribed to what other students send.
 */
export function openSupabaseBus<Out, In>(
  url: string,
  key: string,
  { sendTopic, listenTopic, parse }: Topics<In>,
): Bus<Out, In> {
  const core = busCore<In>("connecting");
  let client: SupabaseClient | undefined;
  let listening: RealtimeChannel | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let probeTimer: ReturnType<typeof setTimeout> | undefined;

  function retry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, RETRY_MS);
  }

  async function connect() {
    try {
      client = await getClient(url, key);
    } catch {
      core.setStatus("lost");
      if (core.status() !== "closed") retry();
      return;
    }
    if (core.status() === "closed") return;
    const channel = client.channel(listenTopic, PUBLIC);
    listening = channel;
    channel
      .on("broadcast", { event: EVENT }, ({ payload }) => {
        const message = parse(payload);
        if (message) core.emit(message);
      })
      // Called again on every rejoin: supabase-js reconnects this same channel by itself.
      .subscribe((status) => {
        if (core.status() === "closed" || listening !== channel) return;
        if (status === "SUBSCRIBED") return core.setStatus("open");
        core.setStatus("lost");
        // CLOSED is the one state the library does not recover from (the server ended the channel).
        if (status === "CLOSED") retry();
      });
  }

  /**
   * After a lock screen or a WiFi change the socket can look open although it is dead, and the library
   * would only notice at the second missed heartbeat. So ask for a heartbeat now; a second one while the
   * first is unanswered makes the library drop the socket, reconnect and rejoin.
   */
  function probe() {
    const realtime = client?.realtime;
    if (!realtime?.isConnected()) return; // already reconnecting
    clearTimeout(probeTimer);
    realtime.onHeartbeat((beat) => {
      if (beat !== "ok") return;
      clearTimeout(probeTimer);
      if (listening?.state === "joined") core.setStatus("open");
    });
    probeTimer = setTimeout(() => void realtime.sendHeartbeat(), PROBE_MS);
    void realtime.sendHeartbeat();
  }

  const onVisible = () => {
    if (document.visibilityState === "visible") probe();
  };
  const onOffline = () => core.setStatus("lost");
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", probe);
  window.addEventListener("offline", onOffline);

  void connect();

  return {
    /** One request at a time, so messages arrive in the order they were sent (the rooms rely on it). */
    send(message) {
      if (core.status() === "closed") return Promise.resolve();
      const sent = queue.then(async () => {
        const c = await getClient(url, key);
        await c.channel(sendTopic, PUBLIC).httpSend(EVENT, message, { timeout: SEND_TIMEOUT_MS });
      });
      queue = sent.catch(() => {});
      return sent;
    },
    onMessage: core.onMessage,
    onStatus: core.onStatus,
    close() {
      if (core.status() === "closed") return;
      core.setStatus("closed");
      clearTimeout(retryTimer);
      clearTimeout(probeTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", probe);
      window.removeEventListener("offline", onOffline);
      if (client && listening) void client.removeChannel(listening);
      // Let a last "bye" or "end" go out before dropping the sending channel.
      void queue.then(() => client?.removeChannel(client.channel(sendTopic, PUBLIC)));
    },
  };
}
