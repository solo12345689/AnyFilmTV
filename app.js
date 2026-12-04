// AnyFilm Live TV Web App v2 - Clean Live Cinema Player

// ── Anti-debugging ────────────────────────────────────────────────────────
(function() {
  document.addEventListener('contextmenu', function(e) { e.preventDefault(); return false; }, true);
  document.addEventListener('keydown', function(e) {
    if (e.keyCode === 123) { e.preventDefault(); return false; }
    if (e.ctrlKey && e.shiftKey && [73, 74, 67].includes(e.keyCode)) { e.preventDefault(); return false; }
    if (e.ctrlKey && e.keyCode === 85) { e.preventDefault(); return false; }
    if (e.ctrlKey && e.keyCode === 83) { e.preventDefault(); return false; }
  }, true);
  try {
    var _noop = function() {};
    console.log = _noop;
    console.warn = _noop;
    console.info = _noop;
    console.debug = _noop;
    console.dir = _noop;
    console.table = _noop;
  } catch (_) {}

  // Detect DevTools even when opened via 3-dot menu -> More Tools -> Developer Tools
  var _killPlayback = function() {
    try {
      var v = document.getElementById('video-player');
      if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
      if (typeof player !== 'undefined' && player) player.unload().catch(function(){});
      if (typeof hlsPlayer !== 'undefined' && hlsPlayer) { hlsPlayer.destroy(); hlsPlayer = null; }
      document.body.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#0a0a0a;color:#fff;font-family:sans-serif;text-align:center;padding:24px;"><div><div style="font-size:20px;font-weight:800;color:#e50914;margin-bottom:8px;">Debugging Blocked</div><div style="font-size:13px;color:#888;">Please close Developer Tools and reload the page.</div></div></div>';
    } catch (_) {}
  };

  setInterval(function() {
    var t0 = performance.now();
    try { (function(){}).constructor('debugger')(); } catch (_) {}
    if (performance.now() - t0 > 120) {
      _killPlayback();
      return;
    }
    var isDesktop = window.innerWidth > 768 && !('ontouchstart' in window);
    if (isDesktop && ((window.outerWidth - window.innerWidth > 180) || (window.outerHeight - window.innerHeight > 180))) {
      _killPlayback();
    }
  }, 1000);
})();

let player = null;
let hlsPlayer = null;
let videoElement = null;
let playerWrapper = null;
let allChannels = [];
let filteredChannels = [];
let currentChannel = null;
let currentCategory = (() => {
  try {
    return localStorage.getItem("anyfilm_last_category") || "Kids";
  } catch (_) {
    return "Kids";
  }
})();
let statsInterval = null;
let idleTimeout = null;
let retryTimeout = null;
let stuckWatchdog = null;
let lastPlayheadPosition = -1;
let consecutiveStuckCount = 0;
let channelsFetchPromise = null;
let channelStreamCookie = ""; // Per-channel auth cookie from stream resolver (module-level for shared access)
let playerHasDrmConfig = false;

const FALLBACK_LOGO = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='8' fill='%23191c24'/%3E%3Cpath d='M14 17h20v14H14z' fill='none' stroke='%23888' stroke-width='2'/%3E%3Cpath d='M20 35l4-4 4 4' stroke='%23888' stroke-width='2'/%3E%3Ccircle cx='24' cy='24' r='3' fill='%23e50914'/%3E%3C/svg%3E";

// Synchronously load cached channel names and logos (0ms instant render)
function loadCachedChannelsSync() {
  try {
    const raw = localStorage.getItem("anyfilm_channels_meta_cache");
    if (!raw) return false;
    const cached = JSON.parse(raw);
    if (Array.isArray(cached) && cached.length > 0) {
      allChannels = cached.map(c => ({
        id: c.id,
        name: c.name,
        logo: c.logo || FALLBACK_LOGO,
        group: c.group || "General",
      }));

      const countEl = document.getElementById("channel-count-text");
      if (countEl) countEl.textContent = `${allChannels.length} Channels`;

      buildCategoryBar();
      filterAndRenderChannels(false);
      renderGenreShortcuts();
      renderCuratedShelves();
      return true;
    }
  } catch (err) {
    console.warn("Cached channel metadata parse error:", err);
  }
  return false;
}

// Create and configure a fresh Shaka Player instance attached to videoElement
async function createShakaPlayer() {
  playerHasDrmConfig = false;
  player = new shaka.Player();
  await player.attach(videoElement);

  player.addEventListener("error", onPlayerError);
  player.addEventListener("buffering", onBuffering);
  player.addEventListener("adaptation", onTrackAdaptation);

  // Request filter: Injects the channel-specific auth cookie into CDN requests.
  // For proxy channels (livetgtv), routes through our own /api/proxy to avoid CORS.
  player.getNetworkingEngine().registerRequestFilter((type, request) => {
    try {
      const url = request.uris[0];
      if (!url) return;

      const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
      if (isLocal) {
        // Handle root segment URLs accidentally resolved against localhost root
        if (
          url.includes("localhost:8080/") &&
          !url.includes("/proxy") &&
          !url.includes("/api") &&
          (url.includes(".dash") || url.includes(".m4s") || url.includes(".ts")) &&
          currentChannel
        ) {
          const filename = url.split("/").pop();
          const baseUrl = currentChannel._streamUrl || currentChannel.url || "";
          const cdnBase = baseUrl.substring(0, baseUrl.lastIndexOf("/"));
          const fullCdnUrl = `${cdnBase}/dash/${filename}`;
          request.uris[0] = `/proxy?url=${encodeURIComponent(fullCdnUrl)}`;
          return;
        }

        // Intercept external (non-localhost) URLs
        if (
          !url.includes("localhost:") &&
          !url.includes("127.0.0.1:") &&
          (url.startsWith("http://") || url.startsWith("https://"))
        ) {
          request.uris[0] = `/proxy?url=${encodeURIComponent(url)}`;
        }
      } else {
        // === DEPLOYED MODE ===
        // Skip URLs already going through our proxy (avoid double-proxying)
        if (url.includes("/api/proxy?")) return;

        // Route livetgtv proxy & HTTP JP relay URLs through our own /api/proxy to avoid CORS/Mixed-Content
        if (url.includes("livetgtv.lovable.app/api/") || url.includes("103.255.250.188") || url.includes("103-255-250-188.sslip.io")) {
          request.uris[0] = `/api/proxy?url=${encodeURIComponent(url)}`;
          return;
        }

        // Direct CDN stream — inject channel-specific cookie ONLY for Jio CDN URLs
        if (channelStreamCookie && url.includes("jiotvpllive.cdn.jio.com") &&
            (type === shaka.net.NetworkingEngine.RequestType.MANIFEST || type === shaka.net.NetworkingEngine.RequestType.SEGMENT)) {
          if (!url.includes("__hdnea__=")) {
            const cookie = channelStreamCookie.replace("__hdnea__=", "");
            const delim = url.includes("?") ? "&" : "?";
            request.uris[0] = `${url}${delim}__hdnea__=${cookie}`;
          }
        }
      }
    } catch (filterErr) {
      console.warn("[FILTER] Error in request filter:", filterErr);
    }
  });

  // Fast-start Live broadcast configuration (quick startup, smooth ABR)
  player.configure({
    streaming: {
      rebufferingGoal: 0.5,       // Start playback as soon as 0.5s is buffered
      bufferingGoal: 6,           // Maintain 6s forward buffer for smooth live playback
      bufferBehind: 15,           // Prune back buffer after 15s
      lowLatencyMode: false,
      safeSeekOffset: 2,          // 2s behind live edge for fast startup
      stallEnabled: true,
      stallThreshold: 2.0,
      stallSkip: 0.5,
      inaccurateManifestTolerance: 0.5,
      retryParameters: {
        maxAttempts: 5,
        baseDelay: 400,
        backoffFactor: 1.5,
        fuzzFactor: 0.2,
        timeout: 10000
      }
    },
    manifest: {
      dash: {
        autoCorrectDrift: true,
        ignoreDrmInfo: false,
      },
      retryParameters: {
        maxAttempts: 5,
        baseDelay: 400,
        backoffFactor: 1.5,
        timeout: 10000
      }
    },
    abr: {
      enabled: true,
      defaultBandwidthEstimate: 1200000,
      switchInterval: 3
    }
  });
}

