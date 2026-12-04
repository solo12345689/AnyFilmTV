#!/usr/bin/env python3
"""
AnyFilm Live TV Server v2
- Real-time token manager (1-minute TTL + instant 403 auto-refresh)
- 5-minute channel list cache TTL
- Full DASH manifest segment URL rewriting through proxy (fixes Error 1001)
- BaseURL rewriting for relative segment paths
- Dead channel filtering (MI TV, Jio Sports, hardcoded-token channels)
"""

import http.server
import socketserver
import urllib.request
import urllib.parse
import urllib.error
import json
import re
import os
import sys
import time

PORT = 8080
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
M3U_LOCAL_PATH = os.path.join(BASE_DIR, "temp", "AnyFilm", "temp", "jio_playlist.m3u")

PLAYLIST_URLS = [
    "https://livetgtv.lovable.app/api/public/playlist.m3u",
    "https://still-haze-50d5.lindahicks827.workers.dev/playlist.m3u"
]

COOKIE_API_URL = "https://allinonereborn2.online/jstrweb2/cookies.json"
DEFAULT_USER_AGENT = "PlayTV/7.1.5 (Linux;Android 8.1.0) ExoPlayerLib/2.11.7"

# Caching Policy: 5 minutes for channel list, 1 minute for signed tokens
CHANNELS_CACHE_TTL = 300  # 5 minutes
TOKEN_CACHE_TTL = 60      # 1 minute

# Dead streams that always return 404 or 403 (no active CDN broadcast)
DEAD_CHANNEL_PATTERNS = [
    "MI_TV_MOB",
    "Jio_Sports_MOB",
    "SonyLIV_Sports_1_MOB",
    "SonyLIV_Sports_2_MOB",
    "SonyLIV_Sports_3_MOB",
    "SonyLIV_Sports_4_Tamil_MOB",
    "SonyLIV_Sports_4_Telugu_MOB",
    "SonyLIV_Sports_5_MOB",
    "SonyLivSports4Kan_MOB",
    "UIPMPentathlonWC_MOB",
    # jiotvpllive streams need path-specific Akamai ACL tokens (403 always)
    "jiotvpllive.cdn.jio.com",
    # Stale/broken feeds
    "greengold/HLSPartner",
]

cached_channels = []
channels_last_loaded = 0
cached_dynamic_token = ""
token_last_fetched = 0

def get_dynamic_token(force_refresh=False):
    global cached_dynamic_token, token_last_fetched
    now = time.time()

    if not force_refresh and cached_dynamic_token and (now - token_last_fetched < TOKEN_CACHE_TTL):
        return cached_dynamic_token

    try:
        url = f"{COOKIE_API_URL}?t={int(now * 1000)}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            for item in data:
                cookie_str = item.get("cookie", "")
                if "__hdnea__=" in cookie_str:
                    tok = cookie_str.split("__hdnea__=")[1].strip().split(";")[0]
                    if tok:
                        cached_dynamic_token = tok
                        token_last_fetched = now
                        print(f"[TOKEN] Fresh token fetched: ...{tok[-20:]}")
                        return cached_dynamic_token
    except Exception as e:
        print(f"[WARN] Token fetch failed: {e}")

    return cached_dynamic_token

