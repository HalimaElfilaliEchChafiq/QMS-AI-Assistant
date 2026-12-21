# Audit

Baseline commit: `4f1c919` (branch `main`). Work branch: `revamp/v2`. Audit date: 2026-12-21.
Machine: Windows 11 Home, Intel Core i7-13620H, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU (8 GB, driver 621.47).
Toolchain: Node 24.17.0, pnpm 10.18.2, Docker 29.6.1, Supabase CLI 2.107.0 (PostgreSQL 17), Ollama 0.40.21, Python 3.11.9, uv 0.13.14.

## Definition of done (Part F)

Status as of 2026-12-21. A box is ticked only when the evidence is in the repository.

- [ ] Every Part A finding is fixed (with a regression test) or documented as a known limitation with a reason. *(8 of 14 Part A findings fixed with tests, plus new finding N1; see table below)*
- [ ] Every Part A phase is implemented and every quality gate Q0-Q8 is green, recorded in `docs/PLAN.md`. *(Q0 done; phases 1-2 green locally; phase 3 started)*
- [ ] The metrics scorecard is filled with real measured values, before and after.
- [ ] Zero lint/type/security errors; coverage and mutation thresholds met; CI green. *(locally: lint 0 errors, types, 147 unit, 45 pgTAP, 9 integration tests, gitleaks and build all pass, see `reports/gates/SUMMARY.md`; coverage and mutation not yet measured; CI not yet run on GitHub because nothing is pushed)*
- [ ] Clean-clone verification done; one command starts everything.
- [ ] Independent code review and independent design review done for every phase / key screen; all findings closed.
- [ ] Model bake-offs (B.9) done; `reports/model_selection.md` and `docs/MODELS.md` complete.
- [ ] Agent skills from B.8 installed (`skills-lock.json` committed) and applied in the reviews.
- [ ] No emojis, no French, no TODO/FIXME, no debug prints, no dead code anywhere in the repository (guards pass).
- [ ] `docs/demo/demo.mp4` produced and verified frame by frame.
- [ ] README rewritten per Part E and verified by the literal walkthrough test.
- [ ] Docker stack starts with one command on a clean machine; GPU profile verified; CI smoke job green.
- [ ] History audit done (G.3). *(gitleaks on all 17 commits: no leaks; trufflehog not yet run)*
- [ ] Final summary at the top of this file.

## Baseline (Q0)

Commands run on the baseline commit; full logs in `reports/baseline/`.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK (20.5 s) |
| `pnpm typecheck` | OK, 10 packages |
| `pnpm lint` | **Fails.** `web`: 25 problems (23 errors, 2 warnings). `@kit/llm` and `@kit/ingestion`: ESLint aborts (no flat config). |
| `pnpm test` | Unit: 18 chunking tests pass. It also runs the MakerKit Playwright suite, which fails (7 failed, 1 did not run) without a running app, then blocks on the Playwright HTML report server. |
| `reports/baseline/sql/repro_escalation.sql` on the original 9 migrations | Escalation reproduced, see A.1b.9. Output in `reports/baseline/escalation_repro.txt`. |

## Part A findings, re-verified on this machine

| # | Finding | Status here | Resolution |
|---|---|---|---|
| A.1.1 | CI red: lint fails in 3 packages | **Confirmed** (exact output above) | **Fixed.** Flat configs added; all lint errors fixed; `pnpm lint` reports 0 errors. Unit tests run in CI; e2e split into `pnpm test:e2e`. |
| A.1.2 | "BM25" is `ts_rank_cd` | **Confirmed** (`20250621050000_hybrid_search_functions.sql`) | Open (Phase 3). |
| A.1.3 | Local/cloud switch mixes embedding spaces | **Confirmed** (single `vector(768)`, no model column) | **Fixed.** Migration `20261221000100_embedding_registry.sql`: `embedding_models` registry, `embedding_model_id` per chunk, dimension trigger; search RPCs require `query_model_id`; the query embedder is built from the active registry row, and a mismatched or unreachable embedder degrades to lexical search instead of mixing spaces. Model switch = `request_embedding_model_switch` -> `runReindexJob` worker -> `complete_reindex_job`, which activates only when every chunk uses the new model. Tests: pgTAP `02_embedding_registry.test.sql`, integration `pipeline.int.test.ts` (re-index round trip). |
| A.1.4 | Anthropic provider missing; Groq chosen by key prefix | **Confirmed** (`client.ts`, `transcribe/route.ts`) | **Fixed.** `packages/llm/src/providers.ts`: Ollama, OpenAI-compatible, Anthropic; chosen by configuration; JSON-schema output; timeouts; retries on network errors and retryable statuses only; latency/token metrics. 59 tests in `@kit/llm`. Streaming: open. |
| A.1.5 | Uncalibrated confidence | **Confirmed** (`confidence.ts`) | Open (Phase 3). |
| A.1.6 | No evaluation, few tests | **Confirmed** (18 tests) | In progress: 147 unit tests, 45 pgTAP assertions, 9 integration tests. Evaluation harness: open. |
| A.1.7 | PFMEA free-form, AP by LLM | **Confirmed** | **Fixed** for generation: the PFMEA route requests schema-constrained JSON, validates and repairs rows with Zod, and computes AP in code from the configured table (`AP_TABLE_PATH`); reports store rows, invalid rows and the AP table id. Open: editable grid and Excel export (phases 4 and 6). |
| A.1.8 | `'english'` FTS, `llama3`, demo dashboard, French README | **Confirmed** | Default model now `qwen3.5:9b` in `.env.example` (pending bake-off); `documents.language` default now `'en'`; rest open. |
| A.1b.9 | Privilege escalation via own account row | **Confirmed**: low user saw 1 document, `UPDATE accounts SET role='admin', criticality_level='high'` was accepted, then saw 2. | **Fixed.** Migration `20261221000000_security_hardening.sql`: column-level grants, `protect_access_fields` trigger, audited `admin_set_user_access`. pgTAP `supabase/tests/database/01_access_control.test.sql`. |
| A.1b.10 | Cascade RLS correct before escalation | **Confirmed** | Kept; proven by pgTAP (low sees 1/3, medium 2/3, admin 3/3; full-text, vector and hybrid RPCs never return the high canary to a low user) and by integration tests through the application search class, including the lexical fallback. The >= 500 adversarial-query measurement is open (phase 5). |
| A.1b.11 | `language` default `'fr'` vs `'english'` FTS | **Confirmed** | Default changed to `'en'`. Per-document text-search configuration: open (Phase 3). |
| A.1b.12 | Cloud API key readable by every user | **Changed.** With Supabase CLI 2.107 new tables are no longer auto-granted to API roles, so `authenticated` has no SELECT privilege on `llm_config` (`has_table_privilege` = false). The policy `USING (true)` and the plain-text column were still present, so any environment with the legacy default grants (older CLI, `auto_expose_new_tables = true`, hosted projects created before the change) exposes the key. | **Fixed regardless.** `cloud_key` column dropped; keys only in `LLM_API_KEY`; table admin-only; API returns `has_cloud_key`. pgTAP asserts the column is gone and non-admins read 0 rows. |
| A.1b.13 | SSRF via `local_url` test route | **Confirmed** (route fetched any URL) | **Fixed.** `assertAllowedLocalLlmUrl` (allowed hosts, port 11434 only; 23 tests) used before any request, plus a matching CHECK constraint (pgTAP). |

