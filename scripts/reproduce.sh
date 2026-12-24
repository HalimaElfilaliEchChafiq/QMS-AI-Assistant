#!/usr/bin/env bash
# Regenerates the numbers in README.md and docs/RESULTS.md (CLAUDE.md G.4).
# Needs the local Supabase stack, Ollama with the models from scripts/setup.sh,
# the reranker on RERANKER_URL and, for the benchmarks, the production web
# server on APP_URL. Times are for the RTX 5060 laptop in docs/PERFORMANCE.md.
#   scripts/reproduce.sh          # tests, evaluations, benchmarks, RESULTS.md (about 35 minutes)
#   scripts/reproduce.sh full     # also every model bake-off (several hours)
set -euo pipefail
cd "$(dirname "$0")/.."
what="${1:-default}"
RERANKER_URL="${RERANKER_URL:-http://127.0.0.1:8090}"
PY=python3
"$PY" -c '' 2> /dev/null || PY=python

step() { printf '\n== %s\n' "$1"; }

step "Tests with coverage (about 3 minutes)"
"$PY" scripts/test_summary.py

step "Separate evaluation database"
pnpm eval:db start

step "Retrieval evaluation (about 4 minutes)"
pnpm --filter @kit/eval eval:retrieval --label final --chunker clause --reranker "$RERANKER_URL"
step "Embedding bake-off (about 2 minutes)"
pnpm --filter @kit/eval eval:embeddings
step "Abstention calibration (under a minute)"
pnpm --filter @kit/eval eval:abstention --run final
step "Leakage attack (about 6 minutes)"
pnpm --filter @kit/eval eval:leakage

if [[ "$what" == "full" ]]; then
  step "Reranker bake-off (about 15 minutes)"
  bash scripts/rerank_bakeoff.sh
  step "LLM bake-off, CI subset (about 30 minutes per model)"
  LLM_SUBSET=ci bash scripts/llm_bakeoff.sh
fi

step "Load test and CPU against GPU (about 15 minutes)"
bash scripts/bench.sh

step "docs/RESULTS.md"
pnpm --filter @kit/eval results
