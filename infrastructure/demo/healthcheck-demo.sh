#!/usr/bin/env sh
# Lightweight health & reset verification check for cron / Uptime Kuma / Beacon.
# Exits 0 if API + DB are ready and the last demo reset succeeded; non-zero otherwise.
set -eu

BASE_URL="${1:-http://127.0.0.1:8081}"

curl -fsS "${BASE_URL}/ready" >/dev/null || {
  echo "CRITICAL: Oryven demo /ready probe failed" >&2
  exit 1
}

STATUS_JSON=$(curl -fsS "${BASE_URL}/api/v1/demo/status") || {
  echo "CRITICAL: Oryven demo /api/v1/demo/status failed" >&2
  exit 1
}

echo "${STATUS_JSON}" | grep -q '"lastResetOk":true' || {
  echo "WARNING: Oryven demo lastResetOk is not true: ${STATUS_JSON}" >&2
  exit 2
}

echo "OK: Oryven demo healthy — ${STATUS_JSON}"
