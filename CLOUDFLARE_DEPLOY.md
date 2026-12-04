# 🚀 Cloudflare Pages Free Deployment Guide for AnyFilm TV

This project is 100% ready for **Cloudflare Pages** deployment.

---

## ⚡ Method 1: Direct Upload (Drag & Drop — No Git Required)

1. Go to [dash.cloudflare.com](https://dash.cloudflare.com) and log into your free account.
2. In the left sidebar, click **Workers & Pages** &rarr; **Pages**.
3. Click **Create a project** &rarr; **Upload assets** (Direct Upload).
4. Enter your project name: `anyfilmtv`.
5. Drag and drop this folder (`AnyFilm TV`) containing:
   - `index.html`
   - `app.js`
   - `styles.css`
   - `embed.html`
   - `docs.html`
   - `channels.json`
   - `_headers`
   - `functions/` folder
6. Click **Deploy site**.
7. Cloudflare will give you your free live URL: `https://anyfilmtv.pages.dev`!

---

## ⚡ Method 2: Connect via GitHub (Auto-Deploy on Git Push)

1. Push this folder to a GitHub repository.
2. In Cloudflare Pages, select **Connect to Git** &rarr; pick your repository.
3. Build Settings:
   - **Framework preset:** None
   - **Build command:** (leave empty)
   - **Build output directory:** `/` (or leave empty)
4. Click **Save and Deploy**.

---

## 🛠 Included Cloudflare Architecture

- **`_headers`**: Automatic global CORS (`Access-Control-Allow-Origin: *`) across all files and streams.
- **`channels.json`**: Pre-indexed channel list cached globally across Cloudflare's 300+ edge datacenters (15ms load time).
- **`functions/api/channels.js`**: Edge API for `/api/channels`.
- **`functions/api/token.js`**: Real-time token generator edge function.
- **`functions/api/keys.js`**: ClearKey DRM key resolver edge function.
- **`functions/proxy.js`**: Lightweight edge manifest rewriter.
