/** The two language models behind the translation. Both get the same prompt and must answer with JSON for a schema. */

export type ProviderId = "gemini" | "claude";
export interface Provider {
  id: ProviderId;
  apiKey: string;
  model: string;
}

/** Gemini if its key is set, else Claude. TRANSLATE_PROVIDER picks one and never falls back to the other company. */
export function selectProvider(env: Record<string, string | undefined>): Provider | null {
  const gemini: Provider = { id: "gemini", apiKey: env.GEMINI_API_KEY ?? "", model: env.GEMINI_MODEL || "gemini-3.5-flash-lite" };
  // The model must support `effort` and structured output (Claude 4.6 or later).
  const claude: Provider = { id: "claude", apiKey: env.ANTHROPIC_API_KEY ?? "", model: env.ANTHROPIC_MODEL || "claude-haiku-5-5" };
  const forced = env.TRANSLATE_PROVIDER;
  return [gemini, claude].find((p) => p.apiKey && (!forced || p.id === forced)) ?? null;
}

export interface Prompt {
  system: string;
  user: string;
  schema: object;
}
export interface CallOptions {
  provider: Provider;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}
export type Answer = { ok: true; json: unknown } | { ok: false; rateLimited: boolean };

interface TextBlock {
  type: string;
  text?: string;
}
interface Api {
  url: string;
  /** The key goes into a header, never into the URL, because URLs end up in logs. */
  headers(apiKey: string): Record<string, string>;
  body(prompt: Prompt, model: string): object;
  /** `stopped` = why there is no complete answer, for example a refusal. That also arrives as HTTP 200. */
  read(response: unknown): { stopped: string } | { text: string };
}

/** Thinking counts too. It is turned down as far as each model allows, because the class is waiting. */
const MAX_TOKENS = 8_000;
const API_TIMEOUT_MS = 7_000;

const textOf = (blocks: TextBlock[] = []) => blocks.flatMap((b) => (b.type === "text" ? [b.text ?? ""] : [])).join("");

const APIS: Record<ProviderId, Api> = {
  // https://ai.google.dev/api/interactions-api
  gemini: {
    url: "https://generativelanguage.googleapis.com/v1beta/interactions",
    headers: (apiKey) => ({ "x-goog-api-key": apiKey, "api-revision": "2026-05-20" }),
    body: ({ system, user, schema }, model) => ({
      model,
      store: false, // Google keeps every request for days otherwise.
      system_instruction: system,
      input: user,
      response_format: { type: "text", mime_type: "application/json", schema },
      // The larger models do not know "minimal".
      generation_config: { thinking_level: model.includes("flash-lite") ? "minimal" : "low", max_output_tokens: MAX_TOKENS },
    }),
    read(response) {
      const { status, steps = [] } = response as { status: string; steps?: { type: string; content?: TextBlock[] }[] };
      if (status !== "completed") return { stopped: status };
      return { text: steps.map((step) => (step.type === "model_output" ? textOf(step.content) : "")).join("") };
    },
  },
  // https://platform.claude.com/docs/en/api/messages
  claude: {
    url: "https://api.anthropic.com/v1/messages",
    headers: (apiKey) => ({ "x-api-key": apiKey, "anthropic-version": "2026-10-21" }),
    body: ({ system, user, schema }, model) => ({
      model,
      max_tokens: MAX_TOKENS,
      system,
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      messages: [{ role: "user", content: user }],
    }),
    read(response) {
      const { stop_reason, content } = response as { stop_reason: string; content?: TextBlock[] };
      return stop_reason === "end_turn" ? { text: textOf(content) } : { stopped: stop_reason };
    },
  },
};

/** One structured request. Logs the kind of error only, never any text and never the key. */
export async function askModel(prompt: Prompt, { provider, fetcher = fetch, timeoutMs = API_TIMEOUT_MS }: CallOptions): Promise<Answer> {
  const api = APIS[provider.id];
  const failed = (reason: string, rateLimited = false): Answer => {
    console.error(`${provider.id} failed:`, reason);
    return { ok: false, rateLimited };
  };
  try {
    const res = await fetcher(api.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...api.headers(provider.apiKey) },
      body: JSON.stringify(api.body(prompt, provider.model)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return failed(`HTTP ${res.status}`, res.status === 429);
    const answer = api.read(await res.json());
    return "stopped" in answer ? failed(answer.stopped) : { ok: true, json: JSON.parse(answer.text) };
  } catch (err) {
    return failed((err as Error).name);
  }
}