// Initialize Shaka Player
async function initPlayer() {
  shaka.polyfill.installAll();

  if (!shaka.Player.isBrowserSupported()) {
    console.error("Browser does not support EME/DASH playback!");
    return;
  }

  videoElement = document.getElementById("video-player");
  playerWrapper = document.getElementById("player-wrapper");

  await createShakaPlayer();

  bindCustomPlayerControls();
  console.log("[OK] AnyFilm Player Initialized.");
}

function bindCustomPlayerControls() {
  const playBtn = document.getElementById("play-pause-btn");
  const playIcon = document.getElementById("play-icon");
  const pauseIcon = document.getElementById("pause-icon");
  const muteBtn = document.getElementById("mute-btn");
  const volSlider = document.getElementById("volume-slider");
  const volHighIcon = document.getElementById("volume-high-icon");
  const volMuteIcon = document.getElementById("volume-mute-icon");
  const liveSyncBtn = document.getElementById("live-sync-btn");
  const fullscreenBtn = document.getElementById("fullscreen-btn");
  const pipBtn = document.getElementById("pip-btn");
  const audioSelect = document.getElementById("audio-select");
  const qualitySelect = document.getElementById("quality-select");

  const togglePlay = () => {
    if (videoElement.paused) {
      videoElement.play();
      showSplash(true);
    } else {
      videoElement.pause();
      showSplash(false);
    }
  };

  playBtn.onclick = (e) => { e.stopPropagation(); togglePlay(); };

  playerWrapper.onclick = (e) => {
    if (e.target.closest(".player-bottom-bar")) return;
    togglePlay();
  };

  playerWrapper.ondblclick = (e) => {
    e.preventDefault();
    toggleFullscreen();
  };

  videoElement.addEventListener("play", () => {
    playIcon.style.display = "none";
    pauseIcon.style.display = "block";
    setDiagStatus("● LIVE BROADCAST", "#00e676");
    if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }
  });

  videoElement.addEventListener("playing", () => {
    setPlayerSpinner(false);
  });

  videoElement.addEventListener("timeupdate", () => {
    if (!videoElement.paused && videoElement.readyState >= 3) {
      setPlayerSpinner(false);
    }
  });

  videoElement.addEventListener("pause", () => {
    playIcon.style.display = "block";
    pauseIcon.style.display = "none";
    setDiagStatus("Paused", "#8b949e");
  });

  videoElement.addEventListener("stalled", () => {
    setDiagStatus("Buffering...", "#ffb74d");
    setPlayerSpinner(true);
  });

  videoElement.addEventListener("waiting", () => {
    setDiagStatus("Buffering...", "#ffb74d");
    setPlayerSpinner(true);
  });

  volSlider.oninput = (e) => {
    e.stopPropagation();
    videoElement.volume = parseFloat(volSlider.value);
    videoElement.muted = (videoElement.volume === 0);
    updateVolumeIcons();
  };

  muteBtn.onclick = (e) => {
    e.stopPropagation();
    videoElement.muted = !videoElement.muted;
    if (!videoElement.muted && videoElement.volume === 0) {
      videoElement.volume = 0.5;
      volSlider.value = 0.5;
    }
    updateVolumeIcons();
  };

  function updateVolumeIcons() {
    if (!videoElement) return;
    if (videoElement.muted || videoElement.volume === 0) {
      if (volHighIcon) volHighIcon.style.display = "none";
      if (volMuteIcon) volMuteIcon.style.display = "block";
    } else {
      if (volHighIcon) volHighIcon.style.display = "block";
      if (volMuteIcon) volMuteIcon.style.display = "none";
      if (volSlider) volSlider.value = videoElement.volume;
    }
  }

  videoElement.addEventListener("volumechange", updateVolumeIcons);
  updateVolumeIcons();

  liveSyncBtn.onclick = (e) => {
    e.stopPropagation();
    try {
      const seekRange = player.seekRange();
      if (seekRange && seekRange.end) {
        videoElement.currentTime = seekRange.end - 2;
        videoElement.play();
      }
    } catch (_) {}
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      playerWrapper.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  fullscreenBtn.onclick = (e) => { e.stopPropagation(); toggleFullscreen(); };

  pipBtn.onclick = (e) => {
    e.stopPropagation();
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else if (document.pictureInPictureEnabled) {
      configureLiveMediaSession();
      videoElement.requestPictureInPicture().catch(() => {});
    }
  };

  videoElement.addEventListener("enterpictureinpicture", () => {
    configureLiveMediaSession();
  });

  audioSelect.onchange = (e) => {
    e.stopPropagation();
    const lang = audioSelect.value;
    if (lang === "auto") {
      const tracks = player.getVariantTracks();
      if (tracks.length > 0) player.selectVariantTrack(tracks[0], false);
    } else {
      player.selectAudioLanguage(lang);
    }
  };

  qualitySelect.onchange = (e) => {
    e.stopPropagation();
    const val = qualitySelect.value;
    if (val === "auto") {
      player.configure({ abr: { enabled: true } });
    } else {
      player.configure({ abr: { enabled: false } });
      const height = parseInt(val, 10);
      const tracks = player.getVariantTracks().filter(t => t.height === height);
      if (tracks.length > 0) player.selectVariantTrack(tracks[0], true);
    }
  };

  playerWrapper.onmousemove = resetIdleTimer;
  playerWrapper.ontouchstart = resetIdleTimer;
}

