# Regenerates the numbers in README.md and docs/RESULTS.md (CLAUDE.md G.4).
# Needs the local Supabase stack, Ollama with the models from scripts/setup.ps1,
# the reranker on RERANKER_URL and, for the benchmarks, the production web
# server on APP_URL. Times are for the RTX 5060 laptop in docs/PERFORMANCE.md.
#   scripts/reproduce.ps1          # tests, evaluations, benchmarks, RESULTS.md (about 35 minutes)
#   scripts/reproduce.ps1 full     # also every model bake-off (several hours)
param([ValidateSet('default', 'full')][string]$What = 'default')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$RerankerUrl = if ($env:RERANKER_URL) { $env:RERANKER_URL } else { 'http://127.0.0.1:8090' }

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
  Invoke-Step 'Reranker bake-off (about 15 minutes)' { bash scripts/rerank_bakeoff.sh }
  Invoke-Step 'LLM bake-off, CI subset (about 30 minutes per model)' {
    $env:LLM_SUBSET = 'ci'
    bash scripts/llm_bakeoff.sh
  }
}
Invoke-Step 'Load test and CPU against GPU (about 15 minutes)' { & (Join-Path $PSScriptRoot 'bench.ps1') }
Invoke-Step 'docs/RESULTS.md' { pnpm --filter '@kit/eval' results }
