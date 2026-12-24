#!/usr/bin/env bash
# Local LLM bake-off (CLAUDE.md B.9): for each candidate Ollama model, answer
# the gold questions through the chat path (hybrid search, bge reranker,
# calibrated abstention, grounded prompt, streamed answer) and run the PFMEA
# generation benchmark. Thinking is turned off for models that have a
# thinking mode: grounded answers need a fast first token.
# Results: reports/eval/answers-<slug>.json, logs in reports/llm/.
# Needs the local Supabase stack, Ollama with the candidates pulled, and the
# reranker service dependencies (services/reranker).
#   scripts/llm_bakeoff.sh                 (all candidates)
#   scripts/llm_bakeoff.sh qwen3.5-4b      (one candidate)
#   LLM_SUBSET=ci scripts/llm_bakeoff.sh   (CI subset: every fourth question
#     plus every unanswerable one; keeps one candidate under 45 minutes)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${RERANK_PORT:-8090}"
mkdir -p "$ROOT/reports/llm"

# slug | Ollama model (tags checked 2026-12-22; the gemma entry is the text-only
# model built by `pnpm models:setup`, the one the application uses)
CANDIDATES=(
  "qwen3.5-9b|qwen3.5:9b"
  "gemma4-e4b-text|qualitypilot/gemma4-e4b-text"
  "qwen3.5-4b|qwen3.5:4b"
)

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

if netstat -an 2> /dev/null | grep -q "[:.]$PORT .*LISTEN"; then
  echo "Port $PORT is already in use; set RERANK_PORT to a free port." >&2
  exit 1
fi

# The production reranker (default model of services/reranker) serves every candidate.
(cd "$ROOT/services/reranker" && RERANK_PORT="$PORT" uv run --frozen python -m reranker > "$ROOT/reports/llm/reranker.log" 2>&1) &
pid=$!
trap 'stop_service "$pid"' EXIT
for _ in $(seq 1 600); do
  curl -sf "http://127.0.0.1:$PORT/health" > /dev/null && break
  kill -0 "$pid" 2> /dev/null || { echo "reranker exited; see reports/llm/reranker.log" >&2; exit 1; }
  sleep 1
done
curl -sf "http://127.0.0.1:$PORT/health" > /dev/null || { echo "reranker not healthy; see reports/llm/reranker.log" >&2; exit 1; }

for entry in "${CANDIDATES[@]}"; do
  IFS='|' read -r slug model <<< "$entry"
  if [ "$#" -gt 0 ] && [[ ! " $* " =~ " $slug " ]]; then continue; fi
  think_args=()
  subset_args=()
  if [ -n "${LLM_SUBSET:-}" ]; then subset_args=(--subset "$LLM_SUBSET"); fi
  if ollama show "$model" 2> /dev/null | grep -qw thinking; then think_args=(--think off); fi
  echo "== $slug ($model${think_args:+, thinking off})"
  if ! pnpm --filter @kit/eval eval:answers --label "$slug" --model "$model" "${think_args[@]}" "${subset_args[@]}" \
    --reranker "http://127.0.0.1:$PORT" > "$ROOT/reports/llm/$slug.log" 2>&1; then
    echo "evaluation failed; see reports/llm/$slug.log" >&2
    tail -20 "$ROOT/reports/llm/$slug.log" >&2
    exit 1
  fi
  grep -E "abstention accuracy|PFMEA" "$ROOT/reports/llm/$slug.log"
  # Unload the model so the next candidate starts with the same free VRAM.
  curl -s "${OLLAMA_BASE_URL:-http://127.0.0.1:11434}/api/generate" -d "{\"model\":\"$model\",\"keep_alive\":0}" > /dev/null || true
done