def parse_m3u_content(content):
    channels = []
    current = {}

    logo_re = re.compile(r'tvg-logo="([^"]*)"')
    group_re = re.compile(r'group-title="([^"]*)"')
    id_re = re.compile(r'tvg-id="([^"]*)"')
    name_re = re.compile(r',([^,]+)$')

    for line in content.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            current = {}
            id_m = id_re.search(line)
            current["id"] = id_m.group(1).strip() if id_m else ""
            logo_m = logo_re.search(line)
            current["logo"] = logo_m.group(1).strip() if logo_m else ""
            group_m = group_re.search(line)
            raw_group = group_m.group(1).strip() if group_m else "General"
            current["group"] = raw_group.split(";")[0].strip() or "General"
            name_m = name_re.search(line)
            current["name"] = name_m.group(1).strip() if name_m else "Live Channel"
            current["key"] = ""
        elif line.startswith("#KODIPROP:inputstream.adaptive.license_key="):
            current["key"] = line.split("=", 1)[1].strip()
        elif line.startswith("http://") or line.startswith("https://"):
            if current and current.get("name"):
                raw_url = line

                # Skip dead channels
                is_dead = any(pat in raw_url for pat in DEAD_CHANNEL_PATTERNS)
                # Also skip channels with hardcoded expired tokens in URL (Green Gold etc.)
                has_hardcoded_token = "__hdnea__=st=" in raw_url and "jiotvmblive" not in raw_url
                # Skip non-JioTV IPTV streams (Zee5, random IPs, etc.) that need separate auth
                is_external = (
                    "z5live-cf.zee5.com" in raw_url or
                    re.match(r'http://\d+\.\d+\.\d+\.\d+:\d+/', raw_url)
                )

                if not is_dead and not has_hardcoded_token and not is_external:
                    # Strip any hardcoded token from JioTV URLs to let server inject fresh token
                    clean_url = raw_url.split("?")[0] if "jiotvmblive" in raw_url else raw_url

                    current["url"] = clean_url
                    key_pairs = {}
                    key_raw = current.get("key", "")
                    if key_raw:
                        for pair in key_raw.split(","):
                            parts = pair.strip().split(":")
                            if len(parts) == 2 and parts[0].strip() and parts[1].strip():
                                # Skip dummy 0000:0000 keys
                                if parts[0].strip() != "0000":
                                    key_pairs[parts[0].strip()] = parts[1].strip()
                    current["clearKeys"] = key_pairs

                    if not current.get("logo"):
                        clean_name = current["name"].replace(" ", "")
                        current["logo"] = f"https://jiotv.catchup.cdn.jio.com/dare_images/images/{clean_name}.png"

                    channels.append(current)
            current = {}

    return channels

