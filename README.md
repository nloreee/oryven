<p align="center">
  <img src="apps/web/public/icons/icon-192.png" alt="Oryven logo" width="88" height="88" />
</p>

<h1 align="center">Oryven</h1>

<p align="center">
  <strong>Your media, your universe.</strong><br />
  Open-source, self-hosted tracking for movies, TV shows, and anime — built for your hardware, with zero subscriptions.
</p>

<p align="center">
  <sub>Pronounced <em>o-RAI-ven</em> (<code>/ˈɔːraɪvən/</code>)</sub>
</p>

<p align="center">
  <a href="https://github.com/nloreee/oryven/releases/latest">
    <img src="https://img.shields.io/github/v/release/nloreee/oryven?label=release&color=e5a00d" alt="Latest release" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-AGPL--3.0--only-blue" alt="AGPL-3.0-only license" />
  </a>
  <a href="https://github.com/nloreee/oryven/pkgs/container/oryven-web">
    <img src="https://img.shields.io/badge/docker-GHCR%20multi--arch-2496ED?logo=docker&logoColor=white" alt="Docker GHCR multi-arch" />
  </a>
  <a href="https://demo.oryven.dpdns.org/">
    <img src="https://img.shields.io/badge/live%20demo-sandbox-10b981" alt="Live Demo" />
  </a>
</p>

<p align="center">
  <a href="https://demo.oryven.dpdns.org/"><strong>Live Demo</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://oryven.dpdns.org/">Website</a>
  &nbsp;&middot;&nbsp;
  <a href="https://docs.oryven.dpdns.org/">Documentation</a>
  &nbsp;&middot;&nbsp;
  <a href="#5-minute-docker-install">Quick Start</a>
  &nbsp;&middot;&nbsp;
  <a href="infrastructure/templates/README.md">Unraid / CasaOS / Umbrel</a>
</p>

<p align="center">
  <a href="docs/assets/showcase/oryven-showcase-trailer.mp4" title="Watch the Oryven showcase trailer (1080p60 MP4)">
    <img src="docs/assets/showcase/oryven-showcase-poster.png" alt="Oryven showcase trailer — Self-host now. Docker-ready. Your data stays yours." width="100%" />
  </a>
</p>

<p align="center">
  <sub>
    <a href="docs/assets/showcase/oryven-showcase-trailer.mp4"><strong>Watch the showcase trailer (1080p60 MP4)</strong></a>
    &nbsp;&middot;&nbsp;
    <a href="docs/assets/showcase/oryven-showcase-poster.png">Poster PNG</a>
    &nbsp;&middot;&nbsp;
    <a href="docs/assets/showcase/oryven-showcase-trailer.srt">Subtitles (.srt)</a>
    &nbsp;&middot;&nbsp;
    <strong>Interactive Sandbox:</strong> <a href="https://demo.oryven.dpdns.org/">demo.oryven.dpdns.org</a> (pre-signed-in demo account, resets periodically)
  </sub>
</p>

---

## What Oryven Does

- **Movies, TV Shows & Anime** — Track everything with TMDB metadata, episode-level progress, ratings, reviews, and rewatch logs.
- **Continue Watching & Next Up** — Pick up right where you left off with a live Next Up episode queue and one-click mark-watched actions.
- **Release Calendar & Reminders** — See upcoming episodes and theatrical/streaming releases, and schedule personal reminders via in-app inbox, Web Push, or email.
- **Community & Social** — Follow friends on your instance, browse a shared activity feed, write reviews, and manage privacy or moderation per user.
- **Collections** — Curate personal or collaborative lists for watchlists, franchises, marathons, and seasonal themes.
- **Statistics & Wrapped** — Explore viewing hours, activity heatmaps, genre breakdowns, and year-in-review summaries with the official Wrapped plugin.
- **Sandboxed Plugin System** — Extend your instance safely with permission-gated official plugins: **Wrapped**, **ICS Calendar**, **Discord**, and **Watch Providers**.
- **Mobile-First PWA** — Install Oryven on iOS or Android as a Progressive Web App with touch-friendly bottom navigation and push notifications.
- **Multi-User with PostgreSQL RLS** — Isolate household or friend-group data at the database layer using PostgreSQL 18 Row Level Security, local auth, or optional OIDC/SSO.
- **100% Self-Hosted & Portable** — Runs on your own server or NAS with Docker, zero telemetry lock-in, zero subscriptions, and portable JSON export.

