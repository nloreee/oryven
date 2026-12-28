# Oryven Upgrade Guide (`v1.2.2` → `v1.2.3`)

This guide explains how to upgrade an existing self-hosted Oryven Docker Compose deployment to **`v1.2.3`** safely without losing data.

## 1. Before You Upgrade

1. **Back up PostgreSQL first (recommended before `v1.2.3`, mandatory if upgrading from `v1.2.0` or earlier)** using the built-in script or `pg_dump`:

   ```sh
   ./infrastructure/scripts/backup-db.sh
   ```

   > **Important (`0046_unify_follow_friendships.sql` & `0047_fix_rls_bypass_value.sql`):** Upgrading from `v1.2.2` requires no new database migrations. If upgrading from `v1.2.1`, `0047_fix_rls_bypass_value.sql` aligns RLS policies on `user_notifications` and `user_tv_ignores` (no data mutation). If upgrading from `v1.2.0` or earlier, `0046_unify_follow_friendships.sql` also migrates `user_friendships` into bidirectional `user_follows` and sets `auto_publish_activity` default to `true`. Always take a full PostgreSQL backup before upgrading.

   _(The script defaults to container `oryven_postgres`; override with `ORYVEN_POSTGRES_CONTAINER` if needed.)_
2. **Never run `docker compose down -v`** during an upgrade, as `-v` deletes the `postgres-data` and `storage-data` volumes.
3. **Preserve your `.env` file** (`OIDC_*`, `POSTGRES_*`, `TMDB_API_KEY`, `APP_URL`, `CORS_ORIGIN`, `ORYVEN_VERSION`).

## 2. Database Migrations Included in `v1.2.3`

Running `docker compose up -d --build` (or `docker compose -f docker-compose.prod.yml up -d`) automatically executes the `oryven_migrate` service before `oryven_api` and `oryven_worker` start. No new SQL migrations were added in `v1.2.3`; it applies all pending Drizzle SQL migrations (`0047` when upgrading from `v1.2.1`, `0046`–`0047` from `v1.2.0`, or `0000`–`0047` on a fresh database), including:

- `0047_fix_rls_bypass_value.sql` — Aligns `user_notifications` and `user_tv_ignores` RLS policies to check `app.bypass_rls = 'on'` so worker reminder delivery and social notifications succeed under the non-superuser `oryven_app` role.
- _(If upgrading from `v1.2.0`)_ `0046_unify_follow_friendships.sql` — Unifies accepted friendships into bidirectional `user_follows`, migrates pending friend requests into follows, and defaults `auto_publish_activity` to `true`.
- _(If upgrading from `v1.1.0`)_ `0034`–`0045` — Legal terms history, hot-query indexes, notifications inbox, ignored TV items, seasonal decorations, and release-driven media reminders.

## 3. Upgrade Steps (Docker Compose)

### Pre-built GHCR images (`docker-compose.prod.yml` / Portainer)

```sh
# Update ORYVEN_VERSION in .env (e.g., ORYVEN_VERSION=1.2.3)
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

### Building from source (`docker-compose.yml`)

```sh
git pull
docker compose up -d --build
```

Verify the stack:

```sh
docker compose ps
curl -s http://127.0.0.1:8080/health
curl -s http://127.0.0.1:8080/ready
curl -s http://127.0.0.1:8080/api/v1/system
```

Confirm that:

- `oryven_migrate` exited with code `0`.
- `oryven_postgres`, `oryven_api`, `oryven_worker`, and `oryven_web` are healthy.
- `GET /api/v1/system` reports `"version": "1.2.3"`.

## 4. Rollback

If you need to roll back:

1. Stop the application containers (**without `-v`**):

   ```sh
   docker compose stop oryven_web oryven_api oryven_worker
   ```
2. Restore the PostgreSQL backup taken in Step 1 (generated with `--clean --if-exists`):

   ```sh
   gunzip -c ./backups/oryven-oryven-<TIMESTAMP>.sql.gz | docker exec -i oryven_postgres psql -v ON_ERROR_STOP=1 -U oryven -d oryven
   ```
3. Check out the previous Git tag/commit (or revert `ORYVEN_VERSION` in `.env` for `docker-compose.prod.yml`).
4. Start the previous stack (`docker compose up -d --build` or `docker compose -f docker-compose.prod.yml up -d`).
