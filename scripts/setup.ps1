# Native development setup on Windows (Windows PowerShell 5.1 or PowerShell 7). Docker users: `docker compose up --build` instead.
# Installs dependencies, starts the local Supabase stack, writes its keys into
# apps/web/.env.local, pulls the Ollama models and loads the demo data.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
foreach ($tool in 'node', 'pnpm', 'docker', 'ollama') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Missing ${tool}: see README, Prerequisites." }
}
function Invoke-Step([scriptblock] $Step) {
  & $Step
  if ($LASTEXITCODE -ne 0) { throw "Step failed: $Step" }
}
Invoke-Step { pnpm install --frozen-lockfile }
$envFile = 'apps/web/.env.local'
if (-not (Test-Path $envFile)) { Copy-Item .env.example $envFile }
Invoke-Step { npx supabase start }
$status = @{}
foreach ($line in (npx supabase status -o env)) {
  if ($line -match '^([A-Z_]+)="?([^"]*)"?$') { $status[$Matches[1]] = $Matches[2] }
}
$values = [ordered]@{
  NEXT_PUBLIC_SUPABASE_URL      = $status.API_URL
  NEXT_PUBLIC_SUPABASE_ANON_KEY = $status.ANON_KEY
  SUPABASE_SERVICE_ROLE_KEY     = $status.SERVICE_ROLE_KEY
}
$lines = [System.Collections.Generic.List[string]](Get-Content $envFile)
foreach ($name in $values.Keys) {
  $index = $lines.FindIndex({ param($l) $l.StartsWith("$name=") })
  if ($index -ge 0) { $lines[$index] = "$name=$($values[$name])" } else { $lines.Add("$name=$($values[$name])") }
}
# UTF-8 without a byte-order mark on both PowerShell 5.1 and 7 (5.1 has no utf8NoBOM).
[System.IO.File]::WriteAllLines((Join-Path (Get-Location) $envFile), $lines, (New-Object System.Text.UTF8Encoding $false))
Invoke-Step { pnpm models:setup }
Invoke-Step { pnpm --filter '@kit/eval' seed:demo }
Write-Host 'Setup done. Start the app with scripts/dev.ps1 and open http://localhost:3100.'
