#!/usr/bin/env bash
# Smoke test of a running Docker stack (docker compose up): the one-shot jobs
# succeeded, the web app answers, a demo user can sign in, and row-level
# security gives a low-clearance user fewer documents than an admin.
# Usage: scripts/smoke.sh [timeout seconds, default 1200]
set -euo pipefail
cd "$(dirname "$0")/.."
TIMEOUT=${1:-1200}
# python3 on Linux and macOS; on Windows (Git Bash) python3 may be the Store stub.
PY=python3
"$PY" -c '' 2> /dev/null || PY=python
WEB=http://localhost:3100
API=http://localhost:54341
ANON=$(docker compose config --format json | "$PY" -c "import json,sys; print(json.load(sys.stdin)['services']['web']['environment']['SUPABASE_ANON_KEY'])" | tr -d '\r')
PASSWORD=QualityPilot-demo-2026

deadline=$((SECONDS + TIMEOUT))
until curl -sf -o /dev/null "$WEB/auth/sign-in"; do
  for job in migrate models seed; do
    state=$(docker compose ps -a --format '{{.State}} {{.ExitCode}}' "$job" 2>/dev/null || true)
    case "$state" in exited\ 0 | "" | running* | created*) ;; *) echo "FAIL: $job $state"; docker compose logs "$job" | tail -40; exit 1 ;; esac
  done
  if ((SECONDS > deadline)); then echo "FAIL: $WEB did not answer within $TIMEOUT s"; exit 1; fi
  sleep 5
done
echo "OK web: $WEB/auth/sign-in answers"

token() {
  curl -sf "$API/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1@atlas-components.example\",\"password\":\"$PASSWORD\"}" |
    "$PY" -c "import json,sys; print(json.load(sys.stdin)['access_token'])" | tr -d '\r'
}
documents() {
  curl -sf "$API/rest/v1/documents?select=id" -H "apikey: $ANON" -H "Authorization: Bearer $1" |
    "$PY" -c "import json,sys; print(len(json.load(sys.stdin)))" | tr -d '\r'
}
admin=$(documents "$(token maya.okafor)")
low=$(documents "$(token lena.brandt)")
echo "documents visible: admin $admin, low clearance $low"
if [ "$admin" -eq 0 ] || [ "$low" -ge "$admin" ]; then echo "FAIL: expected 0 < low < admin"; exit 1; fi
echo "OK smoke test passed"
