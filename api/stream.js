// Vercel Serverless Function: /api/stream
// Resolves live stream URL + DRM keys for a channel by calling the upstream serverFn
export default async function handler(req, res) {
  const { id } = req.query;
  if (!id) {
    return res.status(400).json({ error: "Missing channel id" });
  }

  // CORS headers for browser access
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();

  try {
    const data = await resolveStream(id);
    if (!data) {
      return res.status(502).json({ error: "Failed to resolve stream" });
    }
    // Cache for 60 seconds (tokens are valid for hours but refresh periodically)
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=60");
    return res.status(200).json(data);
  } catch (err) {
    console.error("Stream resolve error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}

const FN_ID = "211ba18c9fcbaf4e68e5bb262905070b60b7ed4ffe802d16fbbed00150f1c024";
const SERVER_FN_URL = `https://livetgtv.lovable.app/_serverFn/${FN_ID}`;

async function resolveStream(channelId) {
  // Build seroval-encoded payload for {data: {id: channelId}}
  const tree = {
    t: 10, i: 0,
    p: {
      k: ["data"],
      v: [{
        t: 10, i: 1,
        p: {
          k: ["id"],
          v: [{ t: 1, s: channelId }]
        },
        o: 0
      }]
    },
    o: 0
  };
  const payload = JSON.stringify({ t: tree, f: 0, m: [] });
  const url = `${SERVER_FN_URL}?payload=${encodeURIComponent(payload)}`;

  const resp = await fetch(url, {
    method: "GET",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36",
      "Origin": "https://livetgtv.lovable.app",
      "Referer": `https://livetgtv.lovable.app/embed/${channelId}`,
      "x-tsr-serverFn": "true",
      "Accept": "application/x-tss-framed, application/x-ndjson, application/json",
    },
  });

  if (!resp.ok) {
    throw new Error(`Upstream returned ${resp.status}`);
  }

  const raw = await resp.json();
  return parseSerovalResponse(raw);
}

// Minimal seroval AST deserializer
function deserialize(node) {
  if (!node || typeof node !== "object") return node;
  switch (node.t) {
    case 0: return node.s;                     // number
    case 1: return node.s;                     // string
    case 2: return [null, undefined, true, false, -0, Infinity, -Infinity, NaN][node.s];  // special
    case 3: return BigInt(node.s);             // bigint
    case 9: {                                  // array
      return (node.a || []).map(deserialize);
    }
    case 10:                                   // plain object
    case 11: {                                 // null-proto object
      const obj = {};
      const keys = node.p?.k || [];
      const vals = node.p?.v || [];
      for (let i = 0; i < keys.length; i++) {
        obj[keys[i]] = deserialize(vals[i]);
      }
      return obj;
    }
    default: return undefined;
  }
}

function parseSerovalResponse(raw) {
  const root = deserialize(raw);
  if (!root) return null;
  // root = { result, error, context }
  const result = root.result;
  if (!result) return null;
  
  // Fix relative URLs — upstream sometimes returns paths relative to its own domain
  const urls = (result.urls || []).map(u => {
    if (u && u.startsWith("/")) return "https://livetgtv.lovable.app" + u;
    return u;
  });

  return {
    id: result.id,
    name: result.name,
    logo: result.logo,
    category: result.category,
    urls: urls,
    cookie: result.cookie || "",
    clearKeys: result.clearKeys || {},
    backups: (result.backups || []).map(b => ({
      ...b,
      urls: (b.urls || []).map(u => u && u.startsWith("/") ? "https://livetgtv.lovable.app" + u : u),
    })),
  };
}
