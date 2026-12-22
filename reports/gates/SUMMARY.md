# Quality gate run

- Date: 2026-12-22
- Code state: commit `8ae9426` (branch `revamp/v2`); no tracked file was modified during the run.
- Machine: Windows 11 Home, Intel Core i7-13620H, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU 8 GB.
- Toolchain: Node 24.17.0, pnpm 10.18.2, Supabase CLI 2.107.0 (PostgreSQL 17, pgvector 0.8.2), Ollama 0.40.21, gitleaks 8.28.0 (Docker image).

| Gate | Command | Exit | Result | Log |
|---|---|---|---|---|
| Install | `pnpm install --frozen-lockfile` | 0 | lockfile up to date | `install.log` |
| Types | `pnpm typecheck` | 0 | 13/13 tasks | `typecheck.log` |
| Lint | `pnpm lint` | 0 | 0 errors, 3 warnings (MakerKit `<img>` in two places and one hooks dependency in the demo dashboard, removed in phase 6) | `lint.log` |
| Unit | `pnpm test` | 0 | 464 tests: llm 111, ingestion 125, quality 132, eval 86, web 10 | `unit.log` |
| Database | `npx supabase test db` | 0 | 73 pgTAP assertions in 4 files | `db.log` |
| Integration | `pnpm test:integration` | 0 | 11 tests against the local database and the real Ollama embedder | `integration.log` |
| Secrets, history | `gitleaks git` on all commits | 0 | 60 commits scanned, no leaks | `gitleaks.log` |
| Secrets, files | `gitleaks dir` on tracked and non-ignored files | 0 | no leaks | `gitleaks-tree.log` |
| Build | `pnpm --filter web build` | 0 | compiled successfully | `build.log` |
| Guards | `check_no_emoji.py`, `check_copy.py`, `check_contrast.py` | 0 | no emoji, no banned copy, 44/44 contrast pairs | `guards.log` |

The two gitleaks scans first exited 1 because Git Bash rewrote the container paths (`/repo` became `C:/Program Files/Git/repo`, so the config was not found); they were re-run with `MSYS_NO_PATHCONV=1` and pass. The file scan covers what git would commit (`git ls-files -co --exclude-standard`), copied to a temporary folder; git-ignored local files such as `apps/web/.env.local` are out of scope because they cannot be committed.

Evaluations run the same day (not gates, results in their reports): leakage 0 leaked rows in 2,270 calls with a positive control (`reports/leakage.md`); verifier accuracy 0.963 on 27 cases (`reports/verifier.md`); LLM bake-off (`reports/model_selection.md`).
