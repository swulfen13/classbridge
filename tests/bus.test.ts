import { afterEach, describe, expect, it, vi } from "vitest";
import { isRoomTaken, newRoomCode, openStudentBus, openTeacherBus, realtimeMode } from "../src/bus";
import { createMemoryRoom } from "../src/bus/memory";
import { createTeacherRoom } from "../src/room/teacher";
import type { BusStatus, DownMessage, UpMessage } from "../src/shared/types";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("memory room", () => {
  it("opens and delivers later, in order, and never from student to student", async () => {
    vi.useFakeTimers();
    const room = createMemoryRoom();
    const [teacher, a, b] = [room.teacher(), room.student(), room.student()];
    const up: UpMessage[] = [];
    const down: DownMessage[] = [];
    const statuses: BusStatus[] = [];
    teacher.onMessage((m) => up.push(m));
    b.onMessage((m) => down.push(m));
    b.onStatus((s) => statuses.push(s));
    expect(statuses).toEqual(["connecting"]);
    await vi.advanceTimersByTimeAsync(1);

    void a.send({ type: "hello", student: "a", lang: "ar" });
    void a.send({ type: "bye", student: "a" });
    void teacher.send({ type: "interim", text: "Hallo" });
    expect(up).toEqual([]);
    await vi.advanceTimersByTimeAsync(10);
    expect(up.map((m) => m.type)).toEqual(["hello", "bye"]);
    expect(down).toEqual([{ type: "interim", text: "Hallo" }]);

    b.close();
    void teacher.send({ type: "end" });
    await vi.advanceTimersByTimeAsync(10);
    expect(down).toHaveLength(1);
    expect(statuses).toEqual(["connecting", "open", "closed"]);
  });

  it("delivers a message sent right before close", async () => {
    vi.useFakeTimers();
    const room = createMemoryRoom();
    const [teacher, a] = [room.teacher(), room.student()];
    const up: UpMessage[] = [];
    teacher.onMessage((m) => up.push(m));
    await vi.advanceTimersByTimeAsync(1);
    void a.send({ type: "bye", student: "a" });
    a.close();
    await vi.advanceTimersByTimeAsync(10);
    expect(up).toHaveLength(1);
  });
});

describe("BroadcastChannel bus", () => {
  it("connects teacher and students and drops invalid messages", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    expect(realtimeMode()).toBe("this-browser");
    const [teacher, a, b] = [openTeacherBus("0001"), openStudentBus("0001"), openStudentBus("0001")];
    const up: UpMessage[] = [];
    const down: DownMessage[] = [];
    teacher.onMessage((m) => up.push(m));
    b.onMessage((m) => down.push(m));
    const stranger = new BroadcastChannel("cb-0001-down");
    stranger.postMessage({ type: "caption", caption: "<img>" });
    void a.send({ type: "hello", student: "a", lang: "ar" });
    void teacher.send({ type: "end" });
    await vi.waitFor(() => {
      expect(up).toEqual([{ type: "hello", student: "a", lang: "ar" }]);
      expect(down).toEqual([{ type: "end" }]);
    });
    for (const c of [stranger, teacher, a, b]) c.close();
  });
});

describe("room codes", () => {
  it("has four digits", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.useFakeTimers();
    const code = newRoomCode();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await code).toMatch(/^\d{4}$/);
  });

  it("takes another code if a teacher answers", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    const dice = [1234, 5678];
    vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      if (array instanceof Uint32Array) array[0] = dice.shift()!;
      return array;
    });
    const other = createTeacherRoom({ code: "1234", bus: openTeacherBus("1234"), translate: vi.fn() });
    expect(await newRoomCode()).toBe("5678");
    other.close();
    vi.restoreAllMocks();
  });

  it("notices a teacher without staying in the count or causing translations", async () => {
    vi.useFakeTimers();
    const memory = createMemoryRoom();
    const translate = vi.fn();
    const teacher = createTeacherRoom({ code: "1234", bus: memory.teacher(), translate });
    await vi.advanceTimersByTimeAsync(10);
    void teacher.say("Guten Morgen");
    const taken = isRoomTaken(memory.student());
    await vi.advanceTimersByTimeAsync(1000);
    expect(await taken).toBe(true);
    expect(teacher.state.students).toBe(0);
    expect(translate).not.toHaveBeenCalled();
    teacher.close();
  });

  it("counts as free without an answer", async () => {
    vi.useFakeTimers();
    const taken = isRoomTaken(createMemoryRoom().student());
    await vi.advanceTimersByTimeAsync(1600);
    expect(await taken).toBe(false);
  });
});
