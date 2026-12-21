# Quality gate run

- Date: 2026-12-21
- Code state: commit `59b1ee2` (branch `revamp/v2`); the same files were tested before they were committed.
- Machine: Windows 11 Home, Intel Core i7-13620H, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU 8 GB.
- Toolchain: Node 24.17.0, pnpm 10.18.2, Supabase CLI 2.107.0 (PostgreSQL 17, pgvector 0.8.2), Docker 29.6.1, Ollama 0.40.21, gitleaks 8.28.0 (Docker image).

| Gate | Command | Exit | Result | Log |
|---|---|---|---|---|
| Install | `pnpm install --frozen-lockfile` | 0 | lockfile up to date | `install.log` |
| Types | `pnpm typecheck` | 0 | 12/12 packages | `typecheck.log` |
| Lint | `pnpm lint` | 0 | 0 errors, 3 warnings (MakerKit `<img>` in two places, one hooks dependency in the demo dashboard chart) | `lint.log` |
| Unit | `pnpm test` | 0 | 147 tests: llm 59, quality 49, ingestion 39 | `unit.log` |
| Database | `npx supabase test db` | 0 | 45 pgTAP assertions: access control 29, embedding registry 16 | `db.log` |
| Integration | `pnpm test:integration` | 0 | 9 tests against the local database; one uses the real Ollama `nomic-embed-text` embedder | `integration.log` |
| Secrets, history | `gitleaks git` on all commits | 0 | 17 commits scanned (up to `59b1ee2`), no leaks | `gitleaks.log` |
| Secrets, files | `gitleaks dir` on tracked and non-ignored files | 0 | no leaks | `gitleaks-tree.log` |
| Build | `pnpm --filter web build` | 0 | compiled successfully | `build.log` |

Note on the file scan: scanning the whole working folder reports 58 findings, all in git-ignored local files: `apps/web/.env.local` (the local Supabase demo key) and the `.next` build output (the public anon key inlined at build time). Neither can be committed, so the gate scans the files git would commit (`git ls-files -co --exclude-standard`).
