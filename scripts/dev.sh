#!/usr/bin/env bash
# Starts the Next.js dev server (http://localhost:3000) after checking the local services.
set -euo pipefail
cd "$(dirname "$0")/.."
npx supabase status > /dev/null 2>&1 || npx supabase start
curl -sf http://127.0.0.1:11434/api/version > /dev/null || { echo "Ollama is not running: start it, then run this again." >&2; exit 1; }
exec pnpm --filter web dev
