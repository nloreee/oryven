# Oryven Public Demo Deployment Guide (Lightweight VPS)

This directory contains the standalone, lightweight deployment for Oryven's public live demo.
It is **100% isolated from production** (separate Docker project, network, PostgreSQL volume, secrets, and cookies) and reuses the **exact same `oryven-api` and `oryven-web` Docker images**.

## Resource Budget (IONOS VPS)

| Service                | CPU Limit    | RAM Limit  | Notes                                                  |
| ---------------------- | ------------ | ---------- | ------------------------------------------------------ |
| `oryven_demo_postgres` | `0.20`       | `256 MB`   | Tuned (`shared_buffers=64MB`, `max_connections=40`)    |
| `oryven_demo_api`      | `0.20`       | `320 MB`   | Runs `DEMO_MODE=true` with in-memory ~500-item catalog |
| `oryven_demo_web`      | `0.10`       | `64 MB`    | Stock Nginx + static SPA                               |
| `oryven_worker`        | —            | —          | **Omitted** (no outbound emails/webhooks in demo)      |
| **Total hard cap**     | **0.50 CPU** | **640 MB** | Logs capped at `5m × 3` per container (45 MB max)      |

## Quick Start (Separate from Production)

```bash
cd infrastructure/demo
cp .env.demo.example .env.demo
# Edit .env.demo with dedicated demo passwords & DEMO_RESET_SECRET
docker compose -p oryven-demo --env-file .env.demo -f docker-compose.demo.yml up -d
```

Point your reverse proxy (e.g., `demo.oryven.dpdns.org`) to `http://127.0.0.1:8081`.

## Monthly Catalog Snapshot Update (~500 Media)

The demo never calls TMDB or AniList on visitor requests. To refresh the local ~500-media snapshot once a month (e.g., via cron on the 1st of each month):

```bash
# Option A (Recommended on VPS — zero host files/repo needed, copy-paste ready):
# Requires DEMO_CATALOG_SNAPSHOT_PATH=/var/lib/oryven/catalog-snapshot.json on demo_api
docker exec -e TMDB_API_KEY="YOUR_TMDB_API_KEY" oryven-public_demo_api \
  bun /app/scripts/generate-demo-catalog-snapshot.ts --out /var/lib/oryven/catalog-snapshot.json \
  && docker restart oryven-public_demo_api

# Option B: Using Bun directly on the host
TMDB_API_KEY="your_offline_job_key" \
  bun scripts/generate-demo-catalog-snapshot.ts \
  --out infrastructure/demo/catalog-snapshot.json

docker compose -p oryven-demo -f infrastructure/demo/docker-compose.demo.yml restart oryven_demo_api

# Option C: One-shot Docker Compose profile (no Bun needed on the host)
DEMO_TMDB_API_KEY="your_offline_job_key" ./refresh-snapshot.sh
```

If TMDB is unreachable during the monthly refresh, the script exits non-zero and preserves the previous valid `catalog-snapshot.json`.

## Automatic Reset & Monitoring

- **Built-in periodic reset**: `oryven_demo_api` automatically prunes expired ephemeral visitors every 15 minutes and runs a full idempotent reset every `DEMO_RESET_INTERVAL_MINUTES` (default: 60 min) in < 2 seconds without restarting containers.
- **Manual / cron reset**:

  ```bash
  DEMO_RESET_SECRET=... ./reset-demo.sh http://127.0.0.1:8081
  ```
- **Health & reset monitoring** (for Uptime Kuma / cron):

  ```bash
  ./healthcheck-demo.sh http://127.0.0.1:8081
  ```
