// Vercel Serverless Function: /api/channels
// Fetches channel list from upstream public API (2181 channels)
// Falls back to local channels.json if upstream fails
const UPSTREAM_URL = "https://livetgtv.lovable.app/api/public/channels";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=300");

  try {
    const resp = await fetch(UPSTREAM_URL, {
      headers: { "User-Agent": "Mozilla/5.0", "Accept": "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      const data = await resp.json();
      const channels = (data.channels || data || []).map(c => ({
        id: c.id,
        name: c.name,
        logo: c.logo || "",
        group: c.category || c.group || "General",
      }));
      return res.status(200).json(channels);
    }
  } catch (_) {}

  // Fallback: local channels.json
  try {
    const fs = await import("fs");
    const path = await import("path");
    const filePath = path.join(process.cwd(), "channels.json");
    const raw = fs.readFileSync(filePath, "utf8");
    const json = JSON.parse(raw);
    const channels = (Array.isArray(json) ? json : json.channels || []).map(c => ({
      id: c.id,
      name: c.name,
      logo: c.logo || "",
      group: c.group || c.category || "General",
    }));
    return res.status(200).json(channels);
  } catch (_) {}

  return res.status(200).json([]);
}
