import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "../src/translate";
import { createCloud, split } from "../src/translate/cloud";
import { createDevice, type TranslatorApi } from "../src/translate/device";

/** Behaves like Chrome: pairs look "downloadable" until created here, and a download uses up the click. */
function fakeChrome({ installed = [] as string[], unsupported = [] as string[], failing = [] as string[] } = {}) {
  const available = new Set(installed);
  const state = { click: false };
  const key = (p: { sourceLanguage: string; targetLanguage: string }) => `${p.sourceLanguage}>${p.targetLanguage}`;
  const api = {
    availability: vi.fn(async (pair) => (unsupported.includes(key(pair)) ? "unavailable" : available.has(key(pair)) ? "available" : "downloadable")),
    create: vi.fn(async (options) => {
      const pair = key(options);
      if (unsupported.includes(pair)) throw new DOMException("", "NotSupportedError");
      if (!available.has(pair)) {
        if (!state.click) throw new DOMException("", "NotAllowedError");
        state.click = false;
        options.monitor?.({ addEventListener: (_type: string, cb: (e: { loaded: number }) => void) => [0, 0.5, 1].forEach((loaded) => cb({ loaded })) });
        available.add(pair);
      }
      return {
        translate: async (text: string) => {
          if (failing.includes(pair)) throw new DOMException("", "UnknownError");
          return `[${pair}] ${text}`;
        },
      };
    }),
  } satisfies TranslatorApi;
  return { api: api as typeof api & TranslatorApi, state };
}

type Handler = (body: { text: string; to: string[] }) => Response | Promise<Response>;
/** `post` missing = no key on the server. */
function fakeServer(post?: Handler) {
  return vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ configured: Boolean(post), provider: post ? "gemini" : null });
    return post ? post(JSON.parse(String(init.body))) : Response.json({ error: "not_configured" }, { status: 503 });
  });
}
const posts = (fetcher: ReturnType<typeof fakeServer>) => fetcher.mock.calls.filter(([, init]) => init?.method === "POST").length;
const translateAll: Handler = ({ text, to }) => Response.json({ t: Object.fromEntries(to.map((l) => [l, `cloud ${l}: ${text}`])) });
const build = (server: ReturnType<typeof fakeServer>, api?: TranslatorApi) =>
  createTranslator(createCloud(server as unknown as typeof fetch), createDevice(api));

const de = { text: "Guten Morgen.", from: "de" as const };

describe("cloud first", () => {
  it("uses the cloud alone when it answers", async () => {
    const chrome = fakeChrome({ installed: ["de>ar"] });
    const translator = build(fakeServer(translateAll), chrome.api);
    expect(await translator.translate({ ...de, to: ["ar", "de-simple"] })).toEqual({
      ok: true,
      t: { ar: "cloud ar: Guten Morgen.", "de-simple": "cloud de-simple: Guten Morgen." },
    });
    expect(chrome.api.create).not.toHaveBeenCalled();
    expect(await translator.support("de-simple")).toBe("ready");
  });

  it("falls back to the device when the cloud fails", async () => {
    const chrome = fakeChrome({ installed: ["de>ar"] });
    const translator = build(fakeServer(() => new Response("", { status: 502 })), chrome.api);
    expect(await translator.translate({ ...de, to: ["ar", "de-simple"] })).toEqual({ ok: true, t: { ar: "[de>ar] Guten Morgen." } });
  });

  it("fills a language the cloud left out", async () => {
    const chrome = fakeChrome({ installed: ["de>uk"] });
    const translator = build(fakeServer(() => Response.json({ t: { ar: "صباح الخير" } })), chrome.api);
    expect(await translator.translate({ ...de, to: ["ar", "uk"] })).toEqual({ ok: true, t: { ar: "صباح الخير", uk: "[de>uk] Guten Morgen." } });
  });

  it("reports the cloud's reason when nothing worked", async () => {
    const limited = build(fakeServer(() => new Response("", { status: 429 })));
    expect(await limited.translate({ ...de, to: ["ar"] })).toEqual({ ok: false, error: "rate_limited" });
    const broken = build(fakeServer(() => new Response("", { status: 502 })));
    expect(await broken.translate({ ...de, to: ["de-simple"] })).toEqual({ ok: false, error: "failed" });
  });
});