function setDiagStatus(text, color) {
  const el = document.getElementById("diag-status");
  if (el) { el.textContent = text; el.style.color = color || "#aaa"; }
}

function resetIdleTimer() {
  playerWrapper.classList.remove("idle");
  if (idleTimeout) clearTimeout(idleTimeout);
  idleTimeout = setTimeout(() => {
    if (!videoElement.paused) playerWrapper.classList.add("idle");
  }, 3000);
}

function showSplash(isPlay) {
  const splash = document.getElementById("center-splash");
  const splashIcon = document.getElementById("splash-icon");
  if (!splash) return;
  if (isPlay) {
    splashIcon.innerHTML = `<polygon points="5 3 19 12 5 21 5 3"></polygon>`;
  } else {
    splashIcon.innerHTML = `<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>`;
  }
  splash.classList.add("animate");
  setTimeout(() => splash.classList.remove("animate"), 400);
}

function setPlayerSpinner(visible) {
  const spinner = document.getElementById("video-spinner");
  if (spinner) spinner.style.display = visible ? "block" : "none";
}

function setPlayerDownOverlay(visible) {
  const el = document.getElementById("player-down-overlay");
  if (el) el.style.display = visible ? "flex" : "none";
  if (playerWrapper) playerWrapper.classList.toggle("is-down", visible);
}

// Configure Media Session API for PiP and media controls
// Module-level so both bindCustomPlayerControls and playChannel can call it
function configureLiveMediaSession() {
  if ("mediaSession" in navigator && currentChannel) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentChannel.name,
        artist: "AnyFilm Live TV",
        album: currentChannel.group || "Live TV",
        artwork: [
          { src: currentChannel.logo || "/logo.png", sizes: "512x512", type: "image/png" }
        ]
      });
      navigator.mediaSession.setPositionState({
        duration: Infinity,
        playbackRate: 1.0,
        position: 0.0
      });
      navigator.mediaSession.setActionHandler("seekbackward", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
      navigator.mediaSession.setActionHandler("seekto", null);
    } catch (_) {}
  }
}

function onBuffering(e) {
  setPlayerSpinner(e.buffering);
}

function isStreamForbiddenOrOffline(err) {
  if (!err) return false;
  if (err.code === 0) return true;
  if (err.code === 1002 && Array.isArray(err.data) && [403, 404, 410, 450].includes(err.data[1])) {
    return true;
  }
  return String(err.message || "").includes("403");
}

function onPlayerError(event) {
  const err = event.detail;
  console.error("Shaka Error:", err.code, err.message, err.data);

  if (isStreamForbiddenOrOffline(err)) {
    setPlayerSpinner(false);
    setDiagStatus("Stream offline", "#ff5252");
    setPlayerDownOverlay(true);
    return;
  }

  if (err.code === 4012) {
    // Broadcaster key rotated - fetch fresh keys from server then retry
    setDiagStatus("⚠️ Key Rotated — Fetching new keys...", "#ffb74d");
    if (currentChannel) {
      retryTimeout = setTimeout(() => refreshKeysAndReload(), 2000);
    }
    return;
  }

  if (err.code === 1001 || err.code === 1002 || err.code === 1003) {
    // Network error — auto-retry after delay
    setDiagStatus(`Network error — Retrying in 5s...`, "#ffb74d");
    if (currentChannel) {
      retryTimeout = setTimeout(() => reloadCurrentChannel(), 5000);
    }
    return;
  }

  setDiagStatus(`Error: Shaka ${err.code}`, "#ff5252");
}

async function reloadCurrentChannel() {
  if (!currentChannel) return;
  console.log("[RETRY] Reloading channel:", currentChannel.name);
  setPlayerSpinner(true);
  setDiagStatus("Reconnecting...", "#00d2ff");
  try {
    await playChannel(currentChannel, true);
  } catch (e) {
    setPlayerSpinner(false);
    setDiagStatus("Stream offline", "#ff5252");
  }
}

async function refreshKeysAndReload() {
  if (!currentChannel) return;
  console.log("[KEY REFRESH] Re-resolving stream for:", currentChannel.name);
  setPlayerSpinner(true);
  setDiagStatus("Fetching fresh stream...", "#ffb74d");
  try {
    // playChannel will re-resolve the stream with fresh URL + keys
    await playChannel(currentChannel, true);
  } catch (e) {
    setPlayerSpinner(false);
    setDiagStatus("Key refresh failed", "#ff5252");
  }
}

function onTrackAdaptation() {
  updateTrackDropdowns();
}

function updateTrackDropdowns() {
  if (!player) return;
  try {
    const tracks = player.getVariantTracks();
    const audioSelect = document.getElementById("audio-select");
    const qualitySelect = document.getElementById("quality-select");

    const languages = [...new Set(tracks.map(t => t.language).filter(Boolean))];
    const curAudioVal = audioSelect.value;
    audioSelect.innerHTML = `<option value="auto">Audio: Auto</option>`;
    languages.forEach(lang => {
      const opt = document.createElement("option");
      opt.value = lang;
      opt.textContent = `Audio: ${lang.toUpperCase()}`;
      if (lang === curAudioVal) opt.selected = true;
      audioSelect.appendChild(opt);
    });

    const heights = [...new Set(tracks.map(t => t.height).filter(Boolean))].sort((a, b) => b - a);
    const curQualityVal = qualitySelect.value;
    qualitySelect.innerHTML = `<option value="auto">Quality: Auto (ABR)</option>`;
    heights.forEach(h => {
      const opt = document.createElement("option");
      opt.value = h.toString();
      opt.textContent = `${h}p`;
      if (h.toString() === curQualityVal) opt.selected = true;
      qualitySelect.appendChild(opt);
    });
  } catch (_) {}
}

