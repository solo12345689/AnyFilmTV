export async function onRequest(context) {
  const { request, params } = context;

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

  const rawId = String(params.id || "").trim();
  const channelId = rawId.replace(/^jo-/i, "");
  const nowSec = Math.floor(Date.now() / 1000);
  const offsets = [0, 1, 2, 3];

  let guide = [];
  let nowPlaying = null;
  let upNext = null;
  let upstreamStatus = null;
  let upstreamError = null;

  try {
    const responses = await Promise.all(
      offsets.map(off =>
        fetch(`https://jiotv.data.cdn.jio.com/apis/v1.3/getepg/get?offset=${off}&channel_id=${encodeURIComponent(channelId)}`, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.9",
          }
        })
      )
    );
    upstreamStatus = responses[0].status;
    if (responses[0].ok) {
      const seenStarts = new Set();
      for (const res of responses) {
        if (!res.ok) continue;
        const raw = await res.json();
        const epg = raw.epg || [];
        for (const item of epg) {
          const startSec = Math.floor((item.startEpoch || 0) / 1000);
          if (seenStarts.has(startSec)) continue;
          seenStarts.add(startSec);
          const stopSec = Math.floor((item.endEpoch || 0) / 1000);
          const img = item.episodePoster || item.episodeThumbnail || "";
          const prog = {
            title: item.showname || "",
            desc: item.description || item.episode_desc || "",
            start: startSec,
            stop: stopSec,
            startTime: item.showtime || "",
            stopTime: item.endtime || "",
            category: item.showCategory || (item.showGenre && item.showGenre[0]) || "",
            image: img ? `https://jiotv.catchup.cdn.jio.com/dare_images/${img}` : ""
          };
          guide.push(prog);
        }
      }

      guide.sort((a, b) => a.start - b.start);
      for (const prog of guide) {
        if (prog.start <= nowSec && nowSec < prog.stop) {
          nowPlaying = prog;
          break;
        }
      }
      if (nowPlaying && guide.length > 0) {
        const idx = guide.indexOf(nowPlaying);
        if (idx + 1 < guide.length) {
          upNext = guide[idx + 1];
        }
      }
    } else {
      upstreamError = `Upstream Jio EPG returned HTTP ${responses[0].status}`;
    }
  } catch (err) {
    upstreamError = err.message || "Cloudflare EPG fetch error";
    console.error("Cloudflare EPG fetch error:", err);
  }

  const upcoming = guide.filter(p => p.start > nowSec);

  // If Cloudflare was blocked (e.g. HTTP 450) and a user opened this URL in a browser tab,
  // serve a lightweight HTML page that fetches Jio's CORS-enabled EPG directly from the user's IP.
  const accept = request.headers.get("accept") || "";
  if (upstreamError && accept.includes("text/html")) {
    const safeId = JSON.stringify(channelId);
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Guide - ${channelId.replace(/[<>&"']/g, "")}</title>
  <style>
    body { margin: 0; padding: 16px; background: #0d1117; color: #e6edf3; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; }
  </style>
</head>
<body>
  <pre id="json-out">Loading guide...</pre>
  <script>
    (async () => {
      const channelId = ${safeId};
      const out = document.getElementById("json-out");
      const nowSec = Math.floor(Date.now() / 1000);
      try {
        const offsets = [0, 1, 2, 3];
        const responses = await Promise.all(
          offsets.map(off => fetch("https://jiotv.data.cdn.jio.com/apis/v1.3/getepg/get?offset=" + off + "&channel_id=" + encodeURIComponent(channelId)))
        );
        if (!responses[0].ok) throw new Error("Jio EPG returned HTTP " + responses[0].status);
        const guide = [];
        const seenStarts = new Set();
        let nowPlaying = null;
        let upNext = null;
        for (const res of responses) {
          if (!res.ok) continue;
          const raw = await res.json();
          const epg = raw.epg || [];
          for (const item of epg) {
            const startSec = Math.floor((item.startEpoch || 0) / 1000);
            if (seenStarts.has(startSec)) continue;
            seenStarts.add(startSec);
            const stopSec = Math.floor((item.endEpoch || 0) / 1000);
            const img = item.episodePoster || item.episodeThumbnail || "";
            const prog = {
              title: item.showname || "",
              desc: item.description || item.episode_desc || "",
              start: startSec,
              stop: stopSec,
              startTime: item.showtime || "",
              stopTime: item.endtime || "",
              category: item.showCategory || (item.showGenre && item.showGenre[0]) || "",
              image: img ? "https://jiotv.catchup.cdn.jio.com/dare_images/" + img : ""
            };
            guide.push(prog);
          }
        }
        guide.sort((a, b) => a.start - b.start);
        for (const prog of guide) {
          if (prog.start <= nowSec && nowSec < prog.stop) { nowPlaying = prog; break; }
        }
        if (nowPlaying && guide.length > 0) {
          const idx = guide.indexOf(nowPlaying);
          if (idx + 1 < guide.length) upNext = guide[idx + 1];
        }
        const upcoming = guide.filter(p => p.start > nowSec);
        out.textContent = JSON.stringify({ channel_id: channelId, nowPlaying, upNext, upcoming, guide }, null, 2);
      } catch (err) {
        out.textContent = JSON.stringify({ channel_id: channelId, nowPlaying: null, upNext: null, upcoming: [], guide: [], error: err.message }, null, 2);
      }
    })();
  </script>
</body>
</html>`;
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store"
      }
    });
  }

  const body = {
    channel_id: channelId,
    nowPlaying,
    upNext,
    upcoming,
    guide,
  };
  if (upstreamError) {
    body.upstreamStatus = upstreamStatus;
    body.error = upstreamError;
  }

  return new Response(JSON.stringify(body, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Vary": "Accept",
      "Cache-Control": upstreamError ? "no-store" : "public, max-age=30"
    }
  });
}
