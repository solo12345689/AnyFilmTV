export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "*",
      },
    });
  }

  const url = new URL(request.url);
  const channelId = url.searchParams.get("id") || "";

  let channels = [];
  try {
    const originUrl = new URL("/channels.json", request.url);
    const res = await fetch(originUrl);
    if (res.ok) channels = await res.json();
  } catch (_) {}

  let clearKeys = {};
  for (const ch of channels) {
    if (String(ch.id) === String(channelId)) {
      clearKeys = ch.clearKeys || {};
      break;
    }
  }

  return new Response(JSON.stringify({ clearKeys }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300",
    },
  });
}