describe("without a cloud", () => {
  it("asks the server once, then never posts", async () => {
    const server = fakeServer();
    const translator = build(server, fakeChrome({ installed: ["de>tr"] }).api);
    await translator.translate({ ...de, to: ["tr"] });
    expect(await translator.translate({ ...de, to: ["tr"] })).toEqual({ ok: true, t: { tr: "[de>tr] Guten Morgen." } });
    expect(server).toHaveBeenCalledTimes(1);
  });

  it("treats a static host that answers with a web page as no cloud", async () => {
    const page = vi.fn(async () => new Response("<!doctype html>"));
    expect(await createCloud(page as unknown as typeof fetch).configured()).toBe(false);
  });

  it("is not an error when only easy German was asked for", async () => {
    expect(await build(fakeServer()).translate({ ...de, to: ["de-simple"] })).toEqual({ ok: true, t: {} });
  });

  it("is not_configured when no language pack is there, and starts no download by itself", async () => {
    const chrome = fakeChrome();
    chrome.state.click = true;
    expect(await build(fakeServer(), chrome.api).translate({ ...de, to: ["ar", "de-simple"] })).toEqual({ ok: false, error: "not_configured" });
    expect(chrome.api.create).not.toHaveBeenCalled();
  });

  it("is failed when an installed pair breaks", async () => {
    const chrome = fakeChrome({ installed: ["de>ar"], failing: ["de>ar"] });
    expect(await build(fakeServer(), chrome.api).translate({ ...de, to: ["ar"] })).toEqual({ ok: false, error: "failed" });
  });

  it("passes easy German questions through, they are German already", async () => {
    const translator = build(fakeServer());
    expect(await translator.translate({ text: "Ich habe eine Frage.", from: "de-simple", to: ["de"] })).toEqual({
      ok: true,
      t: { de: "Ich habe eine Frage." },
    });
  });
});

describe("cloud client", () => {
  it.each(["gemini", "claude"] as const)("names %s as the receiver", async (id) => {
    const cloud = createCloud(vi.fn(async () => Response.json({ configured: true, provider: id })) as unknown as typeof fetch);
    expect(await cloud.provider()).toBe(id);
    expect(await cloud.configured()).toBe(true);
  });

  it("tells nobody (null) from not known yet (undefined), and asks again after being offline", async () => {
    expect(await createCloud(fakeServer() as unknown as typeof fetch).provider()).toBeNull();
    const flaky = vi.fn(async () => Response.json({ configured: true, provider: "gemini" })).mockRejectedValueOnce(new TypeError("offline"));
    const cloud = createCloud(flaky as unknown as typeof fetch);
    expect(await cloud.provider()).toBeUndefined();
    expect(await cloud.provider()).toBe("gemini");
  });

  it("stops posting after a 503", async () => {
    const server = vi.fn(async (_url: unknown, init?: RequestInit) =>
      init?.method === "POST" ? new Response("{}", { status: 503 }) : Response.json({ configured: true, provider: "gemini" }),
    );
    const cloud = createCloud(server as unknown as typeof fetch);
    const req = { ...de, to: ["ar" as const] };
    expect(await cloud.translate(req)).toEqual({ ok: false, error: "not_configured" });
    expect(await cloud.translate(req)).toEqual({ ok: false, error: "not_configured" });
    expect(server).toHaveBeenCalledTimes(2);
    expect(await cloud.configured()).toBe(false);
  });

  it("gives up after the timeout", async () => {
    const hanging = vi.fn((_url: unknown, init?: RequestInit) =>
      init?.method === "POST"
        ? new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))
        : Promise.resolve(Response.json({ configured: true, provider: "gemini" })),
    );
    const cloud = createCloud(hanging as unknown as typeof fetch, 20);
    expect(await cloud.translate({ ...de, to: ["ar"] })).toEqual({ ok: false, error: "failed" });
  });

  it("pauses after two failures in a row and then tries again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let broken = true;
      const server = fakeServer((body) => (broken ? new Response("", { status: 502 }) : translateAll(body)));
      const cloud = createCloud(server as unknown as typeof fetch);
      const req = { ...de, to: ["ar" as const] };
      for (let i = 0; i < 4; i++) expect((await cloud.translate(req)).ok).toBe(false);
      expect(posts(server)).toBe(2);
      broken = false;
      vi.advanceTimersByTime(15_000);
      expect((await cloud.translate(req)).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cuts long speech into parts the server accepts and joins them again", async () => {
    const text = "Das ist ein Satz. ".repeat(60).trim();
    const parts = split(text);
    expect(parts.every((p) => p.length <= 600 && p.endsWith("."))).toBe(true);
    expect(parts.join(" ")).toBe(text);
    expect(split("a".repeat(1300)).map((p) => p.length)).toEqual([600, 600, 100]);
    const cloud = createCloud(fakeServer(({ text: part }) => Response.json({ t: { en: part } })) as unknown as typeof fetch);
    expect(await cloud.translate({ text, from: "de", to: ["en"] })).toEqual({ ok: true, t: { en: text } });
  });
});

