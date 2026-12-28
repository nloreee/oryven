/**
 * Oryven Showcase Trailer v2 — Reproducible Live UI Capture Script (Playwright + CDP Screencast)
 *
 * Runs strictly against an isolated local/staging demo instance on the `develop` branch.
 * Uses fake seed data only, English UI, coherent realistic metrics across every view,
 * staggered natural dates, zero demo/seed labels, zero private notes, zero empty skeletons,
 * and official public plugins ONLY (Wrapped, ICS Calendar, Discord, Watch Providers).
 *
 * Usage:
 *   node tools/showcase/capture.cjs --url http://127.0.0.1:8091
 */

const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(
  path.resolve(__dirname, "../../apps/web/node_modules/@playwright/test"),
);

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return fallback;
}

const BASE_URL = getArg("url", process.env.ORYVEN_SHOWCASE_URL || "http://127.0.0.1:8091").replace(
  /\/+$/,
  "",
);
const WORK_DIR = path.resolve(__dirname, "work");
const RAW_DIR = path.join(WORK_DIR, "raw");
const POSTERS_DIR = path.join(WORK_DIR, "posters");

fs.mkdirSync(RAW_DIR, { recursive: true });
fs.mkdirSync(POSTERS_DIR, { recursive: true });

// Coherent showcase library state shared across Home, Library, Mobile, and Statistics!
// Before Discover adds Spirited Away: 148 total (96 movies + 52 TV/anime) = 112 completed + 4 in_progress + 32 watchlist.
// After Discover adds & completes Spirited Away: 149 total (97 movies + 52 TV/anime) = 113 completed + 4 in_progress + 32 watchlist.
const showcaseState = {
  addedSpiritedAway: false,
  watchedExtraEpisodes: 0,
};

function currentMetrics() {
  const extraMovie = showcaseState.addedSpiritedAway ? 1 : 0;
  const extraEp = showcaseState.watchedExtraEpisodes;
  const libraryMovies = 96 + extraMovie;
  const libraryTvShows = 52;
  const totalLibrary = libraryMovies + libraryTvShows; // 148 -> 149
  const completed = 112 + extraMovie; // 112 -> 113
  const inProgress = 4;
  const watchlist = 32;
  const movieWatches = 96 + extraMovie;
  const episodeWatches = 546 + extraEp;
  const totalWatches = movieWatches + episodeWatches; // 642+
  const movieMinutes = 19200 + extraMovie * 125;
  const tvMinutes = 26280 + extraEp * 42;
  return {
    totalLibrary,
    libraryMovies,
    libraryTvShows,
    completed,
    inProgress,
    watchlist,
    movieWatches,
    episodeWatches,
    totalWatches,
    movieMinutes,
    tvMinutes,
    totalMinutes: movieMinutes + tvMinutes,
  };
}

// Official public plugins ONLY (per AGENTS.md & trailer rules)
const OFFICIAL_PUBLIC_PLUGINS = [
  {
    pluginId: "oryven-plugin-wrapped",
    pluginName: "Wrapped",
    pluginVersion: "1.2.0",
    pluginDescription:
      "Year-in-review recap of your watch time, top genres, streaks, and favorites.",
    id: "wrapped-recap",
    point: "navigation.item",
    title: "Oryven Wrapped",
    description:
      "Interactive year-in-review story powered by your self-hosted watch history and statistics.",
    declarativeUi: { version: 1, title: "Oryven Wrapped", blocks: [] },
  },
  {
    pluginId: "oryven-plugin-ics-calendar",
    pluginName: "ICS Calendar",
    pluginVersion: "1.1.0",
    pluginDescription:
      "Personalized iCalendar (.ics) subscription feeds for upcoming episodes and releases.",
    id: "ics-feed",
    point: "settings.page",
    title: "ICS Calendar Feeds",
    description:
      "Subscribe to upcoming premieres and movie releases in Apple Calendar, Google Calendar, or Nextcloud.",
    declarativeUi: { version: 1, title: "ICS Calendar", blocks: [] },
  },
  {
    pluginId: "oryven-plugin-discord",
    pluginName: "Discord",
    pluginVersion: "1.3.0",
    pluginDescription:
      "Formatted Discord webhook notifications whenever you log movies, episodes, or reviews.",
    id: "discord-webhooks",
    point: "settings.page",
    title: "Discord Notifications",
    description:
      "Send rich embed alerts with poster artwork and ratings to your personal Discord server.",
    declarativeUi: { version: 1, title: "Discord", blocks: [] },
  },
  {
    pluginId: "oryven-plugin-watch-providers",
    pluginName: "Watch Providers",
    pluginVersion: "1.2.1",
    pluginDescription:
      "Regional streaming availability and watch provider badges mediated via TMDB.",
    id: "watch-providers",
    point: "settings.page",
    title: "Watch Providers",
    description:
      "See where movies, shows, and anime are streaming in your region without exposing API keys.",
    declarativeUi: { version: 1, title: "Watch Providers", blocks: [] },
  },
];

const SHOWCASE_CSS = `
  /* Hide demo-mode switcher banner (contains admin persona button) */
  [role="status"][aria-label*="Demo" i],
  [role="status"]:has(a[href*="github.com/nloreee/oryven#quick-start"]) {
    display: none !important;
  }
  /* Hide native OS cursor so 60fps post-compositor renders crisp cinema pointer */
  *, *::before, *::after {
    cursor: none !important;
  }
  /* Clean scrollbars */
  ::-webkit-scrollbar {
    width: 0px !important;
    height: 0px !important;
  }
`;

const MOBILE_EXTRA_CSS = `
  ${SHOWCASE_CSS}
  /* Generous bottom spacing + clean obsidian bottom scrim so dock never collides visually with content */
  main {
    padding-bottom: 130px !important;
  }
  main input[placeholder*="Filter" i] {
    font-size: 13px !important;
    padding-right: 6px !important;
  }
  body::after {
    content: "";
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    height: 96px;
    pointer-events: none;
    z-index: 30;
    background: linear-gradient(to top, rgba(11, 10, 9, 0.98) 0%, rgba(11, 10, 9, 0.78) 55%, rgba(11, 10, 9, 0) 100%);
  }
`;

// Realistic staggered past ISO dates relative to Dec 28, 2026 (no cloned identical timestamps!)
function daysAgoIso(days, hoursOffset = 0) {
  const base = Date.parse("2026-12-28T19:00:00Z");
  const dt = new Date(base - (days * 24 + hoursOffset) * 3600 * 1000);
  return dt.toISOString();
}

function sanitizeUserObj(u) {
  if (!u || typeof u !== "object") return u;
  const copy = { ...u };
  if (typeof copy.displayName === "string") {
    copy.displayName = copy.displayName.replace(/\s*\(Demo[^)]*\)/gi, "").trim();
  }
  if (typeof copy.username === "string" && copy.username.startsWith("demo_guest_alex")) {
    copy.username = "alex_rivera";
  }
  if ("seasonalDecorationsEnabled" in copy) copy.seasonalDecorationsEnabled = false;
  if ("locale" in copy) copy.locale = "en";
  if ("email" in copy) copy.email = null;
  return copy;
}

