// Cloudflare Pages Function: /api/proxy
// Proxies requests to upstream URLs (livetgtv proxy, HLS segments, etc.)
// to avoid CORS issues when playing streams from the browser.

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const targetUrl = reqUrl.searchParams.get("url");

  if (!targetUrl) {
    return new Response(JSON.stringify({ error: "Missing url parameter" }), {
      status: 400,
      headers: corsHeaders("application/json"),
    });
  }

  try {
    // Validate URL
    const parsed = new URL(targetUrl);
    
    // Only allow proxying to known safe domains
    const allowedDomains = [
      "livetgtv.lovable.app",
      "jiotvpllive.cdn.jio.com",
      "jiotvmblive.cdn.jio.com",
      "dishmt.slivcdn.com",
      "mini.allinonereborn.site",
      "allinonereborn2.online",
      "103.255.250.188",
      "103-255-250-188.sslip.io",
      "www.lyngsat-logo.com",
    ];
    
    const isAllowed = allowedDomains.some(d => parsed.hostname === d || parsed.hostname.endsWith("." + d));
    if (!isAllowed) {
      return new Response(JSON.stringify({ error: "Domain not allowed" }), {
        status: 403,
        headers: corsHeaders("application/json"),
      });
    }

    const referer = parsed.hostname.includes("lyngsat") ? "https://www.lyngsat.com/" : (parsed.origin + "/");

    // Forward the request to the upstream URL
    const upstreamResp = await fetch(targetUrl, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/158.0.0.0 Safari/537.36",
        "Referer": referer,
        "Origin": parsed.origin,
      },
      redirect: "follow",
    });

    // Get the response body
    const body = upstreamResp.body;
    const contentType = upstreamResp.headers.get("Content-Type") || "application/octet-stream";

    // For HLS manifests (.m3u8), rewrite URLs inside the playlist to go through our proxy
    if (contentType.includes("mpegurl") || contentType.includes("m3u8") || 
        targetUrl.includes(".m3u8") || contentType.includes("apple.")) {
      const text = await upstreamResp.text();
      const rewritten = rewriteM3U8(text, targetUrl);
      return new Response(rewritten, {
        status: 200,
        headers: {
          ...corsHeaders("application/vnd.apple.mpegurl"),
          "Cache-Control": "no-cache",
        },
      });
    }

    // For everything else (video segments, etc.), stream through directly
    return new Response(body, {
      status: upstreamResp.status,
      headers: {
        ...corsHeaders(contentType),
        "Cache-Control": upstreamResp.headers.get("Cache-Control") || "public, max-age=5",
      },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message || "Proxy error" }), {
      status: 502,
      headers: corsHeaders("application/json"),
    });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Range",
      "Access-Control-Max-Age": "86400",
    },
  });
}

function corsHeaders(contentType) {
  return {
    "Content-Type": contentType,
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Range",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range",
  };
}

/**
 * Rewrites URLs inside an HLS .m3u8 playlist to route through our proxy.
 * This ensures all segment/variant playlist fetches also go through /api/proxy,
 * avoiding CORS issues.
 */
function rewriteM3U8(text, baseUrl) {
  const baseUrlObj = new URL(baseUrl);
  const lines = text.split("\n");
  
  return lines.map(line => {
    const trimmed = line.trim();
    
    // Skip empty lines and comments/tags (except URI= in tags)
    if (!trimmed || trimmed.startsWith("#")) {
      // Rewrite URI="..." attributes in tags like #EXT-X-MAP, #EXT-X-KEY, etc.
      if (trimmed.includes('URI="')) {
        return trimmed.replace(/URI="([^"]+)"/g, (match, uri) => {
          const absoluteUri = resolveUrl(uri, baseUrl);
          return `URI="/api/proxy?url=${encodeURIComponent(absoluteUri)}"`;
        });
      }
      return line;
    }
    
    // This is a URL line (segment or variant playlist)
    const absoluteUrl = resolveUrl(trimmed, baseUrl);
    return `/api/proxy?url=${encodeURIComponent(absoluteUrl)}`;
  }).join("\n");
}

/**
 * Resolves a URL relative to a base URL.
 */
function resolveUrl(url, base) {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return url; // Already absolute
  }
  
  try {
    return new URL(url, base).href;
  } catch {
    // Fallback: simple path resolution
    if (url.startsWith("/")) {
      const baseObj = new URL(base);
      return baseObj.origin + url;
    }
    // Relative URL — resolve against base directory
    const lastSlash = base.lastIndexOf("/");
    const baseDir = lastSlash > 8 ? base.substring(0, lastSlash + 1) : base + "/";
    return baseDir + url;
  }
}