---

## Screenshots

Captured from the live Oryven `v1.2.3` sandbox (`demo.oryven.dpdns.org`). Metadata and artwork provided by TMDB.

<p align="center">
  <img src="docs/assets/showcase/v1.2/home-desktop.png" alt="Oryven home dashboard with Next Up, Continue Watching, and recent activity" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/showcase/v1.2/library-desktop.png" alt="Oryven library poster grid with ratings and episode progress" width="49%" />
  <img src="docs/assets/showcase/v1.2/calendar-desktop.png" alt="Oryven release schedule calendar and personal media reminders" width="49%" />
</p>

<p align="center">
  <img src="docs/assets/showcase/v1.2/discover-desktop.png" alt="Oryven Discover view with TMDB trending titles and anime filter" width="69%" />
  <img src="docs/assets/showcase/v1.2/home-mobile.png" alt="Oryven mobile PWA home dashboard with bottom navigation" width="27%" />
</p>

---

## 5-Minute Docker Install

### Prerequisites

- **Docker Engine 24+** and **Docker Compose v2** (`docker compose version`)
- **1 GB RAM** minimum (**2 GB** recommended) and ~1 GB free disk space
- A free [TMDB API key](https://www.themoviedb.org/settings/api) (v3 key or v4 Read Access Token) for search and metadata

### 1. Download Compose & Environment Files

```sh
mkdir -p oryven && cd oryven
curl -fsSLO https://raw.githubusercontent.com/nloreee/oryven/main/docker-compose.prod.yml
curl -fsSLO https://raw.githubusercontent.com/nloreee/oryven/main/.env.example
cp .env.example .env
```

### 2. Configure `.env`

Open `.env` and set at least these values before starting:

```env
ORYVEN_VERSION=1.2.3

# Replace both passwords with strong random strings
POSTGRES_PASSWORD=change-me-owner-password
POSTGRES_APP_PASSWORD=change-me-app-password

# Required for movie, TV, and anime search/metadata
TMDB_API_KEY=your-tmdb-api-key-or-read-access-token

# Public URL (update when placing Oryven behind a reverse proxy with HTTPS)
ORYVEN_BIND_ADDRESS=127.0.0.1
ORYVEN_PORT=8080
APP_URL=http://localhost:8080
CORS_ORIGIN=http://localhost:8080
```

> **Tip:** To access Oryven directly over your LAN without a reverse proxy, set `ORYVEN_BIND_ADDRESS=0.0.0.0` and set `APP_URL` / `CORS_ORIGIN` to `http://<your-server-ip>:8080`. For HTTPS and custom domains, see the [Reverse Proxy Guide](docs/operations/reverse-proxy.md).

### 3. Start the Stack

```sh
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

This starts five services on an isolated internal network (`oryven_internal`):

- `oryven_postgres` — PostgreSQL 18 database (never exposed to the host)
- `oryven_migrate` — One-shot Drizzle migration runner (exits `0` once schema and RLS policies are applied)
- `oryven_api` — API server and WebSocket realtime hub (internal port `3001`)
- `oryven_worker` — Background job worker for reminders, notifications, and sync tasks (internal port `3002`)
- `oryven_web` — Nginx web frontend and reverse proxy (published on `${ORYVEN_BIND_ADDRESS:-127.0.0.1}:${ORYVEN_PORT:-8080}`)

Verify all services are healthy:

```sh
docker compose -f docker-compose.prod.yml ps
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/ready
```

### 4. First Boot & Admin Creation

A fresh Oryven instance starts locked (`UNINITIALIZED`) until an administrator completes the one-time setup wizard.

1. Retrieve the auto-generated setup token from the API container (unless you pre-set `ORYVEN_SETUP_TOKEN` in `.env`):

   ```sh
   docker compose -f docker-compose.prod.yml exec oryven_api cat /var/lib/oryven/setup-token.txt
   ```

2. Open **`http://localhost:8080/setup`** (or your configured `APP_URL`), paste the setup token, and create your administrator account (local username/password or OIDC).
3. The token is invalidated and deleted automatically once initialization completes.

### App Store Templates (Unraid, CasaOS, Umbrel)

Pre-built self-hosted store templates are available in [`infrastructure/templates/`](infrastructure/templates/README.md) for **Unraid**, **CasaOS**, and **Umbrel**.

---

## How Oryven Compares

There are several great self-hosted media trackers in the community. Each makes different trade-offs:

| Project          | Primary Focus                                                                                | What Oryven Adds                                                                                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ryot**         | Broad personal tracking across movies, books, video games, podcasts, and fitness.            | Dedicated cinema/TV/anime UX with PostgreSQL 18 Row Level Security (RLS) multi-user isolation, collaborative collections, community feed, and a permission-gated plugin SDK.                            |
| **Yamtrack**     | Lightweight, single-container tracker for movies, TV, anime, manga, and games.               | Dedicated background worker, realtime WebSocket updates, release-driven reminders (Web Push / email), social follows/reviews, and extensible plugins (Wrapped, ICS Calendar, Discord, Watch Providers). |
| **Watcharr**     | Fast movie/TV watchlist with tight *arr (Radarr/Sonarr) and Jellyfin/Plex request workflows. | Standalone multi-user cinema archive with database-level RLS isolation, native OIDC PKCE, collaborative collections, PWA mobile experience, and modular plugins without requiring a media server.       |
| **MediaTracker** | Simple self-hosted tracker for movies, shows, video games, and books.                        | Modern React PWA, active PostgreSQL 18 stack, Next Up episode tracking, built-in community & moderation tools, and portable JSON exports.                                                               |

If you want an all-in-one life tracker (books, workouts, games), **Ryot** or **Yamtrack** may fit better. If you want a focused, multi-user **movies, TV shows, and anime** platform with strong database isolation, social features, reminders, and clean plugins, **Oryven** is built for that.

---

## Official Plugins

Oryven ships with a sandboxed, permission-gated plugin system. Official public plugins:

- **Wrapped** — Annual and period-based viewing summaries and shareable cards.
- **ICS Calendar** — Private iCalendar (`.ics`) feeds for upcoming episodes and releases.
- **Discord** — Webhook notifications for watch activity and reminders.
- **Watch Providers** — Regional streaming availability powered by TMDB watch providers.

---

## Documentation

### Self-Hosting & Operations

- [Official Documentation Site](https://docs.oryven.dpdns.org/)
- [Docker Deployment Guide](docs/development/docker-deployment.md)
- [Environment Variables Reference](docs/development/environment.md)
- [Backup & Restore Guide](docs/operations/backup-and-restore.md)
- [Upgrade & Rollback Guide](docs/development/upgrade-guide.md)
- [Reverse Proxy Guide (Nginx, Caddy, Traefik, NPM)](docs/operations/reverse-proxy.md)
- [Troubleshooting Guide](docs/operations/troubleshooting.md)
- [OIDC / SSO Setup](docs/development/oidc-setup.md)
- [Self-Hosted Store Templates (Unraid, CasaOS, Umbrel)](infrastructure/templates/README.md)

### Development & Architecture

- [Getting Started (Local Development)](docs/development/getting-started.md)
- [Architecture Overview](docs/architecture/overview.md)
- [Plugin Architecture](docs/architecture/plugin-architecture.md)
- [API Overview](docs/api/overview.md)
- [Contributing](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)

### Legal & Notices

- [Privacy Policy](docs/legal/PRIVACY_POLICY.md)
- [Terms of Service](docs/legal/TERMS_OF_SERVICE.md)
- [External Providers & Sub-Processors](docs/legal/SUBPROCESSORS.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)

---

## TMDB Attribution

Movie, TV show, and anime metadata and artwork are provided by [TMDB](https://www.themoviedb.org/). Oryven uses the TMDB API but is not endorsed or certified by TMDB.

## License

Oryven core is licensed under [AGPL-3.0-only](LICENSE). The plugin SDK (`@oryven/plugin-sdk`) is licensed under [Apache-2.0](packages/plugin-sdk/LICENSE).
