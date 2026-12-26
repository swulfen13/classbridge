/**
 * Vercel function.
 * GET  /api/translate → { configured }
 * POST /api/translate { text, from, to, context? } → { t: { [lang]: string } }
 * Needs ANTHROPIC_API_KEY (Vercel dashboard or .env.local, never in the repo).
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import glossary from "../data/glossary/glossary.json" with { type: "json" };
import { allow, sameOrigin, translateText } from "../server/translate.js";

export const config = { maxDuration: 10 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (req.method === "GET") return res.status(200).json({ configured: Boolean(apiKey) });
  if (req.method !== "POST") return res.status(405).json({ error: "failed" });
  if (!sameOrigin(req.headers)) return res.status(403).json({ error: "failed" });
  if (!apiKey) return res.status(503).json({ error: "not_configured" });
  const ip = String(req.headers["x-real-ip"] ?? req.socket?.remoteAddress ?? "unknown");
  if (!allow(ip)) return res.status(429).json({ error: "rate_limited" });

  // The model must support `effort` and structured output (Claude 4.6 or later).
  const model = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
  const out = await translateText(req.body, { apiKey, model, glossary: glossary.entries });
  return res.status(out.status).json(out.body);
}
