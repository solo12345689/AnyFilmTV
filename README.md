# AnyFilm Live TV - India DRM Web Player

A modern, responsive IPTV web application for playing **India Geo-Locked Live Channels** with native **W3C ClearKey DRM decryption** powered by Google Shaka Player.

---

## 🚀 Quick Start

Run the server with Python:

```bash
python server.py
```

Then open your browser:
- **Main IPTV Web Portal:** [http://localhost:8080](http://localhost:8080)
- **Standalone Embed Player (iFrame Demo):** [http://localhost:8080/embed?id=1132](http://localhost:8080/embed?id=1132)
- **Channels API Endpoint:** [http://localhost:8080/api/channels](http://localhost:8080/api/channels)

---

## 🌟 Key Features

1. **Native ClearKey DRM Support (W3C EME):**
   - Automatically extracts hex `Key ID : Key` pairs from playlist `#KODIPROP` tags.
   - Configures Google Shaka Player's `clearKeys` engine to decrypt MPEG-DASH audio & video tracks in hardware/browser CDM.
   - Zero transcoding, zero video quality loss.

2. **Built-in CORS & Akamai Token Proxy (`/proxy`):**
   - Resolves browser CORS restrictions (`Access-Control-Allow-Origin: *`).
   - Automatically attaches required `User-Agent: PlayTV/7.1.5...` and `Cookie: __hdnea__=...` headers to upstream Akamai CDN requests.
   - Supports HTTP `Range` requests for live buffer seeking.

3. **1,200+ Live Indian Channels:**
   - **Entertainment:** Star Plus HD, Colors HD, Zee TV, Sony SAB, Star Bharat, etc.
   - **Movies:** Star Gold HD, Colors Cineplex, Zee Cinema, etc.
   - **Sports:** Sports18 1 HD, Sports18 Khel, etc.
   - **News:** Aaj Tak, India TV, NDTV India, ABP News, etc.
   - **Kids:** Nick HD+, Cartoon Network, Pogo, Sonic, etc.
   - **Infotainment & Music:** History TV18 HD, Discovery, MTV, etc.

4. **Ready-to-Use `<iframe>` Embed Codes:**
   - Click the **"Embed / iFrame"** button on any channel to generate ready-to-copy HTML code:
     ```html
     <iframe src="http://localhost:8080/embed?id=1132" width="100%" height="480" frameborder="0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
     ```
   - Embeds anywhere without requiring external viewers to configure a proxy.

5. **Stream Diagnostics HUD:**
   - Real-time display of active resolution, bitrate, buffer health, DRM system, and Key ID.

6. **Keyboard Controls:**
   - `Space`: Play / Pause
   - `F`: Toggle Fullscreen
   - `M`: Mute / Unmute
