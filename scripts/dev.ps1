# Starts the Next.js dev server on http://localhost:3100 after checking the local services.
# With an NVIDIA GPU it also starts the cross-encoder reranker on port 8090 (on the CPU it is too slow to use).
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
# Windows PowerShell 5.1 turns a native command's redirected stderr (npm warnings)
# into a terminating error under 'Stop', so the exit code is checked instead.
$ErrorActionPreference = 'Continue'
npx supabase status *> $null
$supabaseRunning = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $supabaseRunning) { npx supabase start; if ($LASTEXITCODE -ne 0) { throw 'supabase start failed' } }
try { Invoke-RestMethod http://127.0.0.1:11434/api/version | Out-Null } catch { throw 'Ollama is not running: start it, then run this again.' }
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $env:RERANK_PORT = '8090'
  $reranker = Start-Process -FilePath uv -ArgumentList 'run', '--frozen', 'python', '-m', 'reranker' -WorkingDirectory 'services/reranker' -NoNewWindow -PassThru
  # Until the model is loaded, search keeps the hybrid order and logs a warning.
  $env:RERANK_URL = 'http://127.0.0.1:8090'
  Write-Host 'Reranker starting on port 8090 (the first start downloads about 2.2 GB).'
} else {
  Write-Host 'No NVIDIA GPU found: answers use hybrid search without the reranker.'
}
$env:PORT = '3100'
try {
  pnpm --filter web dev
} finally {
  # Stop the reranker and the Python server uv started, so the next run finds port 8090 free.
  if ($reranker) {
    $ErrorActionPreference = 'Continue'
    taskkill /PID $reranker.Id /T /F *> $null
  }
}