function sanitizeCommunityPayload(data) {
  if (!data || typeof data !== "object") return data;
  if (Array.isArray(data.items)) {
    const offsets = [
      [1, 4],
      [3, 9],
      [6, 2],
      [10, 6],
      [14, 3],
      [19, 8],
      [25, 5],
      [32, 1],
    ];
    let items = data.items.map((item) => {
      const cleaned = { ...item };
      if (cleaned.author) cleaned.author = sanitizeUserObj(cleaned.author);
      if (cleaned.actor) cleaned.actor = sanitizeUserObj(cleaned.actor);
      if ("notes" in cleaned) cleaned.notes = null;
      if ("privateNotes" in cleaned) cleaned.privateNotes = null;
      return cleaned;
    });
    // Put friends' reviews & watch activity right at the top
    const friends = items.filter(
      (it) => it.author?.username && it.author.username !== "alex_rivera",
    );
    const selfItems = items.filter(
      (it) => !it.author?.username || it.author.username === "alex_rivera",
    );
    items = [...friends, ...selfItems].map((it, idx) => {
      const [d, h] = offsets[idx % offsets.length];
      return { ...it, createdAt: daysAgoIso(d, h) };
    });
    data.items = items;
  }
  return data;
}

function buildRichStatisticsPayload(orig) {
  const m = currentMetrics();
  return {
    ...orig,
    watchTime: {
      totalMinutes: m.totalMinutes,
      movieMinutes: m.movieMinutes,
      tvMinutes: m.tvMinutes,
      missingRuntimeEvents: 0,
      unknownDateMinutes: 0,
    },
    counts: {
      totalWatches: m.totalWatches,
      movieWatches: m.movieWatches,
      episodeWatches: m.episodeWatches,
      rewatches: 14,
      unknownDateWatches: 0,
      uniqueMoviesWatched: m.libraryMovies,
      uniqueShowsWatched: m.libraryTvShows,
      completedSeasons: 18,
      libraryMovies: m.libraryMovies,
      libraryTvShows: m.libraryTvShows,
      watchlistCount: m.watchlist,
      averageRating: 8.7,
    },
    streaks: {
      currentStreakDays: 24,
      longestStreakDays: 38,
      activeDays: 184,
      lastWatchDate: "2026-12-27",
    },
    topGenres: [
      { slug: "science-fiction", name: "Science Fiction", watchCount: 184, minutesWatched: 12420 },
      { slug: "drama", name: "Drama", watchCount: 162, minutesWatched: 10840 },
      { slug: "animation", name: "Animation", watchCount: 118, minutesWatched: 5420 },
      { slug: "thriller", name: "Thriller", watchCount: 96, minutesWatched: 6810 },
      { slug: "action", name: "Action", watchCount: 88, minutesWatched: 5960 },
      { slug: "mystery", name: "Mystery", watchCount: 64, minutesWatched: 3480 },
      { slug: "adventure", name: "Adventure", watchCount: 52, minutesWatched: 4120 },
    ],
    monthlyTimeline: [
      {
        month: "2026-05",
        moviesWatched: 10,
        episodesWatched: 54,
        rewatches: 1,
        minutesWatched: 4320,
      },
      {
        month: "2026-06",
        moviesWatched: 12,
        episodesWatched: 62,
        rewatches: 2,
        minutesWatched: 5110,
      },
      {
        month: "2026-07",
        moviesWatched: 14,
        episodesWatched: 71,
        rewatches: 2,
        minutesWatched: 5840,
      },
      {
        month: "2026-08",
        moviesWatched: 11,
        episodesWatched: 58,
        rewatches: 1,
        minutesWatched: 4680,
      },
      {
        month: "2026-09",
        moviesWatched: 13,
        episodesWatched: 68,
        rewatches: 2,
        minutesWatched: 5420,
      },
      {
        month: "2026-10",
        moviesWatched: 15,
        episodesWatched: 82,
        rewatches: 3,
        minutesWatched: 6490,
      },
      {
        month: "2026-11",
        moviesWatched: 12,
        episodesWatched: 76,
        rewatches: 2,
        minutesWatched: 5720,
      },
      {
        month: "2026-12",
        moviesWatched: 10,
        episodesWatched: 74,
        rewatches: 1,
        minutesWatched: 5380,
      },
    ],
    goals: [
      {
        id: "goal-2026-movies",
        title: "2026 Cinema Goal",
        metric: "movies_watched",
        period: "yearly",
        targetValue: 100,
        currentValue: Math.min(100, m.movieWatches - 12),
        completionPercentage: Math.min(100, Math.round(((m.movieWatches - 12) / 100) * 100)),
        periodYear: 2026,
        periodMonth: null,
        createdAt: "2026-01-03T10:00:00.000Z",
        updatedAt: "2026-12-26T20:15:00.000Z",
      },
      {
        id: "goal-2026-episodes",
        title: "Series & Anime Milestone",
        metric: "episodes_watched",
        period: "yearly",
        targetValue: 500,
        currentValue: 428 + showcaseState.watchedExtraEpisodes,
        completionPercentage: Math.min(
          100,
          Math.round(((428 + showcaseState.watchedExtraEpisodes) / 500) * 100),
        ),
        periodYear: 2026,
        periodMonth: null,
        createdAt: "2026-01-03T10:05:00.000Z",
        updatedAt: "2026-12-27T21:10:00.000Z",
      },
    ],
  };
}