async function loadChannels() {
  const countEl = document.getElementById("channel-count-text");
  const hadCache = allChannels && allChannels.length > 0;

  if (!hadCache && countEl) {
    countEl.textContent = "Loading channels...";
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const res = await fetch("/api/channels", { signal: controller.signal })
      .catch(() => fetch("/channels.json"));
    clearTimeout(timeout);

    const freshChannels = await res.json();

    if (Array.isArray(freshChannels) && freshChannels.length > 0) {
      allChannels = freshChannels;
      if (countEl) countEl.textContent = `${allChannels.length} Channels`;

      // Cache display metadata
      const safeMetaCache = freshChannels.slice(0, 2200).map(c => ({
        id: c.id,
        name: c.name,
        logo: c.logo || "",
        group: c.group || "General",
      }));

      try {
        localStorage.setItem("anyfilm_channels_meta_cache", JSON.stringify(safeMetaCache));
      } catch (quotaErr) {}

      // Render categories and update UI smoothly (browse-first: wait for user click to play)
      buildCategoryBar();
      filterAndRenderChannels(false);
      renderGenreShortcuts();
      renderCuratedShelves();

      // If opened directly on /watch/{id}, auto-open and play that channel
      const watchMatch = window.location.pathname.match(/^\/watch\/([^/?]+)/);
      if (watchMatch && !currentChannel) {
        const watchId = decodeURIComponent(watchMatch[1]);
        const targetCh = allChannels.find(c => c.id === watchId || c.id === `jo-${watchId}`);
        if (targetCh) {
          playChannel(targetCh, false, true);
        }
      }
    }
  } catch (err) {
    console.error("Failed to fetch fresh channels:", err);
    if (!hadCache && countEl) {
      countEl.textContent = "Error loading channels";
    }
  }
}

