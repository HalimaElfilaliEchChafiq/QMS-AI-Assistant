# The local quality gate: lint, types, unit tests, database tests (pgTAP) and
# the colour, emoji and copy guards. The e2e suite runs with `pnpm test:e2e`.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$steps = @(
  { pnpm lint }, { pnpm typecheck }, { pnpm test }, { pnpm test:scripts },
  { npx supabase test db },
  { python scripts/check_colors.py }, { python scripts/check_no_emoji.py }, { python scripts/check_copy.py }
)
foreach ($step in $steps) {
  & $step
  if ($LASTEXITCODE -ne 0) { throw "Check failed: $step" }
}
Write-Host 'All checks passed.'
