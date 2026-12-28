# Self-Hosted App Store Templates

This directory contains ready-to-use deployment templates for **Unraid**, **CasaOS / ZimaOS**, and **Umbrel**, kept aligned with the production stack in [`docker-compose.prod.yml`](../../docker-compose.prod.yml).

All templates deploy the same five-service Oryven architecture:

- `oryven_postgres` — `postgres:18-alpine` (internal only, volume `/var/lib/postgresql`)
- `oryven_migrate` — `ghcr.io/nloreee/oryven-api:<version>` (`bun ./dist/migrate.js`, exits `0`)
- `oryven_api` — `ghcr.io/nloreee/oryven-api:<version>` (internal port `3001`, volume `/var/lib/oryven`)
- `oryven_worker` — `ghcr.io/nloreee/oryven-worker:<version>` (internal port `3002`, volume `/var/lib/oryven`)
- `oryven_web` (or `web` in Umbrel) — `ghcr.io/nloreee/oryven-web:<version>` (container port `80`, default host port `8080`)

> **Important DNS Requirement:** `oryven_web` proxies `/api/`, `/api/v1/realtime/ws`, `/health`, and `/ready` to `http://oryven_api:3001` (defined in `infrastructure/docker/nginx.conf`). The API container **must** remain reachable at hostname `oryven_api` on the shared Docker network.

---

## 1. Unraid (`unraid/`)

Unraid Community Applications (CA) XML templates (`<Container version="2">`) define **one container per XML file**. Because Oryven is a multi-container stack, two options are supported:

- **Option A — Docker Compose Manager (Recommended on Unraid):** Install the _Docker Compose Manager_ plugin from Community Applications, create a new stack, and paste [`docker-compose.prod.yml`](../../docker-compose.prod.yml) alongside your `.env` values.
- **Option B — Individual CA XML Templates:**
  1. Create a shared custom Docker bridge network on Unraid: `docker network create oryven_internal`.
  2. Deploy a PostgreSQL 18 container (`postgres:18-alpine`) named `oryven_postgres` on `oryven_internal` with `/var/lib/postgresql` mapped to `/mnt/user/appdata/oryven/postgres`.
  3. Import and start the four XML templates in order:
     1. [`unraid/oryven-migrate.xml`](unraid/oryven-migrate.xml) (runs once and exits `0`)
     2. [`unraid/oryven-api.xml`](unraid/oryven-api.xml)
     3. [`unraid/oryven-worker.xml`](unraid/oryven-worker.xml)
     4. [`unraid/oryven-web.xml`](unraid/oryven-web.xml)

## 2. CasaOS / ZimaOS (`casaos/`)

File: [`casaos/docker-compose.yml`](casaos/docker-compose.yml)

1. Open the CasaOS dashboard → **App Store** → **Custom Install** → **Import** (Docker Compose).
2. Paste [`casaos/docker-compose.yml`](casaos/docker-compose.yml).
3. Update `POSTGRES_PASSWORD`, `POSTGRES_APP_PASSWORD`, `TMDB_API_KEY`, `APP_URL`, and `CORS_ORIGIN`.
4. After startup, read the one-time setup token at `/DATA/AppData/oryven/storage/setup-token.txt` and open `http://<casaos-ip>:8080/setup`.

## 3. Umbrel (`umbrel/oryven/`)

Files:

