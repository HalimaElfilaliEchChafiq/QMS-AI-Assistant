# Starts the Next.js dev server (http://localhost:3000) after checking the local services.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
npx supabase status *> $null
if ($LASTEXITCODE -ne 0) { npx supabase start; if ($LASTEXITCODE -ne 0) { throw 'supabase start failed' } }
try { Invoke-RestMethod http://127.0.0.1:11434/api/version | Out-Null } catch { throw 'Ollama is not running: start it, then run this again.' }
pnpm --filter web dev