def get_channels():
    global cached_channels, channels_last_loaded
    now = time.time()

    if cached_channels and (now - channels_last_loaded < CHANNELS_CACHE_TTL):
        return cached_channels

    # Try remote live workers first
    for url in PLAYLIST_URLS:
        try:
            req = urllib.request.Request(
                f"{url}?t={int(now * 1000)}",
                headers={"User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache"}
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                content = resp.read().decode("utf-8", errors="ignore")
                channels = parse_m3u_content(content)
                if channels:
                    cached_channels = channels
                    channels_last_loaded = now
                    print(f"[OK] Live catalog: {len(channels)} channels from {url}")
                    return cached_channels
        except Exception as e:
            print(f"[WARN] Remote playlist failed ({url}): {e}")

    # Fallback to local playlist
    if os.path.exists(M3U_LOCAL_PATH) and os.path.getsize(M3U_LOCAL_PATH) > 10000:
        try:
            with open(M3U_LOCAL_PATH, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()
            channels = parse_m3u_content(content)
            if channels:
                cached_channels = channels
                channels_last_loaded = now
                print(f"[OK] Local catalog: {len(channels)} channels")
                return cached_channels
        except Exception as e:
            print(f"[WARN] Local playlist failed: {e}")

    return cached_channels


last_stream_base = "https://jiotvmblive.cdn.jio.com/bpk-tv/SonyYAYHin_MOB/WDVLive/dash/"


def proxy_wrap_url(cdn_url):
    """
    Wrap a CDN URL as a path-based proxy URL so standard URL resolution (RFC 3986)
    keeps the entire proxy path intact when resolving relative segment paths.
    """
    if cdn_url.startswith("https://"):
        return f"http://localhost:8080/proxy_cdn/{cdn_url[8:]}"
    elif cdn_url.startswith("http://"):
        return f"http://localhost:8080/proxy_cdn/{cdn_url[7:]}"
    return cdn_url


def rewrite_manifest_baseurl(raw_manifest, upstream_base):
    """
    DASH manifest rewriting:
    - Rewrite ALL <BaseURL> values through the local path-based proxy.
    - Inject <BaseURL> at root <MPD> level so the entire manifest resolves through proxy.
    - Track last_stream_base for automatic root segment fallback.
    """
    global last_stream_base
    base_with_slash = upstream_base if upstream_base.endswith("/") else upstream_base + "/"
    if not base_with_slash.endswith("dash/"):
        base_with_slash = urllib.parse.urljoin(base_with_slash, "dash/")
    last_stream_base = base_with_slash

    proxied_base = proxy_wrap_url(base_with_slash)

    # Rewrite all existing BaseURL tags to proxied base
    manifest = re.sub(r'<BaseURL>[^<]+</BaseURL>', f"<BaseURL>{proxied_base}</BaseURL>", raw_manifest)

    # If no BaseURL tag was present at all, inject right under <MPD>
    if "<BaseURL>" not in manifest:
        manifest = re.sub(
            r'(<MPD[^>]*>)',
            rf'\1\n  <BaseURL>{proxied_base}</BaseURL>',
            manifest,
            count=1
        )

    return manifest


class AnyFilmHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        # Only log errors
        if args and str(args[1]) in ("400", "403", "404", "500", "502"):
            super().log_message(format, *args)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors_headers()
        self.end_headers()

    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Content-Type")

    def do_HEAD(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if (
            path in ("/proxy", "/api/channels", "/api/token", "/api/keys")
            or path.startswith("/proxy_cdn/")
            or any(path.endswith(ext) for ext in [".dash", ".m4s", ".ts"])
        ):
            self.do_GET()
            return
        super().do_HEAD()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path in ("/api/channels", "/api/public/channels"):
            self.handle_api_channels()
            return

        if path.startswith("/api/public/channels/"):
            ch_id = path[len("/api/public/channels/"):]
            self.handle_api_single_channel(ch_id)
            return

        if path.startswith("/api/public/guide/"):
            ch_id = path[len("/api/public/guide/"):]
            self.handle_api_guide(ch_id)
            return

        if path == "/api/token":
            self.handle_api_token()
            return

        if path == "/api/keys":
            self.handle_api_keys(query)
            return

        if path == "/proxy":
            self.handle_stream_proxy(query)
            return

        if path.startswith("/proxy_cdn/"):
            raw_target = path[len("/proxy_cdn/"):]
            if parsed.query:
                raw_target = f"{raw_target}?{parsed.query}"
            target_url = f"https://{raw_target}"
            self.handle_stream_proxy({"url": [target_url]})
            return

        # Root segment fallback: if a player requests a segment file on root (e.g. /SonyYAYHin_MOB-video=...dash)
        if any(path.endswith(ext) for ext in [".dash", ".m4s", ".ts"]):
            filename = path.lstrip("/")
            target_url = urllib.parse.urljoin(last_stream_base, filename)
            self.handle_stream_proxy({"url": [target_url]})
            return

        if path == "/embed":
            self.path = "/embed.html"
            return super().do_GET()

        if path in ("/docs", "/docs/"):
            self.path = "/docs.html"
            return super().do_GET()

        # Security 1: Block access to backend code, configs, build files and temp directory
        blocked_exts = ('.py', '.md', '.properties', '.gradle', '.bat', '.cmd', '.sh', '.log', '.git', '.env', '.apk')
        path_lower = path.lower()
        if any(path_lower.endswith(ext) for ext in blocked_exts) or '/temp/' in path_lower or path_lower.startswith('/temp') or '/.' in path_lower:
            self.send_response(302)
            self.send_header('Location', '/')
            self.end_headers()
            return

        # Security 2: Prevent users from opening code directly in browser address bar (e.g. /app.js, /styles.css)
        sec_dest = self.headers.get('Sec-Fetch-Dest', '')
        sec_mode = self.headers.get('Sec-Fetch-Mode', '')
        accept_header = self.headers.get('Accept', '')
        referer = self.headers.get('Referer', '')

        if path_lower.endswith(('.js', '.css', '.json')) and not path.startswith('/api/'):
            is_direct_open = (sec_dest == 'document') or (sec_mode == 'navigate') or ('text/html' in accept_header and not referer)
            if is_direct_open:
                self.send_response(302)
                self.send_header('Location', '/')
                self.end_headers()
                return

        return super().do_GET()

    def handle_api_channels(self):
        channels = get_channels()
        data = json.dumps(channels).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_cors_headers()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_api_token(self):
        token = get_dynamic_token()
        data = json.dumps({"token": token}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_cors_headers()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_api_keys(self, query):
        """Force-refresh channel list and return fresh keys for a channel by id."""
        channel_id = query.get("id", [""])[0]
        # Force refresh channel list to get latest keys
        global channels_last_loaded
        channels_last_loaded = 0
        channels = get_channels()
        result = {}
        for ch in channels:
            if ch.get("id") == channel_id:
                result = ch.get("clearKeys", {})
                break
        data = json.dumps({"clearKeys": result}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_cors_headers()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_api_single_channel(self, channel_id):
        channels = get_channels()
        target = None
        for ch in channels:
            if str(ch.get("id")) == str(channel_id):
                target = ch
                break

        if not target:
            self.send_response(404)
            self.send_header("Content-Type", "application/json")
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(b'{"error": "Channel not found"}')
            return

        token = get_dynamic_token()
        clean_url = target.get("url", "").split("?")[0]
        signed_url = f"{clean_url}?__hdnea__={token}" if token else clean_url

        resp_data = {
            "id": target.get("id"),
            "name": target.get("name"),
            "category": target.get("group", "General"),
            "logo": target.get("logo", ""),
            "sources": [signed_url],
            "drm": {
                "type": "clearkey",
                "keys": target.get("clearKeys", {})
            },
            "embed": f"http://localhost:8080/embed?id={target.get('id')}"
        }
        data = json.dumps(resp_data, indent=2).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_cors_headers()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_api_guide(self, channel_id):
        now_sec = time.time()
        url = f"https://jiotv.data.cdn.jio.com/apis/v1.3/getepg/get?offset=0&channel_id={channel_id}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        guide = []
        now_playing = None
        up_next = None

        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                raw = json.loads(r.read())
                epg = raw.get("epg", [])

            for item in epg:
                start_sec = item.get("startEpoch", 0) // 1000
                stop_sec = item.get("endEpoch", 0) // 1000
                img = item.get("episodePoster") or item.get("episodeThumbnail") or ""
                prog = {
                    "title": item.get("showname", ""),
                    "desc": item.get("description", "") or item.get("episode_desc", ""),
                    "start": start_sec,
                    "stop": stop_sec,
                    "startTime": item.get("showtime", ""),
                    "stopTime": item.get("endtime", ""),
                    "category": item.get("showCategory") or (item.get("showGenre", [""])[0] if item.get("showGenre") else ""),
                    "image": f"https://jiotv.catchup.cdn.jio.com/dare_images/{img}" if img else ""
                }
                guide.append(prog)
                if start_sec <= now_sec < stop_sec:
                    now_playing = prog

            if now_playing and guide:
                idx = guide.index(now_playing)
                if idx + 1 < len(guide):
                    up_next = guide[idx + 1]
        except Exception as e:
            print(f"[EPG] Fetch error for {channel_id}: {e}")

        upcoming = [p for p in guide if p["start"] > now_sec]

        resp_data = {
            "channel_id": channel_id,
            "nowPlaying": now_playing,
            "upNext": up_next,
            "upcoming": upcoming,
            "guide": guide
        }
        data = json.dumps(resp_data, indent=2).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_cors_headers()
        self.send_header("Cache-Control", "public, max-age=30")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        return

    def execute_upstream_request(self, target_url, active_token):
        # Strip any existing token params before adding fresh one
        clean_url = target_url.split("?")[0]
        # Only add token for Jio CDN URLs
        if active_token and ("cdn.jio.com" in clean_url or "jiotv" in clean_url.lower()):
            full_url = f"{clean_url}?__hdnea__={active_token}"
        else:
            full_url = target_url  # Non-Jio URLs keep their original query string

        req_headers = {
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept": "*/*",
            "Accept-Encoding": "identity",
        }
        # Note: Do NOT send Origin/Referer to Jio CDN — Akamai blocks cross-origin tagged requests
        if active_token and ("cdn.jio.com" in clean_url or "jiotv" in clean_url.lower()):
            req_headers["Cookie"] = f"__hdnea__={active_token}"

        client_range = self.headers.get("Range")
        if client_range:
            req_headers["Range"] = client_range

        req = urllib.request.Request(full_url, headers=req_headers)
        return urllib.request.urlopen(req, timeout=15)

    def handle_stream_proxy(self, query):
        target_url = query.get("url", [""])[0]
        if not target_url:
            self.send_error(400, "Missing url parameter")
            return

        is_manifest = ".mpd" in target_url or ".m3u8" in target_url
        active_token = get_dynamic_token()

        upstream_resp = None
        try:
            upstream_resp = self.execute_upstream_request(target_url, active_token)
        except urllib.error.HTTPError as e:
            if e.code == 403:
                # Token expired: instant refresh + retry
                fresh_token = get_dynamic_token(force_refresh=True)
                try:
                    upstream_resp = self.execute_upstream_request(target_url, fresh_token)
                    print(f"[RETRY] 403→OK after token refresh for: {target_url[-60:]}")
                except urllib.error.HTTPError as retry_e:
                    self.send_response(retry_e.code)
                    self.send_cors_headers()
                    self.end_headers()
                    self.wfile.write(f"403 Forbidden (Token refresh failed): {retry_e}".encode())
                    return
                except Exception as retry_err:
                    self.send_response(502)
                    self.send_cors_headers()
                    self.end_headers()
                    self.wfile.write(f"Retry Error: {retry_err}".encode())
                    return
            elif e.code == 404:
                self.send_response(404)
                self.send_cors_headers()
                self.end_headers()
                self.wfile.write(b"404 Not Found - Stream may be offline")
                return
            else:
                self.send_response(e.code)
                self.send_cors_headers()
                self.end_headers()
                self.wfile.write(f"Upstream Error: {e.code}".encode())
                return
        except Exception as e:
            self.send_response(502)
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(f"Proxy Error: {e}".encode())
            return

        status_code = upstream_resp.status
        content_type = upstream_resp.headers.get("Content-Type", "")

        # Set content types if missing
        if not content_type:
            if ".mpd" in target_url:
                content_type = "application/dash+xml"
            elif ".m3u8" in target_url:
                content_type = "application/vnd.apple.mpegurl"
            elif ".m4s" in target_url or ".dash" in target_url:
                content_type = "video/iso.segment"
            elif ".ts" in target_url:
                content_type = "video/mp2t"

        # DASH Manifest: rewrite ALL BaseURL values through local proxy
        # so Shaka NEVER makes direct CDN calls (all go through proxy with fresh token)
        if ".mpd" in target_url:
            raw_manifest = upstream_resp.read().decode("utf-8", errors="ignore")
            upstream_base = target_url.split("?")[0].rsplit("/", 1)[0] + "/"

            manifest_rewritten = rewrite_manifest_baseurl(raw_manifest, upstream_base)

            data = manifest_rewritten.encode("utf-8")
            self.send_response(status_code)
            self.send_header("Content-Type", "application/dash+xml; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(data)
            return

        # HLS Manifest: proxy-wrap ALL segment/playlist lines through local proxy
        if ".m3u8" in target_url:
            raw_manifest = upstream_resp.read().decode("utf-8", errors="ignore")
            upstream_base = target_url.split("?")[0].rsplit("/", 1)[0] + "/"
            lines_out = []
            for line in raw_manifest.splitlines():
                stripped = line.strip()
                # Absolute CDN URL → wrap through proxy
                if stripped.startswith("http://") or stripped.startswith("https://"):
                    if "localhost:8080" in stripped:
                        lines_out.append(line)  # Already proxied
                    else:
                        lines_out.append(proxy_wrap_url(stripped))
                elif stripped and not stripped.startswith("#"):
                    # Relative segment → make absolute then proxy-wrap
                    abs_url = urllib.parse.urljoin(upstream_base, stripped)
                    lines_out.append(proxy_wrap_url(abs_url))
                else:
                    lines_out.append(line)
            data = "\n".join(lines_out).encode("utf-8")
            self.send_response(status_code)
            self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(data)
            return

        # Binary segments: stream directly
        self.send_response(status_code)
        if content_type:
            self.send_header("Content-Type", content_type)

        content_len = upstream_resp.headers.get("Content-Length")
        if content_len:
            self.send_header("Content-Length", content_len)

        content_range = upstream_resp.headers.get("Content-Range")
        if content_range:
            self.send_header("Content-Range", content_range)

        self.send_cors_headers()
        self.end_headers()

        while True:
            chunk = upstream_resp.read(65536)
            if not chunk:
                break
            try:
                self.wfile.write(chunk)
            except Exception:
                break


def run():
    os.chdir(BASE_DIR)
    print("[INIT] AnyFilm Live TV Server v2 starting...")
    print("[INIT] Fetching live token...")
    get_dynamic_token(force_refresh=True)
    get_channels()

    class ThreadedServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
        daemon_threads = True
        allow_reuse_address = True

    httpd = ThreadedServer(("", PORT), AnyFilmHandler)
    print(f"\n=======================================================")
    print(f" AnyFilm Live TV Server v2 Running!")
    print(f" Channel List TTL: 5m | Token TTL: 1m (Auto-Refetch)")
    print(f" Main Portal:  http://localhost:{PORT}")
    print(f" Embed Player: http://localhost:{PORT}/embed?id=CHANNEL_ID")
    print(f"=======================================================\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        httpd.shutdown()


if __name__ == "__main__":
    run()
