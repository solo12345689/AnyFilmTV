// Cloudflare Pages Function: /api/stream
// Resolves live stream URL + DRM keys for a channel by calling the upstream serverFn
import { resolveJpStream } from "../_jp.js";
const FN_ID = "211ba18c9fcbaf4e68e5bb262905070b60b7ed4ffe802d16fbbed00150f1c024";
const SERVER_FN_URL = `https://livetgtv.lovable.app/_serverFn/${FN_ID}`;

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const id = url.searchParams.get("id");

  if (!id) {
    return new Response(JSON.stringify({ error: "Missing channel id" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }

  try {
    const jpData = resolveJpStream(id);
    if (jpData) {
      return new Response(JSON.stringify(jpData), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=60, s-maxage=60",
        },
      });
    }

    let data = null;
    try {
      data = await resolveStream(id);
    } catch (firstErr) {
      if (!/^\d+$/.test(id)) throw firstErr;
    }
    if (!data && /^\d+$/.test(id)) {
      data = await resolveStream(`jo-${id}`);
    }
    if (!data) {
      return new Response(JSON.stringify({ error: "Failed to resolve stream" }), {
        status: 502,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    }
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=60, s-maxage=60",
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message || "Internal error" }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

async function resolveStream(channelId) {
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
  const fetchUrl = `${SERVER_FN_URL}?payload=${encodeURIComponent(payload)}`;

  const resp = await fetch(fetchUrl, {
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
  const parsed = parseSerovalResponse(raw);

  // Enrich with /api/public/channels/{id} when clearKeys are missing (e.g. ls-* Live Sports CENC streams)
  if (parsed && Object.keys(parsed.clearKeys || {}).length === 0) {
    try {
      const pubResp = await fetch(`https://livetgtv.lovable.app/api/public/channels/${encodeURIComponent(channelId)}`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36",
          "Accept": "application/json",
        },
      });
      if (pubResp.ok) {
        const pub = await pubResp.json();
        if (pub && pub.drm && pub.drm.keyId && pub.drm.key) {
          parsed.clearKeys = { [pub.drm.keyId]: pub.drm.key };
        }
        if (pub && Array.isArray(pub.sources) && pub.sources.length > 0 && (!parsed.urls || parsed.urls.length === 0)) {
          parsed.urls = pub.sources;
        }
      }
    } catch (_) {}
  }

  return parsed;
}

function deserialize(node) {
  if (!node || typeof node !== "object") return node;
  switch (node.t) {
    case 0: return node.s;
    case 1: return node.s;
    case 2: return [null, undefined, true, false, -0, Infinity, -Infinity, NaN][node.s];
    case 3: return BigInt(node.s);
    case 9: return (node.a || []).map(deserialize);
    case 10:
    case 11: {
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
