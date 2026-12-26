/** Client for our own /api/translate (Gemini or Claude). The key stays on the server. */
import type { AnyLang } from "../shared/langs";
import type { Translate, TranslateError, TranslateResult } from "../shared/types";

const URL = "/api/translate";
/** Set for GitHub Pages: there is no server to ask, so do not cause a 404 on every visit. */
const STATIC_SITE = import.meta.env.VITE_STATIC_SITE === "1";
/** Same limits as in server/translate.ts. */
const MAX_CHARS = 600;
const MAX_CONTEXT = 3;
/** After this many failures in a row, sentences go straight to the device for a while. */
const FAILURES_BEFORE_PAUSE = 2;
const PAUSE_MS = 15_000;

export type CloudProvider = "gemini" | "claude";

export interface Cloud {
  /** Who receives the sentences. null = nobody, undefined = the server could not be asked right now. */
  provider(): Promise<CloudProvider | null | undefined>;
  configured(): Promise<boolean>;
  translate: Translate;
}

export function createCloud(fetcher: typeof fetch = (...args) => fetch(...args), timeoutMs = 8_000): Cloud {
  let known: CloudProvider | null | undefined = STATIC_SITE ? null : undefined;
  let checking: Promise<CloudProvider | null | undefined> | undefined;
  let failures = 0;
  let pausedUntil = 0;

  const check = async () => {
    try {
      const res = await fetcher(URL, { signal: AbortSignal.timeout(timeoutMs) });
      // A static host answers with 404 or with index.html: no cloud there.
      const body = (await res.json().catch(() => ({}))) as { provider?: unknown };
      if (res.status < 500) known = body.provider === "gemini" || body.provider === "claude" ? body.provider : null;
    } catch {
      // Offline right now. Ask again next time.
    } finally {
      checking = undefined;
    }
    return known;
  };
  const provider = async () => (known === undefined ? (checking ??= check()) : known);

  const post = async (body: object): Promise<TranslateResult> => {
    try {
      const res = await fetcher(URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 503 || res.status === 404) {
        known = null;
        return fail("not_configured");
      }
      if (res.status === 429) return fail("rate_limited");
      if (!res.ok) return fail("failed");
      const { t } = (await res.json()) as { t?: Partial<Record<AnyLang, string>> };
      return t ? { ok: true, t } : fail("failed");
    } catch {
      return fail("failed");
    }
  };

  return {
    provider,
    configured: async () => Boolean(await provider()),

    async translate({ text, from, to, context = [] }) {
      const receiver = await provider();
      if (!receiver) return fail(receiver === null ? "not_configured" : "failed");
      if (Date.now() < pausedUntil) return fail("failed");

      const recent = context.slice(-MAX_CONTEXT).map((sentence) => sentence.slice(-MAX_CHARS));
      const parts = await Promise.all(split(text).map((part) => post({ text: part, from, to, context: recent })));

      const t: Partial<Record<AnyLang, string>> = {};
      let error: TranslateError | undefined;
      for (const part of parts) {
        if (!part.ok) error = part.error;
        else for (const lang of to) if (part.t[lang]) t[lang] = t[lang] ? `${t[lang]} ${part.t[lang]}` : part.t[lang];
      }
      failures = error === "failed" ? failures + 1 : 0;
      if (failures >= FAILURES_BEFORE_PAUSE) pausedUntil = Date.now() + PAUSE_MS;
      // Half a sentence would mislead, so one lost part counts as all lost.
      return error ? fail(error) : { ok: true, t };
    },
  };
}

const fail = (error: TranslateError): TranslateResult => ({ ok: false, error });

/** Speech without a pause can exceed the server's limit. Cuts after a sentence end, else after a word. */
export function split(text: string, max = MAX_CHARS): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const sentence = Math.max(...[". ", "? ", "! "].map((end) => head.lastIndexOf(end) + 1));
    const cut = sentence > 0 ? sentence : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return rest ? [...parts, rest] : parts;
}
