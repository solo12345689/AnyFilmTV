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

  const reqUrl = new URL(request.url);
  let targetUrl = reqUrl.searchParams.get("url");

  if (!targetUrl) {
    return new Response("Missing target url parameter", { status: 400 });
  }

  // Ensure fresh token if needed
  if (!targetUrl.includes("__hdnea__=")) {
    try {
      const cookieApi = `https://allinonereborn2.online/jstrweb2/cookies.json?t=${Date.now()}`;
      const tokRes = await fetch(cookieApi);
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

  // Upstream request headers: clean, no origin/referer
  const upstreamHeaders = new Headers();
  upstreamHeaders.set("User-Agent", "PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7");
  upstreamHeaders.set("Accept", "*/*");
  if (request.headers.get("Range")) {
    upstreamHeaders.set("Range", request.headers.get("Range"));
  }

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: "follow",
    });

    const respHeaders = new Headers(upstreamRes.headers);
    respHeaders.set("Access-Control-Allow-Origin", "*");
    respHeaders.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    respHeaders.set("Access-Control-Allow-Headers", "*");
    respHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Content-Type, Accept-Ranges");

    // Rewrite DASH manifests if needed
    const contentType = upstreamRes.headers.get("content-type") || "";
    if (targetUrl.includes(".mpd") || contentType.includes("dash+xml")) {
      let manifestText = await upstreamRes.text();
      const cdnBase = targetUrl.substring(0, targetUrl.lastIndexOf("/")) + "/";
      const origin = reqUrl.origin;
      const proxiedBase = `${origin}/proxy?url=${encodeURIComponent(cdnBase)}`;
      
      if (!manifestText.includes("<BaseURL>")) {
        manifestText = manifestText.replace(/(<MPD[^>]*>)/i, `$1\n  <BaseURL>${proxiedBase}</BaseURL>`);
      }

      return new Response(manifestText, {
        status: upstreamRes.status,
        headers: respHeaders,
      });
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: respHeaders,
    });
  } catch (err) {
    return new Response("Proxy error: " + err.message, { status: 502 });
  }
}