### New findings during this audit

| # | Finding | Status |
|---|---|---|
| N1 | Manual upload (`/api/admin/documents`) never chunks or embeds: only the SharePoint sync writes `document_chunks`, so uploaded procedures are not searchable. | **Fixed.** `packages/ingestion/src/pipeline.ts` is used by the upload route and the SharePoint sync; each document records `ingestion_status`, `chunk_count`, `ingestion_error`. Integration tests prove an ingested document is found by search, re-ingestion replaces chunks, and failures are recorded; one test uses the real Ollama embedder and finds the document from a paraphrased question. |
| N2 | `supabase/config.toml` used `project_id = "CHATBOT"`, which collides with another local Supabase project on this machine and would reuse its containers and volumes. | Fixed: `project_id = "qms-ai-assistant"`. |
| N3 | Root lint/format scripts quoted cache paths with single quotes; on Windows this created literal `'node_modules` folders in every package. | Fixed. |
| N4 | Supabase CLI scratch files (`supabase/.temp`, `.branches`, `snippets/`) were tracked. | Removed and ignored. |
| N6 | The search API accepted `dateFrom`/`dateTo` filters that were never applied (the old code said so in a comment). | Fixed: the parameters are removed rather than silently ignored. |
| N7 | Audit-trail rows can be inserted by any authenticated user for their own `user_id` (policy `audit_trail_insert`), so a user can add misleading entries about themselves. | Open: move audit writes to `SECURITY DEFINER` functions or the service role (phase 5). |
| N5 | Two Supabase folders (`supabase/` with the migrations and `apps/web/supabase/` with config only) and `pnpm --filter web supabase:*` scripts that point at the second one. | Open: consolidate on `supabase/`. |

## Action Priority table

Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.

The table is in `packages/quality/data/ap-table.aiag-vda-2019.json`. It was built on 2026-12-21 by majority vote over eight public sources; a tie goes to the higher priority. 11 of the 1,000 cells are contested, and each one has a note with its vote count. The largest disagreement is severity 9-10, occurrence 2-3, detection 2-4: four table sources give Low, and three example or summary pages give High. The table uses Low. Sources, exclusions and the reasoning are in [ADR 0005](adr/0005-action-priority-table.md). The tests read the data file and check the majority rule, the notes, all 1,000 combinations and monotonicity. An organisation with a licensed handbook replaces the table with `AP_TABLE_PATH`, without changing code.

## Independent reviews (B.5)

| Date | Scope | Score | Findings | Outcome |
|---|---|---|---|---|
| 2026-12-21 | Phases 1-2 and the first quality package (commits up to `cd1459b`) | 5/10 | 20 (1 critical: the registry migration left only the legacy model active, which broke search and ingestion) | All 20 addressed in `3d20df8`, `bad298f`, `3deb5bf`, `59b1ee2`; see the closure table below |

## Open issues

- Real BM25, reranker, clause-aware chunking, per-document text-search configuration, calibrated abstention, evaluation harness, streaming (phase 3).
- `nomic-embed-text` expects `search_query:` / `search_document:` prefixes; they are not applied yet (phase 3, measured on the gold set).
- PFMEA grid and Excel export, audit planner, verifier, 8D (phase 4).
- N5 (two Supabase folders) and N7 (audit trail forgeable by its own user).
- `runReindexJob` is a library function exercised by the integration tests; nothing in the app runs it yet, and no admin screen requests a model switch. A runner (script and admin action) comes with the embedding bake-off in phase 3.
- A chunk ingested after the last re-index batch makes `complete_reindex_job` fail with `55000`; the job is marked failed and must be requested again. Acceptable for now; a retry loop is planned with the background worker.
- Agent skills (B.8) not installed yet.
