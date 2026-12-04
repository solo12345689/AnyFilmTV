// Cloudflare Pages Function: /watch/:id
// Serves index.html so /watch/{id} loads the watch page directly
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  url.pathname = "/index.html";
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
