#!/usr/bin/env sh
# Triggers an immediate idempotent demo reset without restarting containers.
# Usage: DEMO_RESET_SECRET=... ./reset-demo.sh [http://127.0.0.1:8081]
set -eu

BASE_URL="${1:-http://127.0.0.1:8081}"
if [ -z "${DEMO_RESET_SECRET:-}" ]; then
  echo "ERROR: DEMO_RESET_SECRET must be set" >&2
  exit 1
fi

RESPONSE=$(curl -fsS -X POST \
  -H "Authorization: Bearer ${DEMO_RESET_SECRET}" \
  "${BASE_URL}/api/v1/demo/reset") || {
  echo "ERROR: Demo reset failed against ${BASE_URL}" >&2
  exit 1
}

echo "Demo reset succeeded: ${RESPONSE}"
