#!/usr/bin/env bash
# Starts the Next.js dev server on http://localhost:3100 after checking the local services.
# With an NVIDIA GPU it also starts the cross-encoder reranker on port 8090 (on the CPU it is too slow to use).
set -euo pipefail
cd "$(dirname "$0")/.."
npx supabase status > /dev/null 2>&1 || npx supabase start
curl -sf http://127.0.0.1:11434/api/version > /dev/null || { echo "Ollama is not running: start it, then run this again." >&2; exit 1; }
if command -v nvidia-smi > /dev/null; then
  (cd services/reranker && RERANK_PORT=8090 uv run --frozen python -m reranker) &
  trap 'kill $! 2> /dev/null || true' EXIT
  export RERANK_URL=http://127.0.0.1:8090
  echo "Reranker starting on port 8090 (the first start downloads about 2.2 GB)."
else
  echo "No NVIDIA GPU found: answers use hybrid search without the reranker."
fi
PORT=3100 pnpm --filter web dev
