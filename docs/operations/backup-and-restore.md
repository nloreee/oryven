# Backup & Restore Guide

This guide covers backing up and restoring a self-hosted Oryven Docker Compose deployment (`docker-compose.prod.yml` or `docker-compose.yml`) from scratch.

## What Needs to Be Backed Up

Oryven stores all persistent state in **two Docker volumes** plus your **`.env`** file:

| Asset                      | Docker Volume / Path                                                   | Contents                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL 18 database** | `postgres-data` (`/var/lib/postgresql` in `oryven_postgres`)           | Users, libraries, watch history, collections, reviews, reminders, plugin state, audit logs, and RLS policies. |
| **Application storage**    | `storage-data` (`/var/lib/oryven` in `oryven_api` and `oryven_worker`) | Uploaded avatars, installed plugin files, and instance runtime files (`setup-token.txt` while uninitialized). |
| **Configuration**          | `.env` (on the host)                                                   | Database credentials, `TMDB_API_KEY`, `APP_URL`, `CORS_ORIGIN`, `OIDC_*`, and `ORYVEN_VERSION`.               |

> **Never copy raw PostgreSQL files while `oryven_postgres` is running.** Always use `pg_dump` for consistent database backups.

---

## 1. Backing Up PostgreSQL

### Option A — Built-in Backup Script (Recommended)

Oryven ships with [`infrastructure/scripts/backup-db.sh`](../../infrastructure/scripts/backup-db.sh), which creates a gzip-compressed logical SQL dump (`--clean --if-exists --no-owner --no-privileges`) and prunes old backups:

```sh
# Usage: ./infrastructure/scripts/backup-db.sh [output_dir] [retention_days]
./infrastructure/scripts/backup-db.sh ./backups 14
```

Environment overrides if you customized container or database names:

```sh
ORYVEN_POSTGRES_CONTAINER=oryven_postgres \
POSTGRES_USER=oryven \
POSTGRES_DB=oryven \
./infrastructure/scripts/backup-db.sh ./backups 30
```

### Option B — Direct `pg_dump` Command

```sh
mkdir -p ./backups
docker exec oryven_postgres \
  pg_dump -U "${POSTGRES_USER:-oryven}" -d "${POSTGRES_DB:-oryven}" \
  --clean --if-exists --no-owner --no-privileges \
  | gzip -9 > "./backups/oryven-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
```

---

## 2. Backing Up the Storage Volume (`storage-data`)

Archive `/var/lib/oryven` from the running `oryven_api` container (or via a helper container mounted to the volume):

```sh
docker compose -f docker-compose.prod.yml exec -T oryven_api \
  tar -czf - -C /var/lib/oryven . \
  > "./backups/oryven-storage-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
```

Also back up your `.env` file to a secure, encrypted location (such as a password manager or encrypted backup target) — **never** commit `.env` to Git.

---

## 3. Automating Daily Backups (Cron)

Add a daily cron job on your host (example: 03:30 every day, keeping 14 days of DB dumps):

```cron
30 3 * * * cd /opt/oryven && ./infrastructure/scripts/backup-db.sh /opt/oryven/backups 14 >> /var/log/oryven-backup.log 2>&1
```

Copy `./backups/` off-site (e.g. Restic, Borg, rclone, or NAS replication) so a host disk failure does not destroy both live data and backups.

---

## 4. Complete Restore From Scratch

Use this procedure to recover on a brand-new host or after wiping volumes.

### Step 1 — Prepare Compose & `.env`

Place `docker-compose.prod.yml` and your backed-up `.env` in your target directory (matching the `ORYVEN_VERSION` that produced the backup).

### Step 2 — Start Only PostgreSQL

```sh
docker compose -f docker-compose.prod.yml up -d oryven_postgres
```

Wait until PostgreSQL reports healthy:

```sh
docker compose -f docker-compose.prod.yml ps oryven_postgres
```

### Step 3 — Restore the PostgreSQL Dump

```sh
gunzip -c ./backups/oryven-oryven-<TIMESTAMP>.sql.gz \
  | docker exec -i oryven_postgres \
    psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-oryven}" -d "${POSTGRES_DB:-oryven}"
```

### Step 4 — Restore the Storage Volume (`storage-data`)

Run `oryven_migrate` first so the `oryven_app` runtime role and any missing grants are aligned, then restore `/var/lib/oryven`:

```sh
docker compose -f docker-compose.prod.yml run --rm oryven_migrate
docker compose -f docker-compose.prod.yml up -d oryven_api
docker compose -f docker-compose.prod.yml exec -T oryven_api \
  tar -xzf - -C /var/lib/oryven \
  < ./backups/oryven-storage-<TIMESTAMP>.tar.gz
```

### Step 5 — Start the Full Stack

```sh
docker compose -f docker-compose.prod.yml up -d
```

---

## 5. Typical Timings & Verification

### Expected Timings

| Instance Size                           | `pg_dump` (gzip) | `psql` Restore | Storage Archive |
| --------------------------------------- | ---------------- | -------------- | --------------- |
| Small (1–5 users, < 1,000 titles)       | 1–3 seconds      | 2–5 seconds    | < 2 seconds     |
| Medium (5–25 users, ~10,000 titles)     | 5–15 seconds     | 10–30 seconds  | 2–10 seconds    |
| Large (25+ users, 50,000+ watch events) | 15–60 seconds    | 30–120 seconds | 10–30 seconds   |

### Post-Restore Verification Checklist

1. **Container health:**

   ```sh
   docker compose -f docker-compose.prod.yml ps
   ```

   Confirm `oryven_postgres`, `oryven_api`, `oryven_worker`, and `oryven_web` are `healthy` and `oryven_migrate` exited with code `0`.
2. **HTTP health & readiness:**

   ```sh
   curl -fsS http://127.0.0.1:8080/health
   curl -fsS http://127.0.0.1:8080/ready
   curl -fsS http://127.0.0.1:8080/api/v1/system
   ```
3. **Database sanity check:**

   ```sh
   docker exec oryven_postgres psql -U "${POSTGRES_USER:-oryven}" -d "${POSTGRES_DB:-oryven}" \
     -c "SELECT status FROM instance_state; SELECT count(*) AS users FROM users; SELECT count(*) AS media FROM media_items;"
   ```

   `instance_state.status` should be `INITIALIZED`, and user/media counts should match your pre-backup instance.
4. **UI verification:** Sign in at `APP_URL`, confirm your library posters, watch history, collections, and uploaded user avatars render normally.
