#!/usr/bin/env bash
set -euo pipefail

URL="${1:-${ORYVEN_SHOWCASE_URL:-http://127.0.0.1:8091}}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> [1/2] Capturing live desktop & mobile UI scenes from ${URL} ..."
node "${SCRIPT_DIR}/capture.cjs" --url "${URL}"

echo "==> [2/2] Rendering 1920x1080 60fps trailer, captions, SRT, audio master & QA frames ..."
python3 "${SCRIPT_DIR}/render.py"

echo "==> Deliverables ready in tools/showcase/output/"
ls -lh "${SCRIPT_DIR}/output/"
