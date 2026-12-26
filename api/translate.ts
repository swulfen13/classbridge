/**
 * Vercel function.
 * GET  /api/translate → { configured, provider: "gemini" | "claude" | null }
 * POST /api/translate { text, from, to, context? } → { t: { [lang]: string } }
 * Needs GEMINI_API_KEY or ANTHROPIC_API_KEY (Vercel dashboard or .env.local, never in the repo).
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import glossary from "../data/glossary/glossary.json" with { type: "json" };
import { selectProvider } from "../server/provider.js";
import { allow, sameOrigin, translateText } from "../server/translate.js";

export const config = { maxDuration: 10 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  const provider = selectProvider(process.env);
  if (req.method === "GET") return res.status(200).json({ configured: provider !== null, provider: provider?.id ?? null });
  if (req.method !== "POST") return res.status(405).json({ error: "failed" });
  if (!sameOrigin(req.headers)) return res.status(403).json({ error: "failed" });
  if (!provider) return res.status(503).json({ error: "not_configured" });
  const ip = String(req.headers["x-real-ip"] ?? req.socket?.remoteAddress ?? "unknown");
  if (!allow(ip)) return res.status(429).json({ error: "rate_limited" });

  // If it fails there is no second try with the other company: the teacher's Chrome is faster.
  const out = await translateText(req.body, { provider, glossary: glossary.entries });
  return res.status(out.status).json(out.body);
}
