// Cloudflare Pages Function: /api/channels
// Fetches channel list from upstream public API (2181 channels)
// Falls back to static channels.json if upstream fails
import { JP_CHANNELS } from "../_jp.js";
const UPSTREAM_URL = "https://livetgtv.lovable.app/api/public/channels";

export async function onRequestGet(context) {
  try {
    // Try upstream first for a full, up-to-date list
    const resp = await fetch(UPSTREAM_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json",
      },
    });
    if (resp.ok) {
      const data = await resp.json();
      // Upstream returns { channels: [...], categories: [...] }
      const channels = [
        ...JP_CHANNELS.map(c => ({ id: c.id, name: c.name, logo: c.logo, group: c.group })),
        ...(data.channels || data || []).map(c => ({
          id: c.id,
          name: c.name,
          logo: c.logo || "",
          group: c.category || c.group || "General",
        })),
      ];
      return new Response(JSON.stringify(channels), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=300, s-maxage=300",
        },
      });
    }
  } catch (_) {}

  // Fallback: serve static channels.json from assets
  try {
    const url = new URL(context.request.url);
    url.pathname = "/channels.json";
    const assetRes = await context.env.ASSETS.fetch(url);
    if (assetRes.ok) {
      const json = await assetRes.json();
      const channels = [
        ...JP_CHANNELS.map(c => ({ id: c.id, name: c.name, logo: c.logo, group: c.group })),
        ...(Array.isArray(json) ? json : json.channels || []).map(c => ({
          id: c.id,
          name: c.name,
          logo: c.logo || "",
          group: c.group || c.category || "General",
        })),
      ];
      return new Response(JSON.stringify(channels), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=600",
        },
      });
    }
  } catch (_) {}

  return new Response(JSON.stringify([]), {
    status: 200,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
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