function renderShowcase(category) {
  const container = document.getElementById("showcase-grid");
  const titleEl = document.getElementById("showcase-cat-name");
  const countEl = document.getElementById("showcase-count-text");
  if (!container) return;

  const catName = category || "Entertainment";
  if (titleEl) titleEl.textContent = catName;

  // Filter channels matching category, exclude currentChannel
  let pool = allChannels.filter(c => {
    const isSameCat = (c.group || "").toLowerCase() === catName.toLowerCase();
    const isNotCurrent = !currentChannel || c.id !== currentChannel.id;
    return isSameCat && isNotCurrent;
  });

  // If pool is small, supplement with top channels from other categories
  if (pool.length < 6) {
    const extras = allChannels.filter(c => (!currentChannel || c.id !== currentChannel.id) && !pool.includes(c));
    pool = [...pool, ...extras];
  }

  // Sort: HD channels first, then alphabetical
  pool.sort((a, b) => {
    const aHd = /HD|4K|FHD/i.test(a.name) ? 1 : 0;
    const bHd = /HD|4K|FHD/i.test(b.name) ? 1 : 0;
    return bHd - aHd;
  });

  const displayList = pool.slice(0, 24);
  if (countEl) countEl.textContent = `${pool.length} live channels`;

  container.innerHTML = "";
  displayList.forEach(ch => {
    const isHd = /HD|4K|FHD/i.test(ch.name);
    const logoUrl = ch.logo || FALLBACK_LOGO;

    const card = document.createElement("div");
    card.className = "showcase-card";
    card.innerHTML = `
      <div class="showcase-card-top">
        <div class="showcase-logo-wrap">
          <img class="showcase-logo" src="${logoUrl}" alt="${ch.name}" loading="lazy"
               onerror="this.src=FALLBACK_LOGO" />
        </div>
        <div class="showcase-play-btn" title="Watch Now">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <polygon points="5 3 19 12 5 21 5 3"></polygon>
          </svg>
        </div>
      </div>
      <div class="showcase-card-name" title="${ch.name}">${ch.name}</div>
      <div class="showcase-card-meta">
        ${isHd ? '<span class="card-hd-badge">HD</span>' : ''}
        <span class="showcase-card-group">${ch.group || "Live"}</span>
      </div>
    `;

    card.onclick = () => {
      videoElement.play().catch(() => {});
      playChannel(ch);
      document.getElementById("player-wrapper")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    container.appendChild(card);
  });
}

function renderGenreShortcuts() {
  const grid = document.getElementById("genre-grid");
  if (!grid) return;

  const counts = {};
  allChannels.forEach(c => {
    const g = c.group || "General";
    counts[g] = (counts[g] || 0) + 1;
  });

  const PRIORITY = ["Entertainment", "Sports", "Kids", "Movies", "News", "Music", "Infotainment", "Devotional"];
  const sortedGenres = [
    ...PRIORITY.filter(g => counts[g]),
    ...Object.keys(counts).filter(g => !PRIORITY.includes(g)).sort((a, b) => counts[b] - counts[a])
  ].slice(0, 8);

  grid.innerHTML = "";
  sortedGenres.forEach(genre => {
    const tile = document.createElement("div");
    tile.className = "genre-tile";
    tile.innerHTML = `
      <span class="genre-tile-name">${genre}</span>
      <span class="genre-tile-count">${counts[genre] || 0}</span>
    `;

    tile.onclick = () => {
      currentCategory = genre;
      document.querySelectorAll(".cat-chip").forEach(chip => {
        chip.classList.toggle("active", chip.textContent.trim().toLowerCase() === genre.toLowerCase());
      });
      filterAndRenderChannels();
      renderShowcase(genre);
    };

    grid.appendChild(tile);
  });
}

function renderCuratedShelves() {
  const container = document.getElementById("curated-shelves-container");
  if (!container || !allChannels.length) return;

  const SHELF_DEFS = [
    { title: "Live Sports & Tournaments", cat: "Sports", icon: "⚽", color: "#00d2ff" },
    { title: "Blockbuster Movies & Cinema", cat: "Movies", icon: "🎬", color: "#e50914" },
    { title: "Kids, Cartoons & Anime", cat: "Kids", icon: "🧸", color: "#ff4081" },
    { title: "24/7 Breaking News & Live Updates", cat: "News", icon: "📰", color: "#00e676" },
    { title: "Prime Entertainment & Serials", cat: "Entertainment", icon: "📺", color: "#9c27b0" },
    { title: "Music Hits & Non-Stop Beats", cat: "Music", icon: "🎵", color: "#ffab00" }
  ];

  container.innerHTML = "";

  SHELF_DEFS.forEach(shelf => {
    let channels = allChannels.filter(c => (c.group || "").toLowerCase().includes(shelf.cat.toLowerCase()));
    if (!channels.length) return;

    // Prioritize HD channels
    channels.sort((a, b) => {
      const aHd = /HD|4K|FHD/i.test(a.name) ? 1 : 0;
      const bHd = /HD|4K|FHD/i.test(b.name) ? 1 : 0;
      return bHd - aHd;
    });

    const displayChannels = channels.slice(0, 24);

    const shelfSection = document.createElement("section");
    shelfSection.className = "channel-shelf";

    const header = document.createElement("div");
    header.className = "shelf-header";
    header.innerHTML = `
      <div class="shelf-title-wrap">
        <span class="shelf-glow-dot" style="background: ${shelf.color}; box-shadow: 0 0 10px ${shelf.color};"></span>
        <h3 class="shelf-title">${shelf.icon} ${shelf.title}</h3>
      </div>
      <span class="shelf-badge">${channels.length} Channels</span>
    `;

    const scrollRow = document.createElement("div");
    scrollRow.className = "shelf-scroll";

    // Enable horizontal mouse wheel scroll
    scrollRow.addEventListener("wheel", (e) => {
      if (e.deltaY !== 0) {
        e.preventDefault();
        scrollRow.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    displayChannels.forEach(ch => {
      const isHd = /HD|4K|FHD/i.test(ch.name);
      const logoUrl = ch.logo || FALLBACK_LOGO;

      const card = document.createElement("div");
      card.className = "shelf-card";
      card.innerHTML = `
        <div class="showcase-card-top">
          <div class="showcase-logo-wrap">
            <img class="showcase-logo" src="${logoUrl}" alt="${ch.name}" loading="lazy"
                 onerror="this.src=FALLBACK_LOGO" />
          </div>
          <div class="showcase-play-btn" title="Watch Now">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
          </div>
        </div>
        <div class="showcase-card-name" title="${ch.name}">${ch.name}</div>
        <div class="showcase-card-meta">
          ${isHd ? '<span class="card-hd-badge">HD</span>' : ''}
          <span class="showcase-card-group">${ch.group || "Live"}</span>
        </div>
      `;

      card.onclick = () => {
        videoElement.play().catch(() => {});
        playChannel(ch);
        document.getElementById("player-wrapper")?.scrollIntoView({ behavior: "smooth", block: "start" });
      };

      scrollRow.appendChild(card);
    });

    shelfSection.appendChild(header);
    shelfSection.appendChild(scrollRow);
    container.appendChild(shelfSection);
  });
}

function buildCategoryBar() {
  const container = document.getElementById("categories-bar");
  container.innerHTML = "";

  // Enable horizontal mouse wheel scroll
  if (!container._hasWheel) {
    container._hasWheel = true;
    container.addEventListener("wheel", (e) => {
      if (e.deltaY !== 0) {
        e.preventDefault();
        container.scrollLeft += e.deltaY;
      }
    }, { passive: false });
  }

  // Priority order for categories (no "All" chip, "JP" first at the start)
  const PRIORITY = ["JP", "Entertainment", "Sports", "Kids", "Movies", "News", "Music"];
  const allGroups = [...new Set(allChannels.map(c => c.group).filter(g => g && g.toLowerCase() !== "all"))];
  const sorted = [
    ...PRIORITY.filter(g => allGroups.includes(g)),
    ...allGroups.filter(g => !PRIORITY.includes(g)).sort()
  ];
  if (sorted.length > 0 && !sorted.includes(currentCategory)) {
    currentCategory = sorted.includes("Kids") ? "Kids" : sorted[0];
  }

  sorted.forEach(group => {
    const chip = document.createElement("button");
    chip.className = `cat-chip ${group === currentCategory ? "active" : ""}`;
    chip.textContent = group;
    chip.onclick = () => {
      currentCategory = group;
      try { localStorage.setItem("anyfilm_last_category", group); } catch (_) {}
      document.querySelectorAll(".cat-chip").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      filterAndRenderChannels();
    };
    container.appendChild(chip);
  });
}

let renderedBatchCount = 0;
const BATCH_SIZE = 100;
const SCROLL_BATCH = 60;
let listScrollAttached = false;

function renderNextBatch() {
  const listContainer = document.getElementById("channel-list");
  if (!listContainer) return;

  const start = renderedBatchCount;
  const end = Math.min(start + (start === 0 ? BATCH_SIZE : SCROLL_BATCH), filteredChannels.length);
  if (start >= end) return;

  const fragment = document.createDocumentFragment();

  for (let i = start; i < end; i++) {
    const channel = filteredChannels[i];
    const isCurrent = currentChannel && currentChannel.id === channel.id;
    const isHd = /HD|4K|FHD/i.test(channel.name);
    const logoUrl = channel.logo || FALLBACK_LOGO;

    const card = document.createElement("div");
    card.className = `channel-card ${isCurrent ? "active" : ""}`;
    card.id = `channel-card-${channel.id}`;

    card.innerHTML = `
      <div class="card-logo-wrap">
        <img class="card-logo" src="${logoUrl}" alt="${channel.name}" loading="lazy" decoding="async"
             onerror="this.src=FALLBACK_LOGO" />
      </div>
      <div class="card-info">
        <div class="card-title-row">
          <span class="card-name" title="${channel.name}">${channel.name}</span>
          ${isHd ? '<span class="card-hd-badge">HD</span>' : ''}
        </div>
        <div class="card-sub">
          <span class="card-group-tag">${channel.group || "Live"}</span>
        </div>
      </div>
      <div class="card-now-playing ${isCurrent ? "visible" : ""}">
        <span class="eq-bar bar-1"></span>
        <span class="eq-bar bar-2"></span>
        <span class="eq-bar bar-3"></span>
      </div>
    `;

    card.onclick = () => {
      if (videoElement) {
        const sliderEl = document.getElementById("volume-slider");
        const v = sliderEl ? parseFloat(sliderEl.value) : 1;
        videoElement.volume = Number.isFinite(v) && v > 0 ? v : 1;
        videoElement.muted = false;
        videoElement.play().catch(() => {});
      }
      playChannel(channel);
    };
    fragment.appendChild(card);
  }

  listContainer.appendChild(fragment);
  renderedBatchCount = end;
}

function filterAndRenderChannels(resetScroll = true) {
  const searchEl = document.getElementById("search-input");
  const clearBtn = document.getElementById("search-clear-btn");
  const searchInput = searchEl ? searchEl.value.trim().toLowerCase() : "";

  if (clearBtn && searchEl) {
    clearBtn.style.display = searchEl.value.length > 0 ? "flex" : "none";
  }

  filteredChannels = allChannels.filter(c => {
    const matchCat = currentCategory === "All" || (c.group || "").toLowerCase() === currentCategory.toLowerCase();
    const matchSearch = !searchInput || (c.name || "").toLowerCase().includes(searchInput);
    return matchCat && matchSearch;
  });

  const listContainer = document.getElementById("channel-list");
  if (!listContainer) return;
  listContainer.innerHTML = "";
  renderedBatchCount = 0;

  if (filteredChannels.length === 0) {
    listContainer.innerHTML = `<div class="empty-state">No channels match your search.</div>`;
    return;
  }

  renderNextBatch();
  if (resetScroll) listContainer.scrollTop = 0;

  if (!listScrollAttached) {
    listScrollAttached = true;
    listContainer.addEventListener("scroll", () => {
      if (listContainer.scrollTop + listContainer.clientHeight >= listContainer.scrollHeight - 350) {
        renderNextBatch();
      }
    }, { passive: true });
  }
}

function destroyHlsPlayer() {
  if (hlsPlayer) {
    try { hlsPlayer.destroy(); } catch (_) {}
    hlsPlayer = null;
  }
}

function exitPlayerMode(skipPushState = false) {
  setPlayerDownOverlay(false);
  const guideSec = document.getElementById("channel-guide-section");
  if (guideSec) guideSec.style.display = "none";
  destroyHlsPlayer();
  document.body.classList.remove("watching-mode");
  const appContainer = document.getElementById("app-container");
  if (appContainer) appContainer.classList.add("browse-mode");

  if (!skipPushState && window.location.pathname.startsWith("/watch/")) {
    history.pushState({}, "", "/");
  }

  if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }
  if (stuckWatchdog) { clearInterval(stuckWatchdog); stuckWatchdog = null; }
  if (statsInterval) { clearInterval(statsInterval); statsInterval = null; }

  currentChannel = null;
  document.querySelectorAll(".channel-card").forEach(c => {
    c.classList.remove("active");
    const eq = c.querySelector(".card-now-playing");
    if (eq) eq.classList.remove("visible");
  });

  if (videoElement) {
    try { videoElement.pause(); } catch (_) {}
  }
  if (player) {
    player.unload().catch(() => {});
  }
}

function formatGuideTime(sec) {
  if (!sec) return "";
  return new Date(sec * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

async function loadChannelGuide(channel) {
  const section = document.getElementById("channel-guide-section");
  const listEl = document.getElementById("channel-guide-list");
  const countEl = document.getElementById("channel-guide-count");
  if (!section || !listEl) return;

  const rawId = String(channel?.id || "");
  if (!/^(jo-)?\d+$/i.test(rawId)) {
    section.style.display = "none";
    listEl.innerHTML = "";
    return;
  }

  const numericId = rawId.replace(/^jo-/i, "");
  const nowSec = Math.floor(Date.now() / 1000);

  try {
    const offsets = [0, 1];
    const responses = await Promise.all(
      offsets.map(off =>
        fetch(`https://jiotv.data.cdn.jio.com/apis/v1.3/getepg/get?offset=${off}&channel_id=${encodeURIComponent(numericId)}`)
          .catch(() => null)
      )
    );

    const programs = [];
    const seenStarts = new Set();
    for (const res of responses) {
      if (!res || !res.ok) continue;
      const raw = await res.json();
      for (const item of (raw.epg || [])) {
        const startSec = Math.floor((item.startEpoch || 0) / 1000);
        if (seenStarts.has(startSec)) continue;
        seenStarts.add(startSec);
        programs.push({
          title: item.showname || "Programme",
          start: startSec,
          stop: Math.floor((item.endEpoch || 0) / 1000),
          category: item.showCategory || (item.showGenre && item.showGenre[0]) || "",
        });
      }
    }

    // Ignore if user switched to another channel while fetching
    if (!currentChannel || currentChannel.id !== channel.id) return;

    programs.sort((a, b) => a.start - b.start);
    const activeAndUpcoming = programs.filter(p => p.stop > nowSec).slice(0, 16);

    if (activeAndUpcoming.length === 0) {
      section.style.display = "none";
      listEl.innerHTML = "";
      return;
    }

    if (countEl) countEl.textContent = `${activeAndUpcoming.length} upcoming shows`;
    listEl.innerHTML = "";
    activeAndUpcoming.forEach(p => {
      const isNow = p.start <= nowSec && nowSec < p.stop;
      const card = document.createElement("div");
      card.className = `guide-card ${isNow ? "now-playing" : ""}`;
      card.innerHTML = `
        <div class="guide-card-top">
          <span class="guide-time">${formatGuideTime(p.start)} – ${formatGuideTime(p.stop)}</span>
          ${isNow ? '<span class="guide-now-badge">NOW</span>' : ''}
        </div>
        <div class="guide-title" title="${p.title.replace(/"/g, "&quot;")}">${p.title}</div>
        ${p.category ? `<div class="guide-meta">${p.category}</div>` : ''}
      `;
      listEl.appendChild(card);
    });
    section.style.display = "block";
  } catch (_) {
    section.style.display = "none";
  }
}

function buildStreamCandidates(streamData) {
  const candidates = [];
  const pushCandidate = (url, cookie, clearKeys) => {
    if (!url) return;
    candidates.push({ url, cookie: cookie || "", clearKeys: clearKeys || {} });
  };

  const primaryKeys = streamData.clearKeys || {};
  (streamData.urls || []).forEach(u => pushCandidate(u, streamData.cookie, primaryKeys));

  (streamData.backups || []).forEach(b => {
    let bKeys = b.clearKeys || {};
    if (Object.keys(bKeys).length === 0 && b.keyId && b.key) {
      bKeys = { [b.keyId]: b.key };
    }
    (b.urls || []).forEach(u => pushCandidate(u, b.cookie, bKeys));
  });

  // Prefer candidates that are NOT keyless CENC-encrypted MPDs
  const isKeylessCenc = (c) =>
    Object.keys(c.clearKeys).length === 0 &&
    (c.url.includes("cenc.mpd") || c.url.includes("/enc/"));

  return [
    ...candidates.filter(c => !isKeylessCenc(c)),
    ...candidates.filter(c => isKeylessCenc(c)),
  ];
}

async function playChannel(channel, isRetry = false, skipPushState = false) {
  if (!channel) return;
  if (retryTimeout) { clearTimeout(retryTimeout); retryTimeout = null; }

  // Switch from full-screen channel grid to player view & hide search bar
  document.body.classList.add("watching-mode");
  const appContainer = document.getElementById("app-container");
  if (appContainer) appContainer.classList.remove("browse-mode");

  if (!skipPushState) {
    const watchPath = `/watch/${encodeURIComponent(channel.id)}`;
    if (window.location.pathname !== watchPath) {
      history.pushState({ channelId: channel.id }, "", watchPath);
    }
  }

  currentChannel = channel;

  document.querySelectorAll(".channel-card").forEach(c => {
    c.classList.remove("active");
    const eq = c.querySelector(".card-now-playing");
    if (eq) eq.classList.remove("visible");
  });
  const activeCard = document.getElementById(`channel-card-${channel.id}`);
  if (activeCard) {
    activeCard.classList.add("active");
    const eq = activeCard.querySelector(".card-now-playing");
    if (eq) eq.classList.add("visible");
  }

  const titleEl = document.getElementById("playing-title");
  const logoEl = document.getElementById("playing-logo");
  const catEl = document.getElementById("playing-cat");
  if (titleEl) titleEl.textContent = channel.name;
  if (logoEl) logoEl.src = channel.logo || "";
  if (catEl) catEl.textContent = channel.group || "Live";
  renderShowcase(channel.group);
  loadChannelGuide(channel);

  if (!player) return;

  setPlayerDownOverlay(false);
  setPlayerSpinner(true);
  setDiagStatus("Resolving stream...", "#00d2ff");

  try {
    // === Dynamic stream resolution ===
    // Call /api/stream to get fresh URL, cookie, and DRM keys from upstream
    const streamResp = await fetch(`/api/stream?id=${encodeURIComponent(channel.id)}`);
    if (!streamResp.ok) throw { code: 0, message: "Stream resolve failed (" + streamResp.status + ")" };
    const streamData = await streamResp.json();

    const candidates = buildStreamCandidates(streamData);
    if (candidates.length === 0 && channel.url) {
      candidates.push({ url: channel.url, cookie: streamData.cookie || "", clearKeys: streamData.clearKeys || {} });
    }
    if (candidates.length === 0) throw { code: 0, message: "No stream URL available" };

    let loaded = false;
    let lastLoadErr = null;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const freshKeys = cand.clearKeys || {};
      const hasKeys = Object.keys(freshKeys).length > 0;
      channelStreamCookie = cand.cookie || "";

      let targetStream = cand.url;
      currentChannel._streamUrl = targetStream;

      const isDirectCDN = targetStream.includes("jiotvpllive.cdn.jio.com");
      const isProxyStream = targetStream.includes("livetgtv.lovable.app/api/") || targetStream.includes("103.255.250.188") || targetStream.includes("103-255-250-188.sslip.io");
      const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";

      if (isLocal) {
        targetStream = `/proxy?url=${encodeURIComponent(targetStream)}`;
      } else if (isDirectCDN && channelStreamCookie) {
        const cookie = channelStreamCookie.replace("__hdnea__=", "");
        const delim = targetStream.includes("?") ? "&" : "?";
        targetStream = `${targetStream}${delim}__hdnea__=${cookie}`;
      } else if (isProxyStream) {
        targetStream = `/api/proxy?url=${encodeURIComponent(targetStream)}`;
      }

      setDiagStatus(i === 0 ? "Loading stream..." : `Trying backup server ${i + 1}...`, "#00d2ff");

      try {
        destroyHlsPlayer();

        const isJpHevcStream =
          (currentChannel._streamUrl || "").includes("103-255-250-188.sslip.io") ||
          (currentChannel._streamUrl || "").includes("103.255.250.188");

        if (isJpHevcStream && typeof Hls !== "undefined" && Hls.isSupported()) {
          try { await player.detach(); } catch (_) {}
          if (videoElement && videoElement.setMediaKeys) {
            await videoElement.setMediaKeys(null).catch(() => {});
          }
          await new Promise((resolve, reject) => {
            hlsPlayer = new Hls({ enableWorker: true, lowLatencyMode: false });
            hlsPlayer.on(Hls.Events.MANIFEST_PARSED, () => resolve());
            hlsPlayer.on(Hls.Events.ERROR, (_, data) => {
              if (data && data.fatal) {
                reject({ code: 1002, message: data.details || "HLS fatal error" });
              }
            });
            hlsPlayer.loadSource(targetStream);
            hlsPlayer.attachMedia(videoElement);
          });
        } else {
          if (player && !player.getMediaElement()) {
            await player.attach(videoElement);
          }

          if (!hasKeys && (playerHasDrmConfig || (videoElement && videoElement.mediaKeys))) {
            await player.destroy();
            if (videoElement && videoElement.setMediaKeys) {
              await videoElement.setMediaKeys(null).catch(() => {});
            }
            await createShakaPlayer();
          } else {
            await player.unload();
          }

          if (hasKeys) {
            playerHasDrmConfig = true;
            player.configure({ drm: { clearKeys: freshKeys } });
          }

          const isHLS = targetStream.includes(".m3u8") || isProxyStream;
          const mimeType = isHLS ? "application/x-mpegURL" : "application/dash+xml";
          await player.load(targetStream, null, mimeType);
        }

        loaded = true;
        break;
      } catch (candErr) {
        console.warn(`[STREAM ${i + 1}/${candidates.length}] Failed:`, candErr?.code, candErr?.message);
        lastLoadErr = candErr;
      }
    }

    if (!loaded) {
      throw lastLoadErr || { code: 0, message: "All stream sources failed" };
    }

    const sliderEl = document.getElementById("volume-slider");
    const targetVol = sliderEl ? parseFloat(sliderEl.value) : 1;
    videoElement.volume = Number.isFinite(targetVol) && targetVol > 0 ? targetVol : 1;
    try {
      videoElement.muted = false;
      await videoElement.play();
    } catch (playErr) {
      console.warn("Unmuted autoplay rejected by browser; falling back to muted autoplay:", playErr);
      videoElement.muted = true;
      try {
        await videoElement.play();
      } catch (e2) {
        console.error("Secondary play error:", e2);
      }
      // Auto-unmute on the user's first click/tap/keypress anywhere
      const unmuteOnInteract = () => {
        if (!videoElement) return;
        const v = sliderEl ? parseFloat(sliderEl.value) : 1;
        videoElement.volume = Number.isFinite(v) && v > 0 ? v : 1;
        videoElement.muted = false;
        videoElement.play().catch(() => {});
        document.removeEventListener("pointerdown", unmuteOnInteract, true);
        document.removeEventListener("keydown", unmuteOnInteract, true);
      };
      document.addEventListener("pointerdown", unmuteOnInteract, true);
      document.addEventListener("keydown", unmuteOnInteract, true);
    }

    setDiagStatus("● LIVE BROADCAST", "#00e676");
    configureLiveMediaSession();
    updateTrackDropdowns();
    startStatsMonitor();
    startStuckWatchdog();
  } catch (err) {
    setPlayerSpinner(false);
    console.error("Playback failed:", err.code, err.message, err.data);

    if (isStreamForbiddenOrOffline(err)) {
      setDiagStatus("Stream offline", "#ff5252");
      setPlayerDownOverlay(true);
    } else if (err.code === 4012) {
      setDiagStatus("⚠️ Key Rotated — Fetching fresh keys...", "#ffb74d");
      retryTimeout = setTimeout(() => refreshKeysAndReload(), 2000);
    } else if ([1001, 1002, 1003].includes(err.code)) {
      if (!isRetry) {
        setDiagStatus("Network error — Retrying in 5s...", "#ffb74d");
        retryTimeout = setTimeout(() => reloadCurrentChannel(), 5000);
      } else {
        setDiagStatus("Stream offline", "#ff5252");
        setPlayerDownOverlay(true);
      }
    } else {
      setDiagStatus(`Playback Failed (${err.code})`, "#ff5252");
      setPlayerDownOverlay(true);
    }
  }
}

function startStuckWatchdog() {
  if (stuckWatchdog) clearInterval(stuckWatchdog);
  lastPlayheadPosition = -1;
  consecutiveStuckCount = 0;

  // Check every 3 seconds if the stream is frozen
  stuckWatchdog = setInterval(() => {
    if (!videoElement || !player) return;

    if (!videoElement.paused) {
      // If Shaka is actively in buffering state, let it download — do NOT interrupt it!
      if (player.isBuffering && player.isBuffering()) {
        consecutiveStuckCount = 0;
        return;
      }

      const curTime = videoElement.currentTime;

      // Check if time hasn't advanced while unpaused and not buffering
      if (lastPlayheadPosition > 0 && Math.abs(curTime - lastPlayheadPosition) < 0.05) {
        consecutiveStuckCount++;
        console.warn(`[WATCHDOG] Playhead idle for ${consecutiveStuckCount * 3}s (at ${curTime})`);

        // After 9s of actual freeze, gently resync to safe live window (5s behind edge)
        if (consecutiveStuckCount === 3) {
          try {
            const seekRange = player.seekRange();
            if (seekRange && seekRange.end) {
              const safePoint = Math.max(seekRange.start, seekRange.end - 5);
              console.log("[WATCHDOG] Nudging playhead to safe live point:", safePoint);
              videoElement.currentTime = safePoint;
              videoElement.play().catch(() => {});
            }
          } catch (_) {}
        }

        // Only after 24 seconds of deadlock, reconnect cleanly
        if (consecutiveStuckCount >= 8) {
          console.warn("[WATCHDOG] Severe stall detected: auto-reconnecting stream...");
          consecutiveStuckCount = 0;
          reloadCurrentChannel();
        }
      } else {
        consecutiveStuckCount = 0;
      }

      lastPlayheadPosition = curTime;
    }
  }, 3000);
}

function startStatsMonitor() {
  if (statsInterval) clearInterval(statsInterval);

  statsInterval = setInterval(() => {
    if (!player || !videoElement) return;
    try {
      const stats = player.getStats();
      const tracks = player.getVariantTracks();
      const activeTrack = tracks.find(t => t.active);

      if (activeTrack) {
        document.getElementById("diag-res").textContent = `${activeTrack.width || "--"}x${activeTrack.height || "--"}`;
        document.getElementById("diag-bitrate").textContent = `${Math.round((activeTrack.bandwidth || 0) / 1000)} kbps`;
        document.getElementById("diag-codec").textContent =
          `${activeTrack.videoCodec || "H.264"} / ${activeTrack.audioCodec || "AAC"}`;
      }

      if (stats) {
        const bufEnd = stats.bufferedInfo?.video?.[0]?.end || 0;
        const bufSec = Math.round(bufEnd - videoElement.currentTime);
        document.getElementById("diag-buffer").textContent = `${Math.max(0, bufSec)}s`;
      }

      if (!videoElement.paused && videoElement.readyState >= 3) {
        setDiagStatus("● LIVE BROADCAST", "#00e676");
      }
    } catch (_) {}
  }, 1500);
}

function openEmbedModal() {
  if (!currentChannel) return;
  const origin = window.location.origin;
  const embedUrl = `${origin}/embed?id=${encodeURIComponent(currentChannel.id)}`;
  const iframeSnippet = `<iframe src="${embedUrl}" width="100%" height="480" frameborder="0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>`;
  document.getElementById("embed-snippet").textContent = iframeSnippet;
  document.getElementById("embed-preview-link").href = embedUrl;
  document.getElementById("embed-modal").classList.add("open");
}

function closeEmbedModal() {
  document.getElementById("embed-modal").classList.remove("open");
}

function copyEmbedCode() {
  const code = document.getElementById("embed-snippet").textContent;
  navigator.clipboard.writeText(code).then(() => {
    const btn = document.getElementById("copy-btn");
    btn.textContent = "Copied!";
    setTimeout(() => { btn.textContent = "Copy iFrame Code"; }, 2000);
  });
}

document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
  if (e.code === "Space") {
    e.preventDefault();
    videoElement.paused ? videoElement.play() : videoElement.pause();
  } else if (e.code === "KeyF") {
    e.preventDefault();
    if (!document.fullscreenElement) playerWrapper.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  } else if (e.code === "KeyM") {
    e.preventDefault();
    videoElement.muted = !videoElement.muted;
  }
});

document.addEventListener("DOMContentLoaded", async () => {
  // 1. Instantly display cached channel names and logos (0ms, synchronous, NO stream URLs)
  loadCachedChannelsSync();

  // 2. Initialize video player and fetch fresh channel stream URLs in background
  await initPlayer();
  await loadChannels();

  // Support browser Back/Forward between / and /watch/{id}
  window.addEventListener("popstate", () => {
    const watchMatch = window.location.pathname.match(/^\/watch\/([^/?]+)/);
    if (watchMatch) {
      const watchId = decodeURIComponent(watchMatch[1]);
      const targetCh = allChannels.find(c => c.id === watchId || c.id === `jo-${watchId}`);
      if (targetCh) playChannel(targetCh, false, true);
    } else {
      exitPlayerMode(true);
    }
  });

  const searchInput = document.getElementById("search-input");
  const clearBtn = document.getElementById("search-clear-btn");
  let searchDebounceTimer = null;
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        if (searchInput.value.trim().length > 0) {
          const appContainer = document.getElementById("app-container");
          if (appContainer && !appContainer.classList.contains("browse-mode")) {
            exitPlayerMode();
          }
        }
        filterAndRenderChannels(true);
      }, 150);
    });
  }
  if (clearBtn && searchInput) {
    clearBtn.addEventListener("click", () => {
      searchInput.value = "";
      filterAndRenderChannels(true);
      searchInput.focus();
    });
  }
});