async function attachShowcaseRoutes(context) {
  await context.route("**/api/v1/plugins/ui-extensions*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: OFFICIAL_PUBLIC_PLUGINS }),
    });
  });

  await context.route("**/api/v1/auth/me*", async (route) => {
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json?.user) {
      json.user = sanitizeUserObj(json.user);
      if ("demoMode" in json) json.demoMode = false;
      await route.fulfill({ response, body: JSON.stringify(json) });
    } else {
      await route.fulfill({ response });
    }
  });

  // Coherent library counts across Home, Library, and Mobile!
  await context.route("**/api/v1/library*", async (route) => {
    const req = route.request();
    if (req.method() !== "GET") {
      await route.continue();
      return;
    }
    const url = new URL(req.url());
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json?.pagination) {
      const m = currentMetrics();
      const status = url.searchParams.get("status");
      const mediaType = url.searchParams.get("mediaType") || url.searchParams.get("type");
      const inWatchlist = url.searchParams.get("inWatchlist") === "true";
      const q = url.searchParams.get("q");
      if (!q) {
        if (inWatchlist) {
          json.pagination.totalItems = m.watchlist;
        } else if (status === "completed") {
          json.pagination.totalItems = m.completed;
        } else if (status === "in_progress") {
          json.pagination.totalItems = m.inProgress;
        } else if (mediaType === "tv_show") {
          json.pagination.totalItems = m.libraryTvShows;
        } else if (mediaType === "movie") {
          json.pagination.totalItems = m.libraryMovies;
        } else if (!status || status === "all") {
          json.pagination.totalItems = m.totalLibrary;
        }
      }
      await route.fulfill({ response, body: JSON.stringify(json) });
    } else {
      await route.fulfill({ response });
    }
  });

  // Remove "demo-seed" badge and distribute Recently Watched dates realistically (/api/v1/watches + /activity)
  const sanitizeWatchesRoute = async (route) => {
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json && Array.isArray(json.items)) {
      const staggers = [
        [0, 3],
        [1, 2],
        [2, 5],
        [4, 1],
        [6, 4],
        [9, 2],
        [12, 6],
        [15, 3],
        [19, 1],
        [23, 5],
        [28, 2],
        [34, 4],
      ];
      json.items = json.items.map((it, i) => {
        const [d, h] = staggers[i % staggers.length];
        return {
          ...it,
          source: null,
          notes: null,
          watchedAt: daysAgoIso(d, h),
        };
      });
      await route.fulfill({ response, body: JSON.stringify(json) });
    } else {
      await route.fulfill({ response });
    }
  };
  await context.route("**/api/v1/watches*", sanitizeWatchesRoute);
  await context.route("**/api/v1/activit*", sanitizeWatchesRoute);

  // Realistic collection dates (not all dated today!)
  await context.route("**/api/v1/collections*", async (route) => {
    const req = route.request();
    if (req.method() !== "GET") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json && Array.isArray(json.items)) {
      const colDates = [
        { createdAt: "2026-08-14T18:20:00.000Z", updatedAt: "2026-11-19T21:10:00.000Z" },
        { createdAt: "2026-09-28T16:40:00.000Z", updatedAt: "2026-12-06T19:45:00.000Z" },
        { createdAt: "2026-07-09T14:10:00.000Z", updatedAt: "2026-10-30T22:00:00.000Z" },
      ];
      json.items = json.items.map((c, idx) => ({
        ...c,
        ...colDates[idx % colDates.length],
      }));
      await route.fulfill({ response, body: JSON.stringify(json) });
    } else {
      await route.fulfill({ response });
    }
  });

  // Rich coherent statistics + populated Personal Goals (zero empty states!)
  await context.route("**/api/v1/statistics*", async (route) => {
    const req = route.request();
    if (req.method() !== "GET" || req.url().includes("/goals")) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json?.counts) {
      await route.fulfill({ response, body: JSON.stringify(buildRichStatisticsPayload(json)) });
    } else {
      await route.fulfill({ response });
    }
  });

  // Ensure 100% of Discover Trending cards have rich full-color posters (no empty grey placeholders!)
  await context.route("**/api/v1/discover/trending*", async (route) => {
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json && Array.isArray(json.items)) {
      const withPosters = json.items.filter((it) =>
        Boolean(it.posterUrl && it.posterUrl.trim().length > 4),
      );
      if (withPosters.length >= 4) {
        json.items = withPosters;
      }
      await route.fulfill({ response, body: JSON.stringify(json) });
    } else {
      await route.fulfill({ response });
    }
  });

  await context.route("**/api/v1/community/feed*", async (route) => {
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json) {
      await route.fulfill({ response, body: JSON.stringify(sanitizeCommunityPayload(json)) });
    } else {
      await route.fulfill({ response });
    }
  });

  await context.route("**/api/v1/community/members*", async (route) => {
    const response = await route.fetch();
    const json = await response.json().catch(() => null);
    if (json && Array.isArray(json.items)) {
      json.items = json.items.map((m) => sanitizeUserObj(m));
      await route.fulfill({ response, body: JSON.stringify(json) });
    } else {
      await route.fulfill({ response });
    }
  });

  // Keep native TMDB poster URLs crisp (upgrade w342 -> w500 with fallback)
  await context.route("https://image.tmdb.org/t/p/w342/**", async (route) => {
    const url = route.request().url().replace("/t/p/w342/", "/t/p/w500/");
    try {
      const response = await route.fetch({ url });
      if (response.ok()) {
        await route.fulfill({ response });
        return;
      }
    } catch {
      // fallback
    }
    await route.continue();
  });
}