describe("device support and download", () => {
  it("needs both directions", async () => {
    const chrome = fakeChrome({ installed: ["de>ar", "ar>de", "de>uk"], unsupported: ["tr>de"] });
    const translator = build(fakeServer(), chrome.api);
    expect(await translator.support("ar")).toBe("ready");
    expect(await translator.support("uk")).toBe("download");
    expect(await translator.support("tr")).toBe("unavailable");
    expect(await translator.support("de-simple")).toBe("unavailable");
    expect(await build(fakeServer()).support("ar")).toBe("unavailable");
  });

  it("starts create() within the click", () => {
    const chrome = fakeChrome();
    chrome.state.click = true;
    void build(fakeServer(), chrome.api).download("ar", () => {});
    expect(chrome.api.create).toHaveBeenCalledTimes(1);
  });

  it("asks for a second click when Chrome refuses the way back, then is ready", async () => {
    const chrome = fakeChrome();
    const translator = build(fakeServer(), chrome.api);
    const progress: number[] = [];
    chrome.state.click = true;
    expect(await translator.download("ar", (p) => progress.push(p))).toBe("download");
    expect(progress).toEqual([0, 0.25, 0.5, 0.5]);
    // Captions already work after the first click.
    expect(await translator.translate({ ...de, to: ["ar"] })).toEqual({ ok: true, t: { ar: "[de>ar] Guten Morgen." } });
    chrome.state.click = true;
    expect(await translator.download("ar", (p) => progress.push(p))).toBe("ready");
    expect(progress.at(-1)).toBe(1);
  });

  it("stays at download without a click", async () => {
    expect(await build(fakeServer(), fakeChrome().api).download("ar", () => {})).toBe("download");
  });

  it("is not ready while the pack is still loading", async () => {
    const chrome = fakeChrome();
    chrome.api.create.mockReturnValue(new Promise(() => {}));
    const device = createDevice(chrome.api);
    void device.download("ar", () => {});
    expect(await device.support("ar")).toBe("download");
  });

  it("creates one translator per pair", async () => {
    const chrome = fakeChrome({ installed: ["de>ar"] });
    const translator = build(fakeServer(), chrome.api);
    await Promise.all([1, 2, 3].map(() => translator.translate({ ...de, to: ["ar"] })));
    expect(chrome.api.create).toHaveBeenCalledTimes(1);
  });
});
