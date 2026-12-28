# Troubleshooting Guide

Quick diagnostics for the most common self-hosting issues when running Oryven with Docker Compose (`docker-compose.prod.yml` or `docker-compose.yml`).

---

## 1. First Boot & Setup Issues

### Cannot find the one-time setup token

If `ORYVEN_SETUP_TOKEN` is left empty in `.env`, `oryven_api` auto-generates a cryptographic token into `/var/lib/oryven/setup-token.txt` (it is never printed to container logs for security).

Read it directly from the API container:

```sh
docker compose -f docker-compose.prod.yml exec oryven_api cat /var/lib/oryven/setup-token.txt
```

If you prefer a pre-seeded token in `.env`, ensure `ORYVEN_SETUP_TOKEN` is **at least 24 characters long**.

### Login returns `403 FORBIDDEN` on a fresh instance

A fresh instance starts in `UNINITIALIZED` state. Standard login endpoints are intentionally disabled until you complete first-admin bootstrap at `http://localhost:8080/setup` (or `${APP_URL}/setup`).

### Logged in, then immediately signed out on plain HTTP (LAN IP)

In Docker (`NODE_ENV=production`), `SESSION_COOKIE_SECURE` defaults to `true`, which means browsers refuse to store the session cookie over plain `http://` (except `http://localhost`).

- **Recommended:** Serve Oryven over HTTPS via a [Reverse Proxy](reverse-proxy.md).
- **LAN-only HTTP workaround:** Set `SESSION_COOKIE_SECURE=false` in `.env`, ensure `APP_URL` and `CORS_ORIGIN` match the exact `http://<lan-ip>:8080` address, and run `docker compose -f docker-compose.prod.yml up -d`.

### Movie/TV search returns `503 Service Unavailable`

`TMDB_API_KEY` is missing or empty in `.env`. Add a free [TMDB v3 API key or v4 Read Access Token](https://www.themoviedb.org/settings/api) to `.env` and recreate the API container:

```sh
docker compose -f docker-compose.prod.yml up -d oryven_api
```

---

## 2. Volume Permissions

### `EACCES: permission denied` on `/var/lib/oryven`

Both `oryven_api` and `oryven_worker` run as the non-root Alpine user `oryven` (created via `addgroup -S oryven && adduser -S oryven -G oryven` in `Dockerfile.api` / `Dockerfile.worker`).

- **Named Docker volumes** (`storage-data:/var/lib/oryven`, the default in `docker-compose.prod.yml`) inherit the container directory ownership automatically.
- **Host bind mounts** (e.g. `./storage:/var/lib/oryven` or NAS paths on Unraid/CasaOS/Umbrel) may be owned by `root:root` on the host and block writes. Check the container UID/GID and fix ownership on the host:

```sh
# Check the UID:GID of the oryven user inside the image
docker compose -f docker-compose.prod.yml exec oryven_api id

# Apply matching ownership to your host bind-mount directory (replace UID:GID if different)
sudo chown -R 100:101 /path/to/oryven/storage
```

### PostgreSQL fails to start on a bind mount

`postgres:18-alpine` runs as `postgres` (UID `70` on Alpine) and expects `/var/lib/postgresql` to be writable by that user. Avoid mounting PostgreSQL data on network shares (NFS/SMB); use a local filesystem path or the default named Docker volume `postgres-data`.

---

## 3. Port Already in Use

If `docker compose up -d` fails with `Bind for 127.0.0.1:8080 failed: port is already allocated`:

1. Find which process is using port `8080`:

   ```sh
   # Linux
   sudo ss -tulpn | grep :8080

   # macOS
   lsof -i :8080

   # Windows (PowerShell)
   Get-NetTCPConnection -LocalPort 8080
   ```
2. Change `ORYVEN_PORT` in `.env` (for example `ORYVEN_PORT=8085`), update `APP_URL` and `CORS_ORIGIN` accordingly, and restart:

   ```sh
   docker compose -f docker-compose.prod.yml up -d
   ```

---

## 4. Which Logs & Endpoints to Inspect

Check overall container status first:

```sh
docker compose -f docker-compose.prod.yml ps
```

Inspect service-specific logs:

| Service         | Command                                                                     | What to Look For                                                                             |
| --------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Migrations**  | `docker compose -f docker-compose.prod.yml logs oryven_migrate`             | Must exit with code `0`. Password mismatches or SQL errors appear here first.                |
| **PostgreSQL**  | `docker compose -f docker-compose.prod.yml logs --tail=100 oryven_postgres` | Startup failures, disk full, or authentication errors for `oryven` / `oryven_app`.           |
| **API**         | `docker compose -f docker-compose.prod.yml logs --tail=100 oryven_api`      | Zod env validation errors on startup, TMDB timeouts, OIDC discovery failures, or RLS errors. |
| **Worker**      | `docker compose -f docker-compose.prod.yml logs --tail=100 oryven_worker`   | Reminder delivery, Web Push/SMTP errors, or job queue issues.                                |
| **Web (Nginx)** | `docker compose -f docker-compose.prod.yml logs --tail=100 oryven_web`      | `502 Bad Gateway` (means `oryven_api` is unhealthy or unreachable on `oryven_internal`).     |

Verify health and readiness endpoints:

```sh
curl -i http://127.0.0.1:8080/health
curl -i http://127.0.0.1:8080/ready
curl -i http://127.0.0.1:8080/api/v1/system
```

Temporarily increase log verbosity by setting `LOG_LEVEL=debug` in `.env` and restarting `oryven_api` / `oryven_worker`.
