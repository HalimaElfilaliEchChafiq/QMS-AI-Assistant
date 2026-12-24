#!/usr/bin/env bash
# Native development setup (macOS, Linux, WSL). Docker users: `docker compose up --build` instead.
# Installs dependencies, starts the local Supabase stack, writes its keys into
# apps/web/.env.local, pulls the Ollama models and loads the demo data.
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in node pnpm docker ollama; do
  command -v "$tool" > /dev/null || { echo "Missing $tool: see README, Prerequisites." >&2; exit 1; }
done
pnpm install --frozen-lockfile
[ -f apps/web/.env.local ] || cp .env.example apps/web/.env.local
npx supabase start
status=$(npx supabase status -o env)
value() { printf '%s\n' "$status" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p"; }
set_env() { # name value: replace the line in apps/web/.env.local, or append it
  if grep -q "^$1=" apps/web/.env.local; then
    sed -i.bak "s#^$1=.*#$1=$2#" apps/web/.env.local && rm -f apps/web/.env.local.bak
  else
    printf '%s=%s\n' "$1" "$2" >> apps/web/.env.local
  fi
}
set_env NEXT_PUBLIC_SUPABASE_URL "$(value API_URL)"
set_env NEXT_PUBLIC_SUPABASE_ANON_KEY "$(value ANON_KEY)"
set_env SUPABASE_SERVICE_ROLE_KEY "$(value SERVICE_ROLE_KEY)"
pnpm models:setup
pnpm --filter @kit/eval seed:demo
echo "Setup done. Start the app with scripts/dev.sh and open http://localhost:3000."
