// Cloudflare Pages Function: /api/public/channels
// Public channel directory with optional category, lang, and q filters.
import { JP_CHANNELS } from "../../_jp.js";
const UPSTREAM_URL = "https://livetgtv.lovable.app/api/public/channels";

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const origin = reqUrl.origin;
  const category = (reqUrl.searchParams.get("category") || "").trim().toLowerCase();
  const lang = (reqUrl.searchParams.get("lang") || "").trim().toLowerCase();
  const q = (reqUrl.searchParams.get("q") || "").trim().toLowerCase();

  let rawChannels = [];

  try {
    const upstreamUrl = new URL(UPSTREAM_URL);
    if (category) upstreamUrl.searchParams.set("category", reqUrl.searchParams.get("category"));
    if (lang) upstreamUrl.searchParams.set("lang", reqUrl.searchParams.get("lang"));
    if (q) upstreamUrl.searchParams.set("q", reqUrl.searchParams.get("q"));

    const resp = await fetch(upstreamUrl.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json",
      },
    });
    if (resp.ok) {
      const data = await resp.json();
      rawChannels = data.channels || data || [];
    }
  } catch (_) {}

  // Fallback to static channels.json if upstream failed
  if (!Array.isArray(rawChannels) || rawChannels.length === 0) {
    try {
      const assetUrl = new URL(context.request.url);
      assetUrl.pathname = "/channels.json";
      assetUrl.search = "";
      const assetRes = await context.env.ASSETS.fetch(assetUrl);
      if (assetRes.ok) {
        const json = await assetRes.json();
        rawChannels = Array.isArray(json) ? json : json.channels || [];
      }
    } catch (_) {}
  }

  let channels = [
    ...JP_CHANNELS.map(c => ({
      id: c.id,
      name: c.name,
      category: c.group,
      logo: c.logo,
      language: "japanese",
      embed: `${origin}/embed/${encodeURIComponent(c.id)}`,
      watch: `${origin}/watch/${encodeURIComponent(c.id)}`,
    })),
    ...(rawChannels || []).map(c => {
      const item = {
        id: c.id,
        name: c.name,
        category: c.category || c.group || "General",
        logo: c.logo || "",
        embed: `${origin}/embed/${encodeURIComponent(c.id)}`,
        watch: `${origin}/watch/${encodeURIComponent(c.id)}`,
      };
      if (c.language) item.language = c.language;
      if (c.tags) item.tags = c.tags;
      return item;
    }),
  ];

  // Apply local filtering as well in case fallback was used
  if (category) {
    channels = channels.filter(c => (c.category || "").toLowerCase() === category);
  }
  if (lang) {
    channels = channels.filter(c =>
      (c.language || "").toLowerCase() === lang ||
      (Array.isArray(c.tags) && c.tags.some(t => String(t).toLowerCase() === lang)) ||
      (c.name || "").toLowerCase().includes(lang)
    );
  }
  if (q) {
    channels = channels.filter(c => (c.name || "").toLowerCase().includes(q));
  }

  return new Response(JSON.stringify({
    count: channels.length,
    channels,
  }, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300, s-maxage=300",
    },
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
