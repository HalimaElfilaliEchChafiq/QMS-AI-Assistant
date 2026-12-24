# Benchmarks for docs/PERFORMANCE.md (CLAUDE.md B.4 Q4). Needs the local
# Supabase stack, the production web server on APP_URL and Ollama.
#   scripts/bench.ps1            # k6 load test, then CPU against GPU
#   scripts/bench.ps1 k6         # k6 load test only
#   scripts/bench.ps1 cpu-gpu    # CPU against GPU only
param([ValidateSet('all', 'k6', 'cpu-gpu')][string]$What = 'all')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Force reports/perf | Out-Null
$K6Image = 'grafana/k6:2.4.0'
$AppUrl = if ($env:APP_URL) { $env:APP_URL } else { 'http://host.docker.internal:3101' }

if ($What -in 'all', 'k6') {
  $status = npx supabase status -o env | ConvertFrom-StringData
  $anon = $status.ANON_KEY.Trim('"')
  $service = $status.SERVICE_ROLE_KEY.Trim('"')
  docker run --rm --add-host=host.docker.internal:host-gateway `
    -v "${PWD}/scripts/bench:/scripts:ro" -v "${PWD}/reports/perf:/out" `
    -e "APP_URL=$AppUrl" -e "SUPABASE_URL=http://host.docker.internal:54321" `
    -e "SUPABASE_ANON_KEY=$anon" -e "SUPABASE_SERVICE_ROLE_KEY=$service" `
    $K6Image run /scripts/k6-api.js
  if ($LASTEXITCODE -ne 0) { throw 'k6 run failed' }
  python scripts/bench/k6_report.py reports/perf/k6-summary.json reports/perf/k6-api.json
  if ($LASTEXITCODE -ne 0) { throw 'k6 report failed' }
}
if ($What -in 'all', 'cpu-gpu') {
  python scripts/bench/ollama_cpu_gpu.py --out reports/perf/cpu-gpu.json
  if ($LASTEXITCODE -ne 0) { throw 'CPU against GPU benchmark failed' }
}
