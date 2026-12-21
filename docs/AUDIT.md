# Audit

Baseline commit: `4f1c919` (branch `main`). Work branch: `revamp/v2`. Audit date: 2026-12-21.
Machine: Windows 11 Home, Intel Core i7-13620H, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU (8 GB, driver 621.47).
Toolchain: Node 24.17.0, pnpm 10.18.2, Docker 29.6.1, Supabase CLI 2.107.0 (PostgreSQL 17), Ollama 0.40.21, Python 3.11.9, uv 0.13.14.

## Definition of done (Part F)

Status as of 2026-12-21. A box is ticked only when the evidence is in the repository.

- [ ] Every Part A finding is fixed (with a regression test) or documented as a known limitation with a reason. *(6 of 14 fixed with tests, see table below)*
- [ ] Every Part A phase is implemented and every quality gate Q0-Q8 is green, recorded in `docs/PLAN.md`. *(Q0 done; Phase 1 gate green locally; Phase 2 partly done)*
- [ ] The metrics scorecard is filled with real measured values, before and after.
- [ ] Zero lint/type/security errors; coverage and mutation thresholds met; CI green. *(lint 0 errors, types green locally; coverage and mutation not yet measured; CI not yet run on GitHub)*
- [ ] Clean-clone verification done; one command starts everything.
- [ ] Independent code review and independent design review done for every phase / key screen; all findings closed.
- [ ] Model bake-offs (B.9) done; `reports/model_selection.md` and `docs/MODELS.md` complete.
- [ ] Agent skills from B.8 installed (`skills-lock.json` committed) and applied in the reviews.
- [ ] No emojis, no French, no TODO/FIXME, no debug prints, no dead code anywhere in the repository (guards pass).
- [ ] `docs/demo/demo.mp4` produced and verified frame by frame.
- [ ] README rewritten per Part E and verified by the literal walkthrough test.
- [ ] Docker stack starts with one command on a clean machine; GPU profile verified; CI smoke job green.
- [ ] History audit done (G.3).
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
| A.1.3 | Local/cloud switch mixes embedding spaces | **Confirmed** (single `vector(768)`, no model column) | **Fixed.** Migration `20261221000100_embedding_registry.sql`: `embedding_models` registry, `embedding_model_id` per chunk, dimension trigger, `activate_embedding_model` + `reindex_jobs` queue; search RPCs require `query_model_id`; `HybridSearch` throws `EmbeddingModelMismatchError` when the query model is not the active index model. Re-index worker: open (Phase 3). |
| A.1.4 | Anthropic provider missing; Groq chosen by key prefix | **Confirmed** (`client.ts`, `transcribe/route.ts`) | **Fixed.** `packages/llm/src/providers.ts`: Ollama, OpenAI-compatible, Anthropic; chosen by configuration; JSON-schema output; retries; latency/token metrics. 39 tests. Streaming: open. |
| A.1.5 | Uncalibrated confidence | **Confirmed** (`confidence.ts`) | Open (Phase 3). |
| A.1.6 | No evaluation, few tests | **Confirmed** (18 tests) | In progress: 94 unit tests + 22 pgTAP assertions. Evaluation harness: open. |
| A.1.7 | PFMEA free-form, AP by LLM | **Confirmed** | Partly fixed: `packages/quality` with deterministic AP (exhaustive 1,000-case test) and Zod PFMEA schema with repair. Not yet wired into the PFMEA route (Phase 4). |
| A.1.8 | `'english'` FTS, `llama3`, demo dashboard, French README | **Confirmed** | Default model now `qwen3.5:9b` in `.env.example` (pending bake-off); `documents.language` default now `'en'`; rest open. |
| A.1b.9 | Privilege escalation via own account row | **Confirmed**: low user saw 1 document, `UPDATE accounts SET role='admin', criticality_level='high'` was accepted, then saw 2. | **Fixed.** Migration `20261221000000_security_hardening.sql`: column-level grants, `protect_access_fields` trigger, audited `admin_set_user_access`. pgTAP `supabase/tests/database/01_access_control.test.sql`. |
| A.1b.10 | Cascade RLS correct before escalation | **Confirmed** | Kept; proven by pgTAP (low sees 1/3, medium 2/3, admin 3/3; full-text RPC never returns the high canary). Vector/hybrid RPCs: test to add with seeded embeddings (Phase 5). |
| A.1b.11 | `language` default `'fr'` vs `'english'` FTS | **Confirmed** | Default changed to `'en'`. Per-document text-search configuration: open (Phase 3). |
| A.1b.12 | Cloud API key readable by every user | **Changed.** With Supabase CLI 2.107 new tables are no longer auto-granted to API roles, so `authenticated` has no SELECT privilege on `llm_config` (`has_table_privilege` = false). The policy `USING (true)` and the plain-text column were still present, so any environment with the legacy default grants (older CLI, `auto_expose_new_tables = true`, hosted projects created before the change) exposes the key. | **Fixed regardless.** `cloud_key` column dropped; keys only in `LLM_API_KEY`; table admin-only; API returns `has_cloud_key`. pgTAP asserts the column is gone and non-admins read 0 rows. |
| A.1b.13 | SSRF via `local_url` test route | **Confirmed** (route fetched any URL) | **Fixed.** `assertAllowedLocalLlmUrl` (16 tests) used before any request, plus a matching CHECK constraint (pgTAP). |

