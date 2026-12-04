// Cloudflare Pages Function: /embed/:id
// Serves embed.html for clean /embed/{id} URLs (e.g. /embed/143?colour=%23FFFFFF)
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  url.pathname = "/embed.html";
  url.search = "";
  const assetRes = await context.env.ASSETS.fetch(url);
  const html = await assetRes.text();
  return new Response(html, {
    status: assetRes.status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache, must-revalidate",
    },
  });
}
