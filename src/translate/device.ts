/**
 * Translation inside Chrome (Translator API, desktop Chrome 138+). Text never leaves the computer.
 * https://developer.chrome.com/docs/ai/translator-api
 */
import type { AnyLang, Lang } from "../shared/langs";
import type { LangSupport } from "../shared/types";

type Availability = "unavailable" | "downloadable" | "downloading" | "available";
interface Pair {
  sourceLanguage: string;
  targetLanguage: string;
}
interface DownloadMonitor {
  addEventListener(type: "downloadprogress", cb: (event: { loaded: number }) => void): void;
}
interface ChromeTranslator {
  translate(text: string): Promise<string>;
}
/** The part of Chrome's global `Translator` used here. TypeScript does not ship these types yet. */
export interface TranslatorApi {
  availability(pair: Pair): Promise<Availability>;
  create(options: Pair & { monitor?: (monitor: DownloadMonitor) => void }): Promise<ChromeTranslator>;
}

export type Translations = Partial<Record<AnyLang, string>>;
export interface DeviceTranslator {
  /** Leaves out every language that is not possible. `failed` = a pair that should work did not. */
  translate(req: { text: string; from: AnyLang; to: AnyLang[] }): Promise<{ t: Translations; failed: boolean }>;
  support(lang: Lang): Promise<LangSupport>;
  download(lang: Lang, onProgress: (p: number) => void): Promise<LangSupport>;
}

const browserApi = () => (globalThis as { Translator?: TranslatorApi }).Translator;

export function createDevice(api: TranslatorApi | undefined = browserApi(), timeoutMs = 15_000): DeviceTranslator {
  const made = new Map<string, ChromeTranslator>();
  const making = new Map<string, Promise<ChromeTranslator>>();

  const availability = async (from: AnyLang, to: AnyLang): Promise<Availability> => {
    // Chrome has no easy German.
    if (!api || from === "de-simple" || to === "de-simple") return "unavailable";
    if (made.has(`${from}>${to}`)) return "available";
    if (making.has(`${from}>${to}`)) return "downloading";
    return api.availability({ sourceLanguage: from, targetLanguage: to }).catch(() => "unavailable" as const);
  };

  /** One instance per pair. Calls create() before the first await, so a click still counts. */
  const instance = async (from: AnyLang, to: AnyLang, onProgress?: (p: number) => void): Promise<ChromeTranslator> => {
    const key = `${from}>${to}`;
    const known = made.get(key) ?? making.get(key);
    if (known) return known;
    const creating = api!.create({
      sourceLanguage: from,
      targetLanguage: to,
      monitor: (m) => m.addEventListener("downloadprogress", (event) => onProgress?.(event.loaded)),
    });
    making.set(key, creating);
    try {
      const translator = await creating;
      made.set(key, translator);
      return translator;
    } finally {
      making.delete(key);
    }
  };

  const support = async (lang: Lang): Promise<LangSupport> => {
    const both = await Promise.all([availability("de", lang), availability(lang, "de")]);
    if (both.includes("unavailable")) return "unavailable";
    return both.every((a) => a === "available") ? "ready" : "download";
  };

  return {
    support,

    async translate({ text, from, to }) {
      const t: Translations = {};
      let failed = false;
      await Promise.all(
        to.map(async (lang) => {
          // "downloadable" needs a click, which a spoken sentence is not. The teacher starts it with download().
          if ((await availability(from, lang)) !== "available") return;
          try {
            t[lang] = await withTimeout(instance(from, lang).then((translator) => translator.translate(text)), timeoutMs);
          } catch {
            made.delete(`${from}>${lang}`);
            failed = true;
          }
        }),
      );
      return { t, failed };
    },

    /**
     * Chrome reports a pair as "downloadable" until this site has created a translator for it, even when the
     * language pack is already there. create() is then simply quick. Each create() that Chrome counts as a
     * download uses up the click, so the way back (lang → German) can be refused. The result is then
     * "download" again, and a second click finishes it.
     */
    async download(lang, onProgress) {
      if (!api || lang === "de-simple") return "unavailable";
      try {
        await instance("de", lang, (p) => onProgress(p / 2));
        onProgress(0.5);
        await instance(lang, "de", (p) => onProgress(0.5 + p / 2));
        onProgress(1);
      } catch {
        // Refused, cancelled or offline: support() below says what is still missing.
      }
      return support(lang);
    },
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
