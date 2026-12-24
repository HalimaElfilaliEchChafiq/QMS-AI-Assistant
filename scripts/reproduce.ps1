# Re-runs the tests, evaluations and benchmarks behind README.md and
# docs/RESULTS.md, then regenerates docs/RESULTS.md from the reports.
# Needs the local Supabase stack, Ollama with the models from scripts/setup.ps1,
# the reranker on RERANKER_URL and, for the benchmarks, the production web
# server on APP_URL. Times are for the RTX 5060 laptop in docs/PERFORMANCE.md.
#   scripts/reproduce.ps1          # about 35 minutes
#   scripts/reproduce.ps1 full     # also the reranker and LLM bake-offs (several hours)
# The default run refreshes tests, retrieval, embeddings, abstention, leakage,
# the load test and CPU against GPU. Grounded-answer, PFMEA-validity, verifier
# and VRAM rows keep their committed reports unless `full` re-runs the LLM
# bake-off; RESULTS.md shows each row's commit and whether it is still valid.
param([ValidateSet('default', 'full')][string]$What = 'default')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$RerankerUrl = if ($env:RERANKER_URL) { $env:RERANKER_URL } else { 'http://127.0.0.1:8090' }
# Git Bash, not the WSL bash.exe that `bash` can resolve to on Windows.
$GitRoot = Split-Path (Get-Command git).Source
while ($GitRoot -and -not (Test-Path (Join-Path $GitRoot 'bin\bash.exe'))) { $GitRoot = Split-Path $GitRoot }
$GitBash = if ($GitRoot) { Join-Path $GitRoot 'bin\bash.exe' } else { '' }

function Invoke-Step([string]$Title, [scriptblock]$Command) {
  Write-Output "`n== $Title"
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Title failed" }
}

Invoke-Step 'Tests with coverage (about 3 minutes)' { python scripts/test_summary.py }
Invoke-Step 'Separate evaluation database' { pnpm eval:db start }
Invoke-Step 'Retrieval evaluation (about 4 minutes)' {
  pnpm --filter '@kit/eval' eval:retrieval --label final --chunker clause --reranker $RerankerUrl
}
Invoke-Step 'Embedding bake-off (about 2 minutes)' { pnpm --filter '@kit/eval' eval:embeddings }
Invoke-Step 'Abstention calibration (under a minute)' { pnpm --filter '@kit/eval' eval:abstention --run final }
Invoke-Step 'Leakage attack (about 6 minutes)' { pnpm --filter '@kit/eval' eval:leakage }
if ($What -eq 'full') {
  if (-not $GitBash) { throw 'Git Bash not found next to git; the bake-offs need it.' }
  Invoke-Step 'Reranker bake-off (about 15 minutes)' { & $GitBash scripts/rerank_bakeoff.sh }
  Invoke-Step 'LLM bake-off, CI subset (about 30 minutes per model)' {
    $previous = $env:LLM_SUBSET
    $env:LLM_SUBSET = 'ci'
    try { & $GitBash scripts/llm_bakeoff.sh } finally { $env:LLM_SUBSET = $previous }
  }
}
Invoke-Step 'Load test and CPU against GPU (about 15 minutes)' { & (Join-Path $PSScriptRoot 'bench.ps1') }
Invoke-Step 'docs/RESULTS.md' { pnpm --filter '@kit/eval' results }