class SceneRecorder {
  constructor(page, cdp, sceneId, viewport, dpr, isMobile = false) {
    this.page = page;
    this.cdp = cdp;
    this.sceneId = sceneId;
    this.viewport = viewport;
    this.dpr = dpr;
    this.isMobile = isMobile;
    this.dir = path.join(RAW_DIR, sceneId);
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });

    this.frames = [];
    this.cursor = [];
    this.clicks = [];
    this.cameraHints = [];
    this.speedSegments = [];
    this.startPerf = 0;
    this.frameCounter = 0;
    this.curX = viewport.width * 0.5;
    this.curY = viewport.height * 0.45;
    this.pressed = false;
    this.visible = !isMobile;
    this.recording = false;
    this.paused = false;
    this.pauseOffsetMs = 0;
    this.pauseStartedPerf = 0;
    this._writeQueue = [];

    this._onFrame = async (params) => {
      if (!this.recording) return;
      try {
        await this.cdp.send("Page.screencastFrameAck", { sessionId: params.sessionId });
      } catch {
        // ignore if stopped
      }
      if (this.paused) return;
      const nowSec = this.now();
      const idx = this.frameCounter++;
      const fname = `frame_${String(idx).padStart(5, "0")}.jpg`;
      const fpath = path.join(this.dir, fname);
      this.frames.push({ t: nowSec, file: fname });
      const buf = Buffer.from(params.data, "base64");
      this._writeQueue.push(fs.promises.writeFile(fpath, buf));
    };
  }

  now() {
    const rawElapsed = performance.now() - this.startPerf - this.pauseOffsetMs;
    return Number((Math.max(0, rawElapsed) / 1000).toFixed(4));
  }

  pause() {
    if (!this.paused && this.recording) {
      this.paused = true;
      this.pauseStartedPerf = performance.now();
    }
  }

  resume() {
    if (this.paused && this.recording) {
      this.pauseOffsetMs += performance.now() - this.pauseStartedPerf;
      this.paused = false;
    }
  }

  logCursor(x = this.curX, y = this.curY, pressed = this.pressed, visible = this.visible) {
    this.curX = x;
    this.curY = y;
    this.pressed = pressed;
    this.visible = visible;
    if (this.recording && !this.paused) {
      this.cursor.push({
        t: this.now(),
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        pressed,
        visible,
      });
    }
  }

  hintCamera(x, y, zoom, label = "") {
    if (!this.recording || this.paused) return;
    this.cameraHints.push({
      t: this.now(),
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      zoom: Number(zoom.toFixed(3)),
      label,
    });
  }

  addSpeedSegment(t0, t1, rate) {
    if (t1 > t0 + 0.02) {
      this.speedSegments.push({
        t0: Number(t0.toFixed(4)),
        t1: Number(t1.toFixed(4)),
        rate,
      });
    }
  }

  async ensureHeartbeat() {
    await this.page.evaluate(() => {
      if (window.__oryvenShowcaseTick) return;
      const dot = document.createElement("div");
      dot.id = "__oryven_showcase_tick";
      dot.style.cssText =
        "position:fixed;left:0;top:0;width:2px;height:2px;pointer-events:none;z-index:2147483647;background:rgba(11,10,9,0.01);will-change:transform;";
      document.documentElement.appendChild(dot);
      let tick = 0;
      function loop() {
        tick = (tick + 1) % 60;
        dot.style.transform = `translate3d(${(tick % 2) * 0.5}px, 0, 0)`;
        window.__oryvenShowcaseTick = requestAnimationFrame(loop);
      }
      window.__oryvenShowcaseTick = requestAnimationFrame(loop);
    });
  }

  async start() {
    await this.ensureHeartbeat();
    this.startPerf = performance.now();
    this.recording = true;
    this.cdp.on("Page.screencastFrame", this._onFrame);
    await this.cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 96,
      maxWidth: Math.round(this.viewport.width * this.dpr),
      maxHeight: Math.round(this.viewport.height * this.dpr),
      everyNthFrame: 1,
    });
    this.logCursor(this.curX, this.curY, false, !this.isMobile);
    await this.sleep(60);
  }

  async stop() {
    await this.sleep(70);
    this.recording = false;
    try {
      await this.cdp.send("Page.stopScreencast");
    } catch {
      // ignore
    }
    this.cdp.off("Page.screencastFrame", this._onFrame);
    await Promise.all(this._writeQueue);

    const endSec = this.now();
    this.frames.sort((a, b) => a.t - b.t);
    const manifest = {
      sceneId: this.sceneId,
      isMobile: this.isMobile,
      viewport: this.viewport,
      dpr: this.dpr,
      pixelWidth: Math.round(this.viewport.width * this.dpr),
      pixelHeight: Math.round(this.viewport.height * this.dpr),
      durationSec: endSec,
      frameCount: this.frames.length,
      avgFps: Number((this.frames.length / Math.max(0.1, endSec)).toFixed(2)),
      frames: this.frames,
      cursor: this.cursor,
      clicks: this.clicks,
      cameraHints: this.cameraHints,
      speedSegments: this.speedSegments,
    };
    fs.writeFileSync(path.join(this.dir, "manifest.json"), JSON.stringify(manifest, null, 2));
    console.log(
      `[capture] ${this.sceneId}: ${manifest.frameCount} frames over ${manifest.durationSec.toFixed(2)}s (${manifest.avgFps} fps)`,
    );
    return manifest;
  }

  async sleep(ms) {
    const steps = Math.max(1, Math.ceil(ms / 32));
    const dt = ms / steps;
    for (let i = 0; i < steps; i++) {
      this.logCursor(this.curX, this.curY, this.pressed, this.visible);
      await this.page.waitForTimeout(dt);
    }
  }

  async glideTo(targetX, targetY, durationMs = 420) {
    const x0 = this.curX;
    const y0 = this.curY;
    const dx = targetX - x0;
    const dy = targetY - y0;
    const dist = Math.hypot(dx, dy);
    const arc = Math.min(14, dist * 0.03) * (dx >= 0 ? -1 : 1);
    const nx = dist > 1 ? -dy / dist : 0;
    const ny = dist > 1 ? dx / dist : 0;

    const stepMs = 16;
    const steps = Math.max(4, Math.round(durationMs / stepMs));
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const ease = u * u * u * (u * (u * 6 - 15) + 10);
      const bump = Math.sin(Math.PI * u) * arc;
      const x = x0 + dx * ease + nx * bump;
      const y = y0 + dy * ease + ny * bump;
      if (!this.isMobile) {
        await this.page.mouse.move(x, y);
      }
      this.logCursor(x, y, false, !this.isMobile);
      await this.page.waitForTimeout(stepMs);
    }
  }

  async moveToLocator(locator, durationMs = 420, offset = { dx: 0, dy: 0 }) {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`Locator not visible in ${this.sceneId}`);
    const tx = box.x + box.width / 2 + (offset.dx || 0);
    const ty = box.y + box.height / 2 + (offset.dy || 0);
    await this.glideTo(tx, ty, durationMs);
    return { x: tx, y: ty, box };
  }

  async clickAt(x, y, button = "left") {
    this.logCursor(x, y, true, true);
    this.clicks.push({ t: this.now(), x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), button });
    if (this.isMobile) {
      await this.page.touchscreen.tap(x, y);
    } else {
      await this.page.mouse.down({ button });
      await this.page.waitForTimeout(50);
      await this.page.mouse.up({ button });
    }
    this.logCursor(x, y, false, !this.isMobile);
  }

  async clickLocator(locator, { durationMs = 400, button = "left", zoom = null, label = "" } = {}) {
    const pos = await this.moveToLocator(locator, durationMs);
    if (zoom) this.hintCamera(pos.x, pos.y, zoom, label);
    await this.sleep(70);
    await this.clickAt(pos.x, pos.y, button);
    return pos;
  }

  async smoothScroll(deltaY, durationMs = 580) {
    const steps = Math.max(8, Math.round(durationMs / 16));
    let prev = 0;
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const ease = u * u * (3 - 2 * u);
      const cur = deltaY * ease;
      const stepDelta = cur - prev;
      prev = cur;
      await this.page.evaluate(
        (dy) => window.scrollBy({ top: dy, behavior: "instant" }),
        stepDelta,
      );
      this.logCursor(this.curX, this.curY, false, !this.isMobile);
      await this.page.waitForTimeout(16);
    }
  }
}

async function waitForImages(page, timeoutMs = 4500) {
  await page
    .evaluate(async (limit) => {
      const imgs = Array.from(document.querySelectorAll("img"));
      await Promise.race([
        Promise.all(
          imgs.map((img) => {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return new Promise((res) => {
              img.addEventListener("load", res, { once: true });
              img.addEventListener("error", res, { once: true });
            });
          }),
        ),
        new Promise((res) => setTimeout(res, limit)),
      ]);
    }, timeoutMs)
    .catch(() => {});
}

async function preparePage(page, urlPath, css = SHOWCASE_CSS) {
  await page.goto(`${BASE_URL}${urlPath}`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: css });
  await waitForImages(page, 4500);
  await page.waitForTimeout(250);
}

