export const config = {
  api: {
    responseLimit: false,
  },
};

export default async function handler(req, res) {
  // CORS Headers
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Content-Type, Accept-Ranges");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  const { url } = req.query;
  if (!url) {
    return res.status(400).send("Missing target url parameter");
  }

  let targetUrl = Array.isArray(url) ? url[0] : url;

  // Ensure __hdnea__ token if missing
  if (!targetUrl.includes("__hdnea__=")) {
    try {
      const cookieApi = `https://allinonereborn2.online/jstrweb2/cookies.json?t=${Date.now()}`;
      const tokRes = await fetch(cookieApi, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (tokRes.ok) {
        const cookies = await tokRes.json();
        for (const item of cookies) {
          const c = item.cookie || "";
          if (c.includes("__hdnea__=")) {
            const tok = c.split("__hdnea__=")[1].split(";")[0].trim();
            if (tok) {
              const delim = targetUrl.includes("?") ? "&" : "?";
              targetUrl = `${targetUrl}${delim}__hdnea__=${tok}`;
              break;
            }
          }
        }
      }
    } catch (_) {}
  }

  // Upstream headers: clean, no Origin or Referer (bypasses Akamai/Jio Origin check)
  const headers = {
    "User-Agent": "PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7",
    "Accept": "*/*",
  };
  if (req.headers.range) {
    headers["Range"] = req.headers.range;
  }

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers: headers,
      redirect: "follow",
    });

    res.status(upstreamRes.status);

    const contentType = upstreamRes.headers.get("content-type") || "";
    if (contentType) res.setHeader("Content-Type", contentType);
    const contentRange = upstreamRes.headers.get("content-range");
    if (contentRange) res.setHeader("Content-Range", contentRange);
    const acceptRanges = upstreamRes.headers.get("accept-ranges");
    if (acceptRanges) res.setHeader("Accept-Ranges", acceptRanges);

    // DASH Manifest rewrite
    if (targetUrl.includes(".mpd") || contentType.includes("dash+xml")) {
      let manifestText = await upstreamRes.text();
      const cdnBase = targetUrl.substring(0, targetUrl.lastIndexOf("/")) + "/";
      const host = req.headers["x-forwarded-host"] || req.headers.host;
      const proto = req.headers["x-forwarded-proto"] || "https";
      const origin = `${proto}://${host}`;
      const proxiedBase = `${origin}/proxy?url=${encodeURIComponent(cdnBase)}`;

      if (!manifestText.includes("<BaseURL>")) {
        manifestText = manifestText.replace(/(<MPD[^>]*>)/i, `$1\n  <BaseURL>${proxiedBase}</BaseURL>`);
      }
      return res.send(manifestText);
    }

    // Stream chunks (audio/video ts/m4s)
    const arrayBuffer = await upstreamRes.arrayBuffer();
    return res.send(Buffer.from(arrayBuffer));
  } catch (err) {
    return res.status(502).send("Proxy error: " + err.message);
  }
}