### New findings during this audit

| # | Finding | Status |
|---|---|---|
| N1 | Manual upload (`/api/admin/documents`) never chunks or embeds: only the SharePoint sync writes `document_chunks`, so uploaded procedures are not searchable. | Open (Phase 3 ingestion pipeline). |
| N2 | `supabase/config.toml` used `project_id = "CHATBOT"`, which collides with another local Supabase project on this machine and would reuse its containers and volumes. | Fixed: `project_id = "qms-ai-assistant"`. |
| N3 | Root lint/format scripts quoted cache paths with single quotes; on Windows this created literal `'node_modules` folders in every package. | Fixed. |
| N4 | Supabase CLI scratch files (`supabase/.temp`, `.branches`, `snippets/`) were tracked. | Removed and ignored. |
| N5 | Two Supabase folders (`supabase/` with the migrations and `apps/web/supabase/` with config only) and `pnpm --filter web supabase:*` scripts that point at the second one. | Open: consolidate on `supabase/`. |

## AP table verification

`packages/quality/src/action-priority.ts` transcribes the AIAG & VDA FMEA Handbook (2019) AP table. Search on 2026-12-21 found no public page with the complete table as text.

| Cells | Status | Source |
|---|---|---|
| S 9-10, O 6-10, all D -> H | Confirmed | SMMT/VDA QMC "FMEA Alignment AIAG and VDA" (2018) extract, via search summary |
| S 9-10, O 4-5, D 7-10 -> H | Confirmed | Same |
| S 9-10, O 4-5, D 1 -> M | One secondary source agrees | fmea guides (search results) |
| S 9-10, O 2-3 (H M L L) | **Unconfirmed**: secondary sources disagree with each other | - |
| All other cells | **Unconfirmed** pending a check against the handbook itself | - |

The exhaustive test proves the code matches this transcription for all 1,000 combinations and that AP is monotonic in S, O and D; it cannot prove the transcription matches the handbook. Action for the author: compare the 25 rows in `ORACLE` (`packages/quality/src/__tests__/action-priority.test.ts`) with a licensed copy of the handbook.

## Open issues

- Re-index worker for `reindex_jobs`; real BM25; reranker; clause-aware chunking; calibrated abstention; evaluation harness (Phase 3).
- Wire `@kit/quality` into the PFMEA route; audit planner, verifier, 8D (Phase 4).
- `gitleaks` is not installed locally; the CI job runs it.
- Agent skills (B.8) not installed yet.
