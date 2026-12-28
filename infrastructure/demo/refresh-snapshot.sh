#!/usr/bin/env sh
# Monthly demo catalog snapshot updater (~500 popular TMDB movies/TV + AniList anime).
# Uses the one-shot Docker Compose profile so Bun does not need to be installed on the host.
#
# Usage:
#   DEMO_TMDB_API_KEY="your_tmdb_key" ./refresh-snapshot.sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "${SCRIPT_DIR}"

if [ -z "${DEMO_TMDB_API_KEY:-}" ]; then
  echo "ERROR: DEMO_TMDB_API_KEY must be set" >&2
  exit 1
fi

docker compose -p oryven-demo --profile snapshot -f docker-compose.demo.yml run --rm demo_snapshot_refresh
docker compose -p oryven-demo -f docker-compose.demo.yml restart oryven_demo_api

echo "Demo catalog snapshot refreshed and oryven_demo_api restarted."