async function downloadBackdropPosters(page) {
  const posterUrls = await page.evaluate(async () => {
    const res = await fetch("/api/v1/library?limit=16");
    if (!res.ok) return [];
    const data = await res.json();
    return (data.items || [])
      .map((it) => it.mediaItem?.posterUrl)
      .filter(Boolean)
      .map((u) => u.replace("/t/p/w342/", "/t/p/w500/"))
      .slice(0, 12);
  });

  const saved = [];
  for (let i = 0; i < posterUrls.length; i++) {
    const out = path.join(POSTERS_DIR, `poster_${i}.jpg`);
    try {
      const res = await fetch(posterUrls[i]);
      if (res.ok) {
        const ab = await res.arrayBuffer();
        fs.writeFileSync(out, Buffer.from(ab));
        saved.push(out);
      }
    } catch {
      // skip
    }
  }
  console.log(
    `[capture] Downloaded ${saved.length} seed posters for intro/mobile/endcard backdrops.`,
  );
}

async function main() {
  console.log(`[capture] Connecting to ${BASE_URL}...`);
  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-blink-features=AutomationControlled", "--force-color-profile=srgb"],
  });

  try {
    const desktopViewport = { width: 1600, height: 900 };
    const desktopDpr = 1.5; // 2400x1350 supersampled HiDPI

    const ctx = await browser.newContext({
      viewport: desktopViewport,
      deviceScaleFactor: desktopDpr,
      locale: "en-US",
      colorScheme: "dark",
    });
    await attachShowcaseRoutes(ctx);

    const page = await ctx.newPage();
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("oryven.locale", "en");
        window.localStorage.setItem("oryven.sidebar.collapsed", "false");
        window.localStorage.setItem("oryven.pwa.bannerDismissed", "1");
      } catch {
        // ignore
      }
    });

    // 1. Start isolated demo session as Alex Rivera (USER role, no admin privileges)
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      const res = await fetch("/api/v1/demo/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ persona: "alex" }),
      });
      if (!res.ok) throw new Error(`Demo session failed: ${res.status}`);
    });

    // Pre-unfollow Sofia Lindqvist via real UI click before recording so Community shows a live Follow button!
    await preparePage(page, "/community");
    const preMembersTab = page
      .locator("main button, main [role='tab']")
      .filter({ hasText: /^Members$/i })
      .first();
    if (await preMembersTab.isVisible().catch(() => false)) {
      await preMembersTab.click();
      await page.waitForTimeout(450);
      const followingBtns = page.locator("main button").filter({ hasText: /^Following$/i });
      if ((await followingBtns.count()) > 0) {
        await followingBtns.last().click();
        await page.waitForTimeout(450);
      }
    }

    await downloadBackdropPosters(page);
    const cdp = await ctx.newCDPSession(page);

    const onlyArg = getArg("only", "");
    const shouldRun = (id) => !onlyArg || onlyArg.split(",").includes(id);

    // =========================================================================
    // SCENE 1: HOOK (2.5s - 6.8s) — Home / Continue Watching + Right-click menu
    // =========================================================================
    if (shouldRun("01_hook")) {
      await preparePage(page, "/");
      await page.evaluate(() => {
        const h2s = Array.from(document.querySelectorAll("h2"));
        const cw = h2s.find((h) => /Continue Watching/i.test(h.textContent || ""));
        if (cw) cw.scrollIntoView({ block: "start", behavior: "instant" });
        window.scrollBy({ top: -96, behavior: "instant" });
      });
      await page.waitForTimeout(250);

      const rec1 = new SceneRecorder(page, cdp, "01_hook", desktopViewport, desktopDpr);
      const homePosterBoxes = await page.evaluate(() => {
        return Array.from(
          document.querySelectorAll("main a[href^='/tv/'], main a[href^='/movies/']"),
        )
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width, h: r.height };
          })
          .filter((b) => b.w > 110 && b.h > 160 && b.y > 50 && b.y < 760)
          .slice(0, 4);
      });

      // Start cursor cleanly on first poster card (purposeful path, zero wandering!)
      if (homePosterBoxes.length >= 3) {
        rec1.curX = homePosterBoxes[0].x + homePosterBoxes[0].w * 0.4;
        rec1.curY = homePosterBoxes[0].y + homePosterBoxes[0].h * 0.45;
      }
      await rec1.start();
      rec1.hintCamera(800, 450, 1.0, "home-establish");

      if (homePosterBoxes.length >= 3) {
        const [c0, c1, c2] = homePosterBoxes;
        await rec1.glideTo(c0.x + c0.w * 0.5, c0.y + c0.h * 0.45, 360);
        await rec1.sleep(160);

        await rec1.glideTo(c1.x + c1.w * 0.5, c1.y + c1.h * 0.45, 480);
        rec1.hintCamera(c1.x + c1.w * 0.5, c1.y + c1.h * 0.5, 1.16, "glide-posters");
        await rec1.sleep(200);

        await rec1.glideTo(c2.x + c2.w * 0.5, c2.y + c2.h * 0.42, 460);
        rec1.hintCamera(c2.x + c2.w * 0.72, c2.y + c2.h * 0.55, 1.32, "context-menu");
        await rec1.sleep(120);
        await rec1.clickAt(c2.x + c2.w * 0.5, c2.y + c2.h * 0.42, "right");
        await rec1.sleep(360);

        // Glide onto second menu item so highlight locks sharply
        const menuItem = page.locator("[role='menu'] button, [role='menuitem']").nth(1);
        if (await menuItem.isVisible().catch(() => false)) {
          await rec1.moveToLocator(menuItem, 340);
        }
        await rec1.sleep(520);
      }
      await rec1.stop();
      await page.keyboard.press("Escape").catch(() => {});
    }

    // =========================================================================
    // SCENE 2: DISCOVER (6.8s - 14.0s) — Search, detail, 1-click Completed + Rating 9/10
    // =========================================================================
    if (shouldRun("02_discover")) {
      await preparePage(page, "/discover");
      const rec2 = new SceneRecorder(page, cdp, "02_discover", desktopViewport, desktopDpr);
      const searchInput = page.locator("main input[type='search']").first();
      const sBox = await searchInput.boundingBox();
      rec2.curX = sBox ? sBox.x + 120 : 520;
      rec2.curY = sBox ? sBox.y + 80 : 280;
      await rec2.start();
      rec2.hintCamera(800, 450, 1.0, "discover-open");

      await rec2.clickLocator(searchInput, { durationMs: 360, zoom: 1.24, label: "search-focus" });

      const tType0 = rec2.now();
      await page.keyboard.type("Spirited Away", { delay: 50 });
      await rec2.sleep(120);
      await page.keyboard.press("Enter");
      rec2.addSpeedSegment(tType0, rec2.now(), 2.0);

      rec2.pause();
      await page
        .locator("main a[href^='/movies/'], main a[href^='/tv/']")
        .filter({ hasText: /Spirited Away/i })
        .first()
        .waitFor({ state: "visible", timeout: 6000 })
        .catch(() => {});
      await waitForImages(page, 3000);
      await page.waitForTimeout(180);
      rec2.resume();
      await rec2.ensureHeartbeat();

      const spiritedCard = page
        .locator("main a[href^='/movies/'], main a[href^='/tv/']")
        .filter({ hasText: /Spirited Away/i })
        .first();
      const targetCard = (await spiritedCard.isVisible().catch(() => false))
        ? spiritedCard
        : page.locator("main a[href^='/movies/'], main a[href^='/tv/']").first();
      rec2.hintCamera(560, 430, 1.18, "search-result");
      await rec2.clickLocator(targetCard, { durationMs: 420, zoom: 1.24, label: "open-detail" });
      await rec2.sleep(100);

      rec2.pause();
      await page.waitForURL(/\/movies\//, { timeout: 6000 }).catch(() => {});
      await page.waitForLoadState("networkidle").catch(() => {});
      await waitForImages(page, 3500);
      await page.waitForTimeout(240);
      rec2.resume();
      await rec2.ensureHeartbeat();

      rec2.hintCamera(800, 450, 1.0, "detail-hero");
      await rec2.sleep(320);

      // 1-click Status -> Completed!
      const statusBtn = page
        .locator("main button")
        .filter({ hasText: /^Status$/i })
        .first();
      if (await statusBtn.isVisible().catch(() => false)) {
        await rec2.clickLocator(statusBtn, { durationMs: 380, zoom: 1.26, label: "status-menu" });
        await rec2.sleep(220);
        const completedOpt = page
          .locator("[role='menu'] button, [role='menuitemradio']")
          .filter({ hasText: /^Completed$/i })
          .first();
        if (await completedOpt.isVisible().catch(() => false)) {
          await rec2.clickLocator(completedOpt, {
            durationMs: 320,
            zoom: 1.28,
            label: "set-completed",
          });
          showcaseState.addedSpiritedAway = true;
          await rec2.sleep(420);
        }
      }

      // Click 9/10 rating cleanly (and keep rating saved toast visible!)
      const ratingBtn = page.locator("main button").filter({ hasText: /^9$/ }).first();
      if (await ratingBtn.isVisible().catch(() => false)) {
        await ratingBtn.scrollIntoViewIfNeeded().catch(() => {});
        await rec2.sleep(100);
        await rec2.clickLocator(ratingBtn, { durationMs: 380, zoom: 1.3, label: "rate-9" });
        await rec2.sleep(580);
      }
      rec2.hintCamera(800, 450, 1.0, "detail-settle");
      await rec2.sleep(260);
      await rec2.stop();
    }

    // =========================================================================
    // SCENE 3: LIBRARY (14.0s - 21.5s) — Grid, TV filter (zero skeleton!), Collections, Watch S01E06 live!
    // =========================================================================
    if (shouldRun("03_library")) {
      showcaseState.addedSpiritedAway = true;
      await preparePage(page, "/library");
      const rec3 = new SceneRecorder(page, cdp, "03_library", desktopViewport, desktopDpr);
      rec3.curX = 960;
      rec3.curY = 260;
      await rec3.start();
      rec3.hintCamera(800, 450, 1.0, "library-grid");
      await rec3.sleep(480);

      // Click "TV Shows" filter tab (pause IMMEDIATELY on click so zero skeleton frames are recorded!)
      const tvFilterBtn = page
        .locator("main button, main [role='tab']")
        .filter({ hasText: /^TV Shows$/i })
        .first();
      if (await tvFilterBtn.isVisible().catch(() => false)) {
        const pos = await rec3.moveToLocator(tvFilterBtn, 360);
        rec3.hintCamera(pos.x, pos.y, 1.16, "filter-tv");
        await rec3.sleep(60);
        rec3.clicks.push({
          t: rec3.now(),
          x: Number(pos.x.toFixed(2)),
          y: Number(pos.y.toFixed(2)),
          button: "left",
        });
        rec3.pause();
        await tvFilterBtn.click();
        await page
          .locator("main a[href^='/tv/']")
          .first()
          .waitFor({ state: "visible", timeout: 5000 })
          .catch(() => {});
        await waitForImages(page, 3000);
        await page.waitForTimeout(260);
        rec3.resume();
        await rec3.ensureHeartbeat();
        rec3.hintCamera(800, 450, 1.0, "library-tv-grid");
        await rec3.sleep(580);
      }

      // Navigate to Collections via sidebar link
      const collectionsNav = page
        .locator("aside a[href='/collections'], nav a[href='/collections']")
        .first();
      if (await collectionsNav.isVisible().catch(() => false)) {
        const pos = await rec3.moveToLocator(collectionsNav, 380);
        await rec3.sleep(60);
        rec3.clicks.push({
          t: rec3.now(),
          x: Number(pos.x.toFixed(2)),
          y: Number(pos.y.toFixed(2)),
          button: "left",
        });
        rec3.pause();
        await collectionsNav.click();
        await page.waitForURL(/\/collections/, { timeout: 5000 }).catch(() => {});
        await page
          .locator("main a[href^='/collections/']")
          .first()
          .waitFor({ state: "visible", timeout: 5000 })
          .catch(() => {});
        await waitForImages(page, 3000);
        await page.waitForTimeout(240);
        rec3.resume();
        await rec3.ensureHeartbeat();
        rec3.hintCamera(800, 450, 1.0, "collections-overview");
        await rec3.sleep(460);

        // Open Sci-Fi Essentials (pause immediately, wait until real items load!)
        const scifiCard = page.locator("main a[href^='/collections/']").first();
        if (await scifiCard.isVisible().catch(() => false)) {
          const posC = await rec3.moveToLocator(scifiCard, 340);
          await rec3.sleep(60);
          rec3.clicks.push({
            t: rec3.now(),
            x: Number(posC.x.toFixed(2)),
            y: Number(posC.y.toFixed(2)),
            button: "left",
          });
          rec3.pause();
          await scifiCard.click();
          await page.waitForURL(/\/collections\/.+/, { timeout: 5000 }).catch(() => {});
          await page
            .locator("main a[href^='/movies/'], main a[href^='/tv/']")
            .first()
            .waitFor({ state: "visible", timeout: 6000 })
            .catch(() => {});
          await waitForImages(page, 3000);
          await page.waitForTimeout(220);
          rec3.resume();
          await rec3.ensureHeartbeat();
          rec3.hintCamera(800, 450, 1.0, "collection-detail");
          await rec3.sleep(480);
        }
      }

      // Open The Bear and click primary "Watch S01E06" live!
      const targetTvId = await page.evaluate(async () => {
        const res = await fetch("/api/v1/library?status=in_progress&limit=10");
        if (!res.ok) return null;
        const data = await res.json();
        const show =
          (data.items || []).find((i) => /The Bear/i.test(i.mediaItem?.title || "")) ||
          (data.items || []).find((i) => /Frieren/i.test(i.mediaItem?.title || ""));
        return show?.mediaItem?.id || null;
      });

      rec3.pause();
      if (targetTvId) {
        await page.goto(`${BASE_URL}/tv/${targetTvId}`, { waitUntil: "networkidle" });
        await page.addStyleTag({ content: SHOWCASE_CSS });
        await page
          .locator("main button")
          .filter({ hasText: /^Watch S\d+E\d+/i })
          .first()
          .waitFor({ state: "visible", timeout: 6000 })
          .catch(() => {});
        await waitForImages(page, 3000);
        await page.waitForTimeout(260);
      }
      rec3.resume();
      await rec3.ensureHeartbeat();

      const watchEpBtn = page
        .locator("main button")
        .filter({ hasText: /^Watch S\d+E\d+/i })
        .first();
      if (await watchEpBtn.isVisible().catch(() => false)) {
        rec3.hintCamera(840, 340, 1.24, "tv-hero-watch");
        await rec3.sleep(320);
        await rec3.clickLocator(watchEpBtn, {
          durationMs: 360,
          zoom: 1.32,
          label: "mark-ep-watched",
        });
        showcaseState.watchedExtraEpisodes += 1;
        await rec3.sleep(1050);
      }
      await rec3.stop();
    }

    // =========================================================================
    // SCENE 4: CALENDAR & REMINDERS (21.5s - 27.8s)
    // =========================================================================
    if (shouldRun("04_calendar")) {
      await preparePage(page, "/calendar");
      const rec4 = new SceneRecorder(page, cdp, "04_calendar", desktopViewport, desktopDpr);
      const monthBtn = page
        .locator("main button, main [role='tab']")
        .filter({ hasText: /^Month$/i })
        .first();
      const mBox = await monthBtn.boundingBox();
      rec4.curX = mBox ? mBox.x - 160 : 900;
      rec4.curY = mBox ? mBox.y + 40 : 180;
      await rec4.start();
      rec4.hintCamera(800, 450, 1.0, "calendar-agenda");
      await rec4.sleep(360);

      if (await monthBtn.isVisible().catch(() => false)) {
        await rec4.clickLocator(monthBtn, { durationMs: 360, zoom: 1.0, label: "calendar-month" });
        await rec4.sleep(240);
        const nextMonthBtn = page
          .locator("main button[aria-label*='Next' i], main button:has(svg.lucide-chevron-right)")
          .first();
        if (await nextMonthBtn.isVisible().catch(() => false)) {
          await rec4.clickLocator(nextMonthBtn, {
            durationMs: 340,
            zoom: 1.0,
            label: "calendar-jan",
          });
          await rec4.sleep(780);
        }
        const agendaBtn = page
          .locator("main button, main [role='tab']")
          .filter({ hasText: /^Agenda$/i })
          .first();
        if (await agendaBtn.isVisible().catch(() => false)) {
          await rec4.clickLocator(agendaBtn, {
            durationMs: 340,
            zoom: 1.0,
            label: "calendar-agenda-jan",
          });
          await rec4.sleep(360);
        }
      }

      const calItem = page.locator("main a[href^='/tv/'], main a[href^='/movies/']").first();
      if (await calItem.isVisible().catch(() => false)) {
        await rec4.clickLocator(calItem, {
          durationMs: 380,
          button: "right",
          zoom: 1.24,
          label: "cal-ctx",
        });
        await rec4.sleep(240);
        const remMenu = page
          .locator("[role='menu'] button, [role='menuitem']")
          .filter({ hasText: /reminder/i })
          .first();
        if (await remMenu.isVisible().catch(() => false)) {
          await rec4.clickLocator(remMenu, {
            durationMs: 320,
            zoom: 1.24,
            label: "open-reminder-modal",
          });
          await rec4.sleep(360);
          const submitRem = page
            .locator("[role='dialog'] button[type='submit'], [role='dialog'] button")
            .filter({ hasText: /Save|Create|Set reminder/i })
            .last();
          if (await submitRem.isVisible().catch(() => false)) {
            await rec4.clickLocator(submitRem, {
              durationMs: 340,
              zoom: 1.26,
              label: "confirm-reminder",
            });
            await rec4.sleep(640);
          }
        }
      }
      await rec4.stop();
    }

    // =========================================================================
    // SCENE 5: COMMUNITY (27.8s - 34.8s)
    // =========================================================================
    if (shouldRun("05_community")) {
      await preparePage(page, "/community");
      const rec5 = new SceneRecorder(page, cdp, "05_community", desktopViewport, desktopDpr);
      rec5.curX = 620;
      rec5.curY = 300;
      await rec5.start();
      rec5.hintCamera(800, 450, 1.0, "community-feed");
      await rec5.sleep(420);

      // Purposeful glide directly to Heart Reaction on Marco Conti's Dune: Part Two review
      const reactBtn = page
        .locator("main button")
        .filter({ has: page.locator("svg.lucide-heart") })
        .first();
      const targetReact = (await reactBtn.isVisible().catch(() => false))
        ? reactBtn
        : page.locator("main button").filter({ hasText: /^\d+$/ }).first();
      if (await targetReact.isVisible().catch(() => false)) {
        await rec5.clickLocator(targetReact, { durationMs: 420, zoom: 1.26, label: "react-feed" });
        await rec5.sleep(540);
      }

      // Switch directly to Members tab (pause during render so zero flash!)
      const membersTab = page
        .locator("main button, main [role='tab']")
        .filter({ hasText: /^Members$/i })
        .first();
      if (await membersTab.isVisible().catch(() => false)) {
        await rec5.clickLocator(membersTab, { durationMs: 380, zoom: 1.0, label: "tab-members" });
        await rec5.sleep(80);
        rec5.pause();
        await page
          .locator("main button")
          .filter({ hasText: /^Follow$/i })
          .first()
          .waitFor({ state: "visible", timeout: 5000 })
          .catch(() => {});
        await page.waitForTimeout(180);
        rec5.resume();
        await rec5.ensureHeartbeat();
        rec5.hintCamera(800, 450, 1.0, "members-list");
        await rec5.sleep(320);

        // Click "Follow" on Sofia Lindqvist -> flips live to amber "Following"!
        const followBtn = page
          .locator("main button")
          .filter({ hasText: /^Follow$/i })
          .first();
        if (await followBtn.isVisible().catch(() => false)) {
          await rec5.clickLocator(followBtn, { durationMs: 420, zoom: 1.3, label: "click-follow" });
          await rec5.sleep(680);
        }
      }
      await rec5.stop();
    }

    // =========================================================================
    // SCENE 6: PLUGINS (34.8s - 41.0s)
    // =========================================================================
    if (shouldRun("06_plugins")) {
      await preparePage(page, "/plugins");
      const rec6 = new SceneRecorder(page, cdp, "06_plugins", desktopViewport, desktopDpr);
      const pluginCards = page.locator("main a[href^='/plugins/']");
      const pCount = await pluginCards.count();
      console.log(`[capture] Official plugin cards visible on /plugins: ${pCount}`);
      const p0Box = pCount > 0 ? await pluginCards.first().boundingBox() : null;
      rec6.curX = p0Box ? p0Box.x + 60 : 540;
      rec6.curY = p0Box ? p0Box.y + 40 : 320;
      await rec6.start();
      rec6.hintCamera(800, 450, 1.0, "plugins-grid");
      await rec6.sleep(360);

      for (let i = 0; i < Math.min(4, pCount); i++) {
        const card = pluginCards.nth(i);
        const pos = await rec6.moveToLocator(card, 420);
        rec6.hintCamera(pos.x, pos.y, 1.24, `plugin-hover-${i}`);
        await rec6.sleep(380);
      }
      rec6.hintCamera(800, 450, 1.0, "plugins-all-four");
      await rec6.sleep(460);
      await rec6.stop();
    }

    // =========================================================================
    // SCENE 8: STATISTICS (48.2s - 52.3s)
    // =========================================================================
    if (shouldRun("08_stats")) {
      await preparePage(page, "/statistics");
      const rec8 = new SceneRecorder(page, cdp, "08_stats", desktopViewport, desktopDpr);
      rec8.curX = 680;
      rec8.curY = 300;
      await rec8.start();
      rec8.hintCamera(800, 450, 1.0, "stats-kpis-goals");
      await rec8.sleep(720);
      await rec8.smoothScroll(340, 1050);
      rec8.hintCamera(800, 450, 1.0, "stats-charts");
      await rec8.sleep(950);
      await rec8.stop();
    }

    // =========================================================================
    // SCENE 7: MOBILE VIEW (41.0s - 48.2s) — Real iPhone 16 Pro Max safe viewport (440x860 pt = 956 - 62 top - 34 bottom)!
    // Eliminates "Discov..." and "Search ti..." truncations while staying strictly inside mobile PWA breakpoint (<640px).
    // =========================================================================
    if (shouldRun("07_mobile")) {
      showcaseState.addedSpiritedAway = true;
      const storageState = await ctx.storageState();
      const mobileViewport = { width: 440, height: 860 };
      const mobileDpr = 2.5; // 1100x2150 ultra-crisp Retina safe viewport!
      const mCtx = await browser.newContext({
        viewport: mobileViewport,
        deviceScaleFactor: mobileDpr,
        isMobile: true,
        hasTouch: true,
        locale: "en-US",
        colorScheme: "dark",
        storageState,
      });
      await attachShowcaseRoutes(mCtx);
      const mPage = await mCtx.newPage();
      await mPage.addInitScript(() => {
        try {
          window.localStorage.setItem("oryven.locale", "en");
          window.localStorage.setItem("oryven.pwa.bannerDismissed", "1");
        } catch {
          // ignore
        }
      });
      const mCdp = await mCtx.newCDPSession(mPage);

      await preparePage(mPage, "/", MOBILE_EXTRA_CSS);
      const rec7 = new SceneRecorder(mPage, mCdp, "07_mobile", mobileViewport, mobileDpr, true);
      rec7.curX = 196;
      rec7.curY = 440;
      await rec7.start();
      // Hold cleanly at scrollY=0 on Mobile Home (all KPIs + Next Up card visible above the fold — zero header jump!)
      await rec7.sleep(1550);

      // Tap "Library" in floating bottom dock (oryven-dock)
      const mobileLibBtn = mPage
        .locator(
          "nav.oryven-dock a[href='/library'], .oryven-dock a[href='/library'], nav a[href='/library']",
        )
        .last();
      if (await mobileLibBtn.isVisible().catch(() => false)) {
        const posL = await rec7.moveToLocator(mobileLibBtn, 260);
        rec7.clicks.push({
          t: rec7.now(),
          x: Number(posL.x.toFixed(2)),
          y: Number(posL.y.toFixed(2)),
          button: "left",
        });
        rec7.pause();
        await mPage.touchscreen.tap(posL.x, posL.y);
        await mPage.waitForURL(/\/library/, { timeout: 8000 }).catch(() => {});
        await mPage
          .locator("main a[href^='/tv/']")
          .first()
          .waitFor({ state: "visible", timeout: 12000 })
          .catch(() => {});
        await waitForImages(mPage, 5000);
        await mPage.waitForTimeout(480);
        rec7.resume();
        await rec7.ensureHeartbeat();
        await rec7.sleep(1050);
      }

      // Tap an already-visible in-viewport TV show card in Mobile Library at scrollY=0 (never tap offscreen!)
      let chosenMobileTv = null;
      const tvCards = mPage.locator("main a[href^='/tv/']");
      const tvCount = await tvCards.count();
      for (let i = 0; i < Math.min(tvCount, 10); i++) {
        const cand = tvCards.nth(i);
        const box = await cand.boundingBox().catch(() => null);
        if (box && box.y >= 100 && box.y < 720) {
          if (!chosenMobileTv) chosenMobileTv = { loc: cand, box };
          const txt = (await cand.innerText().catch(() => "")) || "";
          if (/The Bear|Frieren/i.test(txt)) {
            chosenMobileTv = { loc: cand, box };
            break;
          }
        }
      }
      if (chosenMobileTv) {
        const { box } = chosenMobileTv;
        const tx = box.x + box.width * 0.5;
        const ty = Math.min(box.y + box.height * 0.45, 700);
        await rec7.glideTo(tx, ty, 300);
        rec7.clicks.push({
          t: rec7.now(),
          x: Number(tx.toFixed(2)),
          y: Number(ty.toFixed(2)),
          button: "left",
        });
        rec7.pause();
        await mPage.touchscreen.tap(tx, ty);
        await mPage.waitForURL(/\/tv\//, { timeout: 8000 }).catch(() => {});
        await mPage
          .locator("main h1")
          .first()
          .waitFor({ state: "visible", timeout: 10000 })
          .catch(() => {});
        await mPage
          .locator("main button")
          .filter({ hasText: /^Watch S\d+E\d+|^Log Watch/i })
          .first()
          .waitFor({ state: "visible", timeout: 6000 })
          .catch(() => {});
        await waitForImages(mPage, 4000);
        await mPage.waitForTimeout(300);
        console.log(`[capture] 07_mobile detail URL: ${mPage.url()}`);
        rec7.resume();
        await rec7.ensureHeartbeat();
        await rec7.sleep(720);

        // Tap primary Watch SxxExx button ABOVE THE FOLD -> clean in-place progress update with zero jumping cards!
        const mobileWatchBtn = mPage
          .locator("main button")
          .filter({ hasText: /^Watch S\d+E\d+|^Log Watch/i })
          .first();
        if (await mobileWatchBtn.isVisible().catch(() => false)) {
          const wBox = await mobileWatchBtn.boundingBox().catch(() => null);
          if (wBox && wBox.y >= 80 && wBox.y + wBox.height < 780) {
            await rec7.clickLocator(mobileWatchBtn, { durationMs: 320 });
            await rec7.sleep(1250);
          }
        }
      }
      await rec7.stop();
      await mCtx.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
      await mCtx.close();
    }
    await ctx.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    await ctx.close();
    console.log("[capture] All 8 v2 scenes captured successfully!");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[capture] FATAL:", err);
  process.exit(1);
});
