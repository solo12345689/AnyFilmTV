import fs from "fs";
import path from "path";

export default function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Cache-Control", "public, max-age=300");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const { id } = req.query;
  const channelId = Array.isArray(id) ? id[0] : (id || "");

  let clearKeys = {};
  try {
    const filePath = path.join(process.cwd(), "channels.json");
    const raw = fs.readFileSync(filePath, "utf-8");
    const channels = JSON.parse(raw);
    for (const ch of channels) {
      if (String(ch.id) === String(channelId)) {
        clearKeys = ch.clearKeys || {};
        break;
      }
    }
  } catch (err) {
    console.error("keys handler error:", err);
  }

  return res.status(200).json({ clearKeys });
}
