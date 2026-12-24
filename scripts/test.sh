#!/usr/bin/env bash
# The local quality gate: lint, types, unit tests, database tests (pgTAP) and
# the colour, emoji and copy guards. The e2e suite runs with `pnpm test:e2e`.
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm lint
pnpm typecheck
pnpm test
pnpm test:scripts
npx supabase test db
python3 scripts/check_colors.py
python3 scripts/check_no_emoji.py
python3 scripts/check_copy.py
echo "All checks passed."
