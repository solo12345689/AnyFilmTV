export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Cache-Control", "public, max-age=60");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const cookieApi = `https://allinonereborn2.online/jstrweb2/cookies.json?t=${Date.now()}`;
  let token = "";
  try {
    const r = await fetch(cookieApi, {
      headers: { "User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache" },
    });
    if (r.ok) {
      const data = await r.json();
      for (const item of data) {
        const cookie = item.cookie || "";
        if (cookie.includes("__hdnea__=")) {
          token = cookie.split("__hdnea__=")[1].split(";")[0].trim();
          if (token) break;
        }
      }
    }
  } catch (err) {
    console.error("Token fetch error:", err);
  }

  return res.status(200).json({ token });
}
