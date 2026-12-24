#!/usr/bin/env bash
# Reranker bake-off (CLAUDE.md B.9): for each candidate, start the reranker
# service, run the retrieval evaluation in `rerank` mode, measure latency for
# 30 candidates (production) and 50 (the selection rule), record peak GPU
# memory, stop the service. Results: reports/eval/retrieval-rerank-*.json,
# reports/rerank/latency-<label>-<n>.json and reports/rerank/<label>.health.json.
# Needs the local Supabase stack and Ollama.
#   scripts/rerank_bakeoff.sh            (all candidates, GPU if available)
#   RERANK_DEVICE=cpu scripts/rerank_bakeoff.sh bge-reranker-v2-m3
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${RERANK_PORT:-8090}"
mkdir -p "$ROOT/reports/rerank"

# slug | Hugging Face repo | pinned revision (checked 2026-12-21, all Apache-2.0)
CANDIDATES=(
  "bge-reranker-v2-m3|BAAI/bge-reranker-v2-m3|953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e"
  "qwen3-reranker-0.6b|Qwen/Qwen3-Reranker-0.6B|e61197ed45024b0ed8a2d74b80b4d909f1255473"
  "mxbai-rerank-large-v2|mixedbread-ai/mxbai-rerank-large-v2|ca7e1ee484c37c0ddd8d178a9a5c33cec575c5e6"
)

# uv starts Python as a child process, which can outlive the shell job on
# Windows: stop the job, then the service this script started on PORT.
stop_service() {
  kill "$1" 2> /dev/null || true
  wait "$1" 2> /dev/null || true
  if command -v taskkill > /dev/null; then
    for p in $(netstat -ano | awk -v port=":$PORT" '$2 ~ port"$" && $4 == "LISTENING" {print $5}' | sort -u); do
      taskkill //PID "$p" //F > /dev/null 2>&1 || true
    done
  else
    pkill -f "python -m reranker" 2> /dev/null || true
  fi
}

# Refuse to start if something else already serves the port (it would be stopped above).
if netstat -an 2> /dev/null | grep -q "[:.]$PORT .*LISTEN"; then
  echo "Port $PORT is already in use; set RERANK_PORT to a free port." >&2
  exit 1
fi

for entry in "${CANDIDATES[@]}"; do
  IFS='|' read -r slug repo revision <<< "$entry"
  if [ "$#" -gt 0 ] && [[ ! " $* " =~ " $slug " ]]; then continue; fi
  device="${RERANK_DEVICE:-auto}"
  label="rerank-$slug$([ "$device" = cpu ] && echo -cpu || true)"
  echo "== $slug ($repo@${revision:0:12}, device $device)"
  (cd "$ROOT/services/reranker" && RERANK_MODEL="$repo" RERANK_REVISION="$revision" RERANK_DEVICE="$device" RERANK_PORT="$PORT" \
    uv run --frozen python -m reranker > "$ROOT/reports/rerank/$slug.log" 2>&1) &
  pid=$!
  trap 'stop_service "$pid"' EXIT
  for _ in $(seq 1 1800); do
    curl -sf "http://127.0.0.1:$PORT/health" > /dev/null && break
    kill -0 "$pid" 2> /dev/null || { echo "service exited; see reports/rerank/$slug.log"; exit 1; }
    sleep 1
  done
  # The first start downloads the weights (about 2.3 GB for bge-reranker-v2-m3).
  curl -sf "http://127.0.0.1:$PORT/health" > /dev/null || { echo "service not healthy after 30 minutes; see reports/rerank/$slug.log" >&2; exit 1; }
  if ! pnpm --filter @kit/eval eval:retrieval --label "$label" --chunker clause --reranker "http://127.0.0.1:$PORT" \
    --note "Cross-encoder $repo (revision ${revision:0:12}, device $device) over the top 30 hybrid candidates; clause chunker, BGE-M3 embedder (the active model)." \
    > "$ROOT/reports/rerank/$label.eval.log" 2>&1; then
    echo "evaluation failed; see reports/rerank/$label.eval.log" >&2
    tail -20 "$ROOT/reports/rerank/$label.eval.log" >&2
    exit 1
  fi
  grep -E "recall@5" "$ROOT/reports/rerank/$label.eval.log"
  for n in 30 50; do
    python "$ROOT/scripts/rerank_latency.py" --url "http://127.0.0.1:$PORT" --passages "$n" --out "$ROOT/reports/rerank/latency-$label-$n.json"
  done
  curl -sf "http://127.0.0.1:$PORT/health" > "$ROOT/reports/rerank/$label.health.json"
  stop_service "$pid"
  trap - EXIT
done