- [`umbrel/oryven/umbrel-app.yml`](umbrel/oryven/umbrel-app.yml) (`manifestVersion: 1.1`)
- [`umbrel/oryven/docker-compose.yml`](umbrel/oryven/docker-compose.yml) (uses Umbrel's `app_proxy` routing to `oryven_web_1:80`)

1. Add the app directory to a custom Umbrel Community App Store repository (or submit via PR to `getumbrel/umbrel-apps`).
2. After installation, retrieve the one-time setup token from `${APP_DATA_DIR}/storage/setup-token.txt` and complete `/setup`.
3. Provide a free `TMDB_API_KEY` in the app environment to enable TMDB search and metadata.

---

## Validation Status & Known Verification Limits

| Platform                                | Verified Locally                                                                                                                                                                                                                                                                                                                     | Cannot Be Verified Without Target OS                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **Unraid (XML)**                        | XML well-formedness (`[xml]` parser), `<Container version="2">` required elements, `<Config>` attributes (`Port`, `Path`, `Variable`), image/port/env alignment with `docker-compose.prod.yml`.                                                                                                                                      | Live import inside Unraid `dockerMan` / Community Applications UI and Unraid CA moderation bot checks. |
| **CasaOS (Compose + `x-casaos`)**       | Valid Docker Compose syntax via `docker compose -f infrastructure/templates/casaos/docker-compose.yml config --quiet`, `x-casaos` required keys (`architectures`, `main`, `icon`, `title`, `tagline`, `description`, `port_map`, `scheme`), image/port/env alignment.                                                                | Live rendering and `$AppID` path substitution inside a running CasaOS / ZimaOS dashboard.              |
| **Umbrel (`umbrel-app.yml` + Compose)** | YAML syntax parsing (`Bun.YAML.parse`), `umbrel-app.yml` `manifestVersion: 1.1` fields, Compose syntax check (`docker compose -f <app_proxy-base>.yml -f infrastructure/templates/umbrel/oryven/docker-compose.yml config --quiet` with dummy `APP_DATA_DIR`/`APP_PASSWORD` env vars), `app_proxy` `APP_HOST`/`APP_PORT` convention. | Full `umbrel-apps` CI linter (`umbrel-app-store` schema validator) and live installation on umbrelOS.  |

---

## Release Checklist: Publishing & Updating Store Templates

Follow this checklist whenever a new Oryven version (`vX.Y.Z`) is released:

1. **Bump Image Tags & Version Strings** across all templates to match `vX.Y.Z`:
   - `infrastructure/templates/unraid/oryven-web.xml` (`<Repository>`)
   - `infrastructure/templates/unraid/oryven-api.xml` (`<Repository>`)
   - `infrastructure/templates/unraid/oryven-worker.xml` (`<Repository>`)
   - `infrastructure/templates/unraid/oryven-migrate.xml` (`<Repository>`)
   - `infrastructure/templates/casaos/docker-compose.yml` (`image:` for `oryven_migrate`, `oryven_api`, `oryven_worker`, `oryven_web`)
   - `infrastructure/templates/umbrel/oryven/umbrel-app.yml` (`version:` and `releaseNotes:`)
   - `infrastructure/templates/umbrel/oryven/docker-compose.yml` (`image:` for `oryven_migrate`, `oryven_api`, `oryven_worker`, `web`)
2. **Sync New Environment Variables or Volumes:** Diff `docker-compose.prod.yml` against the previous release tag. If any required/optional env var, port, or volume changed, mirror it in all three templates.
3. **Verify Locally Before Publishing:**
   - Parse all Unraid XML files with an XML parser to confirm zero syntax errors.
   - Run `docker compose -f infrastructure/templates/casaos/docker-compose.yml config --quiet`.
   - Run `APP_DATA_DIR=/tmp/oryven APP_PASSWORD=test docker compose -f infrastructure/templates/umbrel/oryven/docker-compose.yml config --quiet`.
   - Verify no private/non-public plugin names appear in descriptions or release notes (only **Wrapped**, **ICS Calendar**, **Discord**, **Watch Providers**).
4. **Publish to External Store Repositories (when submitting upstream):**
   - **Unraid Community Applications:** Host the XML templates in a dedicated GitHub repository (or point to `main` raw URLs) and submit a CA application thread on the Unraid Forums with a valid `<Support>` thread URL.
   - **CasaOS App Store:** Open a PR against `IceWhaleTech/CasaOS-AppStore` (or your community store repo) copying `casaos/docker-compose.yml` into `Apps/Oryven/docker-compose.yml`.
   - **Umbrel App Store:** Open a PR against `getumbrel/umbrel-apps` (or a community app store repo) copying `umbrel/oryven/` and running Umbrel's repository lint workflow.
