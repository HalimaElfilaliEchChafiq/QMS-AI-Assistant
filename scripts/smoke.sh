#!/usr/bin/env bash
# Smoke test of a running Docker stack (docker compose up): the one-shot jobs
# succeeded, the web app answers, a demo user can sign in, and row-level
# security gives a low-clearance user fewer documents than an admin. It also
# checks CORS as a browser sees it: the web app's origin may call the Supabase
# APIs, any other origin may not (a script alone would not notice a missing header).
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

# Preflight of the browser's sign-in call; prints the allowed origin, if any.
allowed_origin() {
  curl -s -o /dev/null -D - -X OPTIONS "$API/auth/v1/token?grant_type=password" -H "Origin: $1" \
    -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: apikey, content-type' |
    tr -d '\r' | sed -n 's/^[Aa]ccess-[Cc]ontrol-[Aa]llow-[Oo]rigin: //p'
}
if [ "$(allowed_origin "$WEB")" != "$WEB" ]; then echo "FAIL: the gateway does not allow CORS from $WEB"; exit 1; fi
if [ -n "$(allowed_origin https://example.org)" ]; then echo "FAIL: the gateway allows CORS from another origin"; exit 1; fi
echo "OK CORS: $WEB allowed, other origins refused"

# The chat reads its Ollama URL from llm_config; inside the stack it must be the service.
llm_url=$(docker compose exec -T db psql -U postgres -At -c "select local_url from public.llm_config where id = 1" | tr -d '\r')
if [ "$llm_url" != "http://ollama:11434" ]; then echo "FAIL: llm_config.local_url is '$llm_url', not the ollama service"; exit 1; fi
echo "OK chat model URL: $llm_url"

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
