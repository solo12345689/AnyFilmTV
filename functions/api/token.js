export async function onRequest(context) {
  const { request } = context;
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

  const cookieApi = `https://allinonereborn2.online/jstrweb2/cookies.json?t=${Date.now()}`;
  let token = "";
  try {
    const res = await fetch(cookieApi, {
      headers: { "User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache" },
    });
    if (res.ok) {
      const data = await res.json();
      for (const item of data) {
        const cookie = item.cookie || "";
        if (cookie.includes("__hdnea__=")) {
          token = cookie.split("__hdnea__=")[1].split(";")[0].trim();
          if (token) break;
        }
      }
    }
  } catch (err) {
    console.error("Token fetch failed:", err);
  }

  return new Response(JSON.stringify({ token }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=60",
    },
  });
}
