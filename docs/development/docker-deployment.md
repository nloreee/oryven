# Docker Deployment Guide

Oryven ships with a self-contained production Compose stack ([`docker-compose.prod.yml`](../../docker-compose.prod.yml)) and a build-from-source Compose stack ([`docker-compose.yml`](../../docker-compose.yml)) running five services on an isolated internal bridge network (`oryven_internal`):

- `oryven_postgres` — PostgreSQL 18 (`postgres:18-alpine`, **never exposed publicly**)
- `oryven_migrate` — One-shot Drizzle migration runner (`ghcr.io/nloreee/oryven-api`, exits `0` before API/worker start)
- `oryven_api` — Hono REST API, WebSocket realtime hub, and sandboxed plugin runtime (internal port `3001`)
- `oryven_worker` — PostgreSQL background job queue worker (internal port `3002`)
- `oryven_web` — Nginx serving the React PWA and proxying `/api/`, `/api/v1/realtime/ws`, `/health`, and `/ready` (published on `${ORYVEN_BIND_ADDRESS:-127.0.0.1}:${ORYVEN_PORT:-8080}:80`)

## Quick Deploy (Pre-built GHCR Images)

1. Create `.env` from `.env.example` and set strong `POSTGRES_PASSWORD`, `POSTGRES_APP_PASSWORD`, and `TMDB_API_KEY`:

   ```sh
   cp .env.example .env
   ```

2. Pull images and start the stack (`oryven_migrate` runs automatically before `oryven_api` and `oryven_worker`):

   ```sh
   docker compose -f docker-compose.prod.yml pull
   docker compose -f docker-compose.prod.yml up -d
   ```

3. Verify health:

   ```sh
   docker compose -f docker-compose.prod.yml ps
   curl -fsS http://127.0.0.1:8080/health
   curl -fsS http://127.0.0.1:8080/ready
   ```

4. Retrieve the one-time setup token and visit `http://localhost:8080/setup` to create your first admin account:

   ```sh
   docker compose -f docker-compose.prod.yml exec oryven_api cat /var/lib/oryven/setup-token.txt
   ```

## Building From Source

To build container images locally from a Git checkout instead of pulling from GHCR:

```sh
docker compose up -d --build
```

## Related Operations Guides

- [Reverse Proxy Guide (Nginx, Caddy, Traefik, NPM)](../operations/reverse-proxy.md)
- [Backup & Restore Guide](../operations/backup-and-restore.md)
- [Upgrade & Rollback Guide](upgrade-guide.md)
- [Troubleshooting Guide](../operations/troubleshooting.md)
- [Self-Hosted Store Templates (Unraid, CasaOS, Umbrel)](../../infrastructure/templates/README.md)
