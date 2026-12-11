// Server-side proxy to the Claude API. The API key lives only in the
// ANTHROPIC_API_KEY environment variable on the server; the browser never sees it.
const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const MAX_PROMPT_CHARS = 30000;
const hits = new Map(); // light per-IP limit; resets when the server instance restarts

module.exports = async function handler(req, res) {
  if (req.method === "GET") return res.status(200).json({ configured: !!process.env.ANTHROPIC_API_KEY });
  if (req.method !== "POST") return res.status(405).json({ error: "use POST" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: "the server has no API key configured" });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0] || "unknown";
  const now = Date.now(), recent = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (recent.length >= 20) return res.status(429).json({ error: "too many requests; wait a minute" });
  recent.push(now); hits.set(ip, recent);

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const prompt = body && body.prompt;
  if (typeof prompt !== "string" || !prompt.trim()) return res.status(400).json({ error: "missing prompt" });
  if (prompt.length > MAX_PROMPT_CHARS) return res.status(413).json({ error: "prompt too long" });

  const payload = { model: MODEL, max_tokens: 1500, messages: [{ role: "user", content: prompt }] };
  if (body.webSearch) payload.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }];

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(payload)
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status).json({ error: (data.error && data.error.message) || "Claude API error" });
    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
    return res.status(200).json({ text });
  } catch (e) {
    return res.status(502).json({ error: "couldn't reach the Claude API" });
  }
};
