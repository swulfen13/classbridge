// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BusStatus, DownMessage } from "../src/shared/types";

/** Just enough of a Supabase Realtime server (protocol 2.0.0) to run the real client library against. */
class FakeSocket {
  static all: FakeSocket[] = [];
  static get last() {
    return FakeSocket.all.at(-1)!;
  }
  readyState = 0;
  bufferedAmount = 0;
  binaryType = "";
  onopen?: () => void;
  onclose?: (event: unknown) => void;
  onerror?: (event: unknown) => void;
  onmessage?: (event: { data: string }) => void;
  joined: string[] = [];
  /** Looks open but nothing comes back, like after a long lock screen. */
  dead = false;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 10);
  }
  send(raw: string) {
    if (this.dead) return;
    const [joinRef, ref, topic, event] = JSON.parse(raw) as string[];
    if (event === "phx_join") this.joined.push(topic!);
    setTimeout(() => this.push([joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }]), 5);
  }
  push(frame: unknown[]) {
    if (!this.dead) this.onmessage?.({ data: JSON.stringify(frame) });
  }
  broadcast(topic: string, payload: unknown) {
    this.push([null, null, `realtime:${topic}`, "broadcast", { type: "broadcast", event: "m", payload }]);
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

const requests: { url: string; body: unknown }[] = [];
let online = true;
let openStudentBus: typeof import("../src/bus").openStudentBus;
let openTeacherBus: typeof import("../src/bus").openTeacherBus;

beforeEach(async () => {
  // A fresh page each time: the bus keeps one client per page.
  vi.resetModules();
  ({ openStudentBus, openTeacherBus } = await import("../src/bus"));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("VITE_SUPABASE_KEY", "sb_publishable_test");
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!online) throw new TypeError("offline");
    requests.push({ url: String(url), body: JSON.parse(init.body as string) });
    return new Response(null, { status: 202 });
  });
  requests.length = 0;
  online = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The library is loaded with a real dynamic import, which fake timers do not cover. */
async function until(check: () => boolean) {
  for (let i = 0; i < 500 && !check(); i++) {
    await vi.advanceTimersByTimeAsync(5);
    await new Promise((r) => setImmediate(r));
  }
  expect(check()).toBe(true);
}

it("listens on down, sends to up over HTTP in order, and drops invalid messages", async () => {
  const bus = openStudentBus("4711");
  let status: BusStatus | undefined;
  const got: DownMessage[] = [];
  bus.onStatus((s) => (status = s));
  bus.onMessage((m) => got.push(m));
  expect(status).toBe("connecting");
  await until(() => status === "open");
  expect(FakeSocket.last.joined).toEqual(["realtime:cb-4711-down"]);

  FakeSocket.last.broadcast("cb-4711-down", { type: "nonsense" });
  FakeSocket.last.broadcast("cb-4711-down", { type: "interim", text: "Hallo" });
  expect(got).toEqual([{ type: "interim", text: "Hallo" }]);

  await Promise.all([
    bus.send({ type: "bye", student: "s" }),
    bus.send({ type: "hello", student: "s", lang: "ar" }),
  ]);
  expect(requests.map((r) => (r.body as { type: string }).type)).toEqual(["bye", "hello"]);
  expect(requests[0]!.url).toContain("https://example.supabase.co/realtime/v1/api/broadcast/cb-4711-up/events/m?");
  bus.close();
  expect(status).toBe("closed");
});

it("reports a failed send, works again afterwards, and still sends what came before close", async () => {
  const bus = openTeacherBus("4712");
  let status: BusStatus | undefined;
  bus.onStatus((s) => (status = s));
  await until(() => status === "open");
  expect(FakeSocket.last.joined).toContain("realtime:cb-4712-up");
  online = false;
  await expect(bus.send({ type: "end" })).rejects.toThrow();
  online = true;
  void bus.send({ type: "end" });
  bus.close();
  await vi.advanceTimersByTimeAsync(50);
  expect(requests).toHaveLength(1);
});

it("reconnects a socket that died behind the lock screen", async () => {
  const bus = openStudentBus("4713");
  const statuses: BusStatus[] = [];
  const got: DownMessage[] = [];
  bus.onStatus((s) => statuses.push(s));
  bus.onMessage((m) => got.push(m));
  await until(() => statuses.at(-1) === "open");
  const before = FakeSocket.last;

  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(3000);
  expect(statuses).toEqual(["connecting", "open"]); // healthy: nothing happens
  expect(FakeSocket.last).toBe(before);

  before.dead = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => statuses.includes("lost"));
  await until(() => statuses.at(-1) === "open");
  expect(FakeSocket.last).not.toBe(before);
  FakeSocket.last.broadcast("cb-4713-down", { type: "end" });
  expect(got).toEqual([{ type: "end" }]);
  bus.close();
});

it("shows lost at once when the device goes offline, and open when it was only a moment", async () => {
  const bus = openStudentBus("4714");
  let status: BusStatus | undefined;
  bus.onStatus((s) => (status = s));
  await until(() => status === "open");
  window.dispatchEvent(new Event("offline"));
  expect(status).toBe("lost");
  window.dispatchEvent(new Event("online"));
  await until(() => status === "open");
  bus.close();
});

it("comes back when the server closes the channel", async () => {
  const bus = openStudentBus("4715");
  const statuses: BusStatus[] = [];
  bus.onStatus((s) => statuses.push(s));
  await until(() => statuses.at(-1) === "open");
  FakeSocket.last.push([null, null, "realtime:cb-4715-down", "phx_close", {}]);
  expect(statuses.at(-1)).toBe("lost");
  await until(() => statuses.at(-1) === "open");
  bus.close();
});
