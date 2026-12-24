#!/usr/bin/env bash
# Benchmarks for docs/PERFORMANCE.md (CLAUDE.md B.4 Q4). Needs the local
# Supabase stack, the production web server on APP_URL and Ollama.
#   scripts/bench.sh            # k6 load test, then CPU against GPU
#   scripts/bench.sh k6         # k6 load test only
#   scripts/bench.sh cpu-gpu    # CPU against GPU only
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p reports/perf
what="${1:-all}"
K6_IMAGE="grafana/k6:2.4.0"
# python3 on Linux and macOS; on Windows (Git Bash) python3 may be the Store stub.
PY=python3
"$PY" -c '' 2> /dev/null || PY=python

if [[ "$what" == "all" || "$what" == "k6" ]]; then
  # Read the two keys from the CLI's KEY="value" lines; nothing is evaluated.
  status=$(npx supabase status -o env)
  key() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}\r\{0,1\}$/\1/p"; }
  ANON_KEY=$(key ANON_KEY)
  SERVICE_ROLE_KEY=$(key SERVICE_ROLE_KEY)
  [[ -n "$ANON_KEY" && -n "$SERVICE_ROLE_KEY" ]] || { echo "supabase status gave no keys: is the local stack running?" >&2; exit 1; }
  # Git Bash on Windows: a Windows path for the mounts, and no rewriting of the container paths.
  here=$(pwd -W 2> /dev/null || pwd)
  MSYS_NO_PATHCONV=1 docker run --rm --add-host=host.docker.internal:host-gateway \
    -v "$here/scripts/bench:/scripts:ro" -v "$here/reports/perf:/out" \
    -e APP_URL="${APP_URL:-http://host.docker.internal:3101}" \
    -e SUPABASE_URL="http://host.docker.internal:54321" \
    -e SUPABASE_ANON_KEY="$ANON_KEY" -e SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
    "$K6_IMAGE" run /scripts/k6-api.js
  "$PY" scripts/bench/k6_report.py reports/perf/k6-summary.json reports/perf/k6-api.json
fi
if [[ "$what" == "all" || "$what" == "cpu-gpu" ]]; then
  "$PY" scripts/bench/ollama_cpu_gpu.py --out reports/perf/cpu-gpu.json
fi
