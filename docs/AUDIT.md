# Audit

Baseline commit: `4f1c919` (branch `main`). Work branch: `revamp/v2`. Audit date: 2026-12-21.
Machine: Windows 11 Home, Intel Core i7-13620H, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU (8 GB, driver 621.47).
Toolchain: Node 24.17.0, pnpm 10.18.2, Docker 29.6.1, Supabase CLI 2.107.0 (PostgreSQL 17), Ollama 0.40.21, Python 3.11.9, uv 0.13.14.

## Summary

The original project was a MakerKit starter with a RAG chat, free-form PFMEA and audit outputs, no evaluation and a red CI. Two critical database flaws let any signed-in user raise their own clearance and read the cloud API key. Version 2.0.0 closes both, rebuilds retrieval and measures it, turns PFMEA, audit, verifier and 8D outputs into validated structured data with Action Priority computed by code, and replaces the demo dashboard with a quality cockpit. Every value below comes from a saved report listed in `docs/RESULTS.md` (commit, command, date) or from `reports/`.

| Metric | Original project | Version 2.0.0 |
|---|---|---|
| CI | red: lint failed in 3 packages | lint, types, unit, pgTAP, eval subset, e2e role tests, Docker smoke and link check in one workflow; all pass locally |
| Privilege escalation through one's own account row | possible (reproduced) | blocked; 139 pgTAP assertions pass |
| Secrets readable by non-admin users | cloud API key readable by every user | none: the key lives only in a server environment variable |
| Criticality leakage | not measured | 0 restricted rows in 16,061 adversarial calls |
| Tests | 18 unit tests (chunking) | 1,169: 1,030 unit, 139 pgTAP; line coverage 92 to 99 %, branch coverage 88 to 96 % on llm, ingestion, quality and eval |
| Mutation score on the core algorithms | not measured | 72.97 to 95.30 % per file, threshold 70 % (`reports/mutation/summary.md`) |
| Retrieval recall@5 / MRR@10 | 0.882 / 0.721 | 0.987 [0.967, 1.000] / 0.904 [0.868, 0.937] with the reranker |
| Citation precision (document / passage) | not measured | 0.823 / 0.613 on the CI subset (target 0.9 not reached) |
| Abstention decision accuracy | 0.717 (similarity rule) | 0.863 [0.816, 0.906], calibrated (target 0.9 not reached) |
| PFMEA rows schema-valid, first try / after repair | not measured (free text) | 1.000 / 1.000 |
| Action Priority correctness | written by the language model | computed by code; all 1,000 combinations tested |
| Answer latency p95, first token / full answer | not measured | 2.0 s / 2.8 s (targets 1.5 s / 6 s; first-token target not reached) |
| Free GPU memory with all models loaded | 558 MiB | 2,097 MiB |

The targets that were not reached are listed under "Open issues" with the measured values and the reasons.

## Baseline

Commands run on the baseline commit; full logs in `reports/baseline/`.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK (20.5 s) |
| `pnpm typecheck` | OK, 10 packages |
| `pnpm lint` | **Fails.** `web`: 25 problems (23 errors, 2 warnings). `@kit/llm` and `@kit/ingestion`: ESLint aborts (no flat config). |
| `pnpm test` | Unit: 18 chunking tests pass. It also runs the MakerKit Playwright suite, which fails (7 failed, 1 did not run) without a running app, then blocks on the Playwright HTML report server. |
| `reports/baseline/sql/repro_escalation.sql` on the original 9 migrations | Escalation reproduced, see A.1b.9. Output in `reports/baseline/escalation_repro.txt`. |

## Original audit findings, re-verified on this machine

| # | Finding | Status here | Resolution |
|---|---|---|---|
| A.1.1 | CI red: lint fails in 3 packages | **Confirmed** (exact output above) | **Fixed.** Flat configs added; all lint errors fixed; `pnpm lint` reports 0 errors. Unit tests run in CI; e2e split into `pnpm test:e2e`. |
| A.1.2 | "BM25" is `ts_rank_cd` | **Confirmed** (`20250621050000_hybrid_search_functions.sql`); also AND semantics: lexical recall@5 = 0.289 | **Fixed**: Okapi BM25 in SQL (`20261221000400_bm25.sql`, ADR 0006), pgTAP with hand-computed scores, lexical recall@5 0.988 (`reports/eval.md`). |
| A.1.3 | Local/cloud switch mixes embedding spaces | **Confirmed** (single `vector(768)`, no model column) | **Fixed.** Migration `20261221000100_embedding_registry.sql`: `embedding_models` registry, `embedding_model_id` per chunk, dimension trigger; search RPCs require `query_model_id`; the query embedder is built from the active registry row, and a mismatched, wrong-size or unreachable embedder degrades to lexical search instead of mixing spaces; chunks of several dimensions share one column with a partial HNSW index per dimension (ADR 0013). Model switch = `request_embedding_model_switch` -> `runReindexJob` worker -> `complete_reindex_job`, which activates only when every chunk uses the new model. Tests: pgTAP `02_embedding_registry.test.sql`, integration `pipeline.int.test.ts` (re-index round trip). |
| A.1.4 | Anthropic provider missing; Groq chosen by key prefix | **Confirmed** (`client.ts`, `transcribe/route.ts`) | **Fixed.** `packages/llm/src/providers.ts`: Ollama, OpenAI-compatible, Anthropic; chosen by configuration; JSON-schema output; timeouts; retries on network errors and retryable statuses only; latency/token metrics. Streaming for all three providers (NDJSON / server-sent events, retries only before the first token, time to first token logged) and `POST /api/chat` with `stream: true`. 109 tests in `@kit/llm`. |
| A.1.5 | Uncalibrated confidence | **Confirmed** (`confidence.ts`) | **Fixed.** Logistic regression over reranker and retrieval features, fitted and cross-validated by `eval:abstention` (ADR 0008): out-of-fold abstention accuracy 0.941, Brier 0.051, ECE 0.053 with nomic embeddings, 0.909 [0.79, 1.00], Brier 0.054, ECE 0.025 after the refit on BGE-M3 (ADR 0013), reliability table in `reports/abstention.md`; the old guard never abstained (0.000). The route answers with a fixed sentence without calling the model when abstention refuses. Tested in `abstention.test.ts`, `abstention-loader.test.ts`, `logistic.test.ts`. Limitation: 116 synthetic queries. |
| A.1.6 | No evaluation, few tests | **Confirmed** (18 tests) | In progress: 147 unit tests, 45 pgTAP assertions, 9 integration tests. Evaluation harness: open. |
| A.1.7 | PFMEA free-form, AP by LLM | **Confirmed** | **Fixed** for generation: the PFMEA route requests schema-constrained JSON, validates and repairs rows with Zod, and computes AP in code from the configured table (`AP_TABLE_PATH`); reports store rows, invalid rows and the AP table id. Excel export in the AIAG-VDA form layout added (`packages/quality/src/pfmea-export.ts`, read back in tests). Open: editable grid (phase 6). |
| A.1.8 | `'english'` FTS, `llama3`, demo dashboard, French README | **Confirmed** | Default model now `qwen3.5:9b` in `.env.example` (pending bake-off); `documents.language` default now `'en'`; rest open. |
| A.1b.9 | Privilege escalation via own account row | **Confirmed**: low user saw 1 document, `UPDATE accounts SET role='admin', criticality_level='high'` was accepted, then saw 2. | **Fixed.** Migration `20261221000000_security_hardening.sql`: column-level grants, `protect_access_fields` trigger, audited `admin_set_user_access`. pgTAP `supabase/tests/database/01_access_control.test.sql`. |
| A.1b.10 | Cascade RLS correct before escalation | **Confirmed** | Kept; proven by pgTAP (low sees 1/3, medium 2/3, admin 3/3; full-text, vector and hybrid RPCs never return the high canary to a low user) and by integration tests through the application search class, including the lexical fallback. The adversarial measurement is in `reports/leakage.md` (phase 5): 2,144 and 904 distinct queries for the low and medium levels through every RPC, with a positive control. |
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
| N7 | Audit-trail rows can be inserted by any authenticated user for their own `user_id` (policy `audit_trail_insert`), so a user can add misleading entries about themselves. | **Fixed** in `20261222001000_quality_record_scope_and_retention.sql`: the policy is dropped and insert, update and delete are revoked from `authenticated`; server routes write entries with the service role (pgTAP `06_quality_scope.test.sql`). |
| N5 | Two Supabase folders (`supabase/` with the migrations and `apps/web/supabase/` with config only) and `pnpm --filter web supabase:*` scripts that point at the second one. | Fixed: `apps/web/supabase/` removed (it held only MakerKit email templates and a config the CLI no longer parsed); the web `supabase:*` scripts run the root project with `--workdir ../..`, and the web CLI dev dependency is pinned to 2.107.0, the version CI uses. |
| N8 | SharePoint sync failed open: when Graph refused an item's permissions, `getFilePermissions` returned `[]` and `mapPermissionsToCriticality([])` returned `low`. Criticality also came from the strongest role name present (a file shared read-only with two named people was `low`), unknown roles mapped to `low`, and roles were matched by substring. Criticality was computed only when a file's content changed, so a file whose sharing was later narrowed kept its old level. | **Fixed** (after the phase 4 review). Criticality follows the audience: low only for organisation-wide sharing, medium for other groups, high for named people only or nothing readable; owner grants are ignored and unknown grants never widen the audience (ADR 0011). It is re-derived for every file on every sync; a permission read failure raises an existing document to high and skips the file. Tests: `sharepoint-permissions.test.ts`, `sharepoint-sync.test.ts`. |
| N9 | SharePoint sync matched existing documents by title with the extension against titles stored without it, so every sync re-imported every file as a duplicate; an updated file was deleted before its replacement was indexed, so a later failure lost both; a failed indexing was never retried; files deleted in SharePoint stayed searchable. | **Fixed** (after the phase 4 review). The rules moved to `packages/ingestion/src/sharepoint-sync.ts`: documents are matched by Graph item id, updated in place with atomic chunk replacement (`replace_document_chunks`), re-indexed while their last indexing is not `indexed`, duplicates per item are removed, and documents missing from a complete listing are removed with their stored files. |
| N10 | The SharePoint OAuth token cache was a single global entry, reused after the tenant or client changed; the listing claimed to be recursive but only read the library root; stored files were keyed by the raw file name, so a rename left an orphan. | **Fixed.** Tokens are cached per tenant and client; folders are walked breadth-first with paging; files are stored as `sharepoint/<item id><extension>` (tested with a stubbed Graph API). |
| N11 | The run provenance helper (`packages/eval/src/run-context.ts`, commit `1877c7f`) ran git through `execSync`, which uses cmd.exe on Windows; cmd.exe keeps single quotes, so the quoted exclude pathspecs reached git verbatim, git failed, and the helper recorded the run as clean. Untracked files were never counted. Found when a run with an uncommitted migration was recorded as clean. | **Fixed** in `60e0a97`: git runs without a shell, untracked files are fingerprinted, a git failure counts as dirty; unit tests with a fake git. Reports generated on this machine between `1877c7f` and that fix that say "clean" have an unverified clean flag; their commit hash is still right. The retrieval and leakage runs for BGE-M3 were made after the fix. |
| N12 | Production pages threw React hydration error 418 now and then. The phase 7 console-error guard found it, which fails a test on any browser console error. Measured on the production build: about 1 load in 60 when moving between pages, 0 in 40 repeated loads of one page. | **Fixed in part.** `app/home/loading.tsx` is removed: its streamed loading boundary was the main cause (0 errors in 210 loads without it against 1 in 60 with it; the dev build showed the mismatch on a replayed suspended hydration path). The captcha token setter, a lazy component at the root of every page, is no longer rendered when no captcha is configured. Administration pages are now refused in the middleware with an HTTP redirect before anything renders; the admin layout still checks. The server HTML of 13 pages parses without error (parse5). Remaining: a rare production-only 418 on both Edge and Chromium (see Open issues). |

## Action Priority table

Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.

The table is in `packages/quality/data/ap-table.aiag-vda-2019.json`. It was built on 2026-12-21 by majority vote over eight public sources; a tie goes to the higher priority. 11 of the 1,000 cells are contested, and each one has a note with its vote count. The largest disagreement is severity 9-10, occurrence 2-3, detection 2-4: four table sources give Low, and three example or summary pages give High. The table uses Low. Sources, exclusions and the reasoning are in [ADR 0005](adr/0005-action-priority-table.md). The tests read the data file and check the majority rule, the notes, all 1,000 combinations and monotonicity. An organisation with a licensed handbook replaces the table with `AP_TABLE_PATH`, without changing code.

## Independent reviews

| Date | Scope | Score | Findings | Outcome |
|---|---|---|---|---|
| 2026-12-21 | Phases 1-2 and the first quality package (commits up to `cd1459b`) | 5/10 | 20 (1 critical: the registry migration left only the legacy model active, which broke search and ingestion) | All 20 addressed in `3d20df8`, `bad298f`, `3deb5bf`, `59b1ee2`; see the closure table below |
| 2026-12-21 | Fixes `cd1459b..59b1ee2` | 6/10 | 15 of the 20 earlier findings closed, 5 partly; 18 new (2 high: the admin users route returned 404 for every other user because RLS hid the pre-read; the re-index integration test re-embedded every chunk of whatever database it ran on) | All 18 addressed in the commit after `6a21368`; table below |
| 2026-12-22 | Phase 4 (`06641cb..db27212`) and the SharePoint sync | 6.5/10 | 17 (3 high: SharePoint criticality failed open, duplicates on every sync, deleted files stayed searchable) | All 17 addressed: SharePoint in `20eeb94`; verifier, audit planner and export in `b879953`, `168b98d`; partial-gap gold cases in `6d9c03b`; route tests in `0802a9d` (see table below) |
| 2026-12-22 | Phase 4 fixes and phase 5 (`b879953..8ae9426`) | 6.5/10 | 19 (4 high: duplicate adversarial queries, hybrid attacked with 41 queries, a broken channel could pass the leakage gate, uninformative partial recall) | 18 fixed in `68a778e`, `1877c7f`, `42eb4e3`, `0e276ef`, `c2e725b`; finding 14 documented as a limit (see table below) |
| 2026-12-22 | Embedding bake-off and BGE-M3 adoption (`ba03684..6135777`) | 7/10 | 12 (no high; 6 medium: NULL vector broke both search RPCs, a wrong-size embedder failed requests instead of degrading, databases kept on nomic silently lost calibrated abstention, the index test did not exercise the function, a test claim without a fixture, the VRAM sum exceeded the GPU) | 11 fixed in `9496353`; finding 10 needs no change (see table below) |
| 2026-12-23 | Phase 6 design-round fixes (`9b206b1..8cf2d5b`) | 7/10 | 13 (1 high: an insight theme could exceed its column after id expansion and fail the run) | 12 fixed in `167f257`; finding 13 noted (see the phase 6 closing review below) |
| 2026-12-24 | Bake-offs, eval runner tests, Docker stack, parser service, demo pipeline, dependency upgrades (`99f3b99..2692555`) | 6/10 | 20 (2 high: `scripts/smoke.sh` not executable, so the CI smoke job could not pass; ports published on every interface with the public demo keys) | 18 fixed in the commit after this log, 2 resolved by evidence instead of a re-run (see the table below) |

### Second review: findings and resolution

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1 | High | Admin users route pre-read the target under RLS, so every edit of another user returned 404; read-modify-write could lose updates | `admin_set_user_access` takes NULL for "unchanged" and resolves it under its lock; the route sends only the changed fields; pgTAP `03_review_fixes` (admin edits another user with one field) |
| 2 | High | Re-index integration test re-embedded every chunk of the database it found, giving fake vectors the real model label | Integration suites refuse to run when the database holds documents they did not create (`assertDisposableDatabase`) |
| 3 | Med | Ingestion deleted old chunks then inserted in batches (partial documents, empty window) | `replace_document_chunks` replaces all chunks in one transaction; pgTAP proves a failed batch keeps the old chunks |
| 4 | Med | `complete_reindex_job` counted before locking | Locks `document_chunks` (share row exclusive) before counting; the worker re-scans up to 3 times when uploads arrived during the job |
| 5 | Med | Nothing ran the re-index worker; upload error pointed to a missing action | `POST /api/admin/embeddings/reindex` (queue switch and run worker), `POST /api/admin/documents/[id]/reindex`; message updated |
| 6 | Med | One `LLM_API_KEY` still went to whichever vendor was selected | One key per vendor (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `LLM_API_KEY` only with `LLM_BASE_URL`); no fallback between them; tests |
| 7 | Med | Users could insert PFMEA reports with forged AP | INSERT/UPDATE revoked from `authenticated`; the route writes with the service client after validation; pgTAP |
| 8 | Med | Anthropic output truncated at 1,024 tokens; no schema-repair loop; outages returned 500 | Output budget sized per defect; one repair re-ask with the parse error or Zod issues; 502/503 mapping |
| 9 | Med | Integration tests could silently skip in CI | CI exports the Supabase connection; the helper throws in CI when no database is reachable |
| 10 | Low | Non-admins could take locks on admin rows | Cheap role check before the lock, re-check after |
| 11 | Low | Committed migrations edited in place | From now on every change is a new migration (`20261221000300_review_fixes.sql`); the branch has never been deployed |
| 12 | Low | `.env.example` vs seeded `llama3`; ADR claims ahead of code | Seed default `qwen3.5:9b`; env comments and ADRs 0001/0003 corrected |
| 13 | Low | `tieBreak` unused; relative `AP_TABLE_PATH` undocumented | Documented as provenance only; path resolution documented |
| 14 | Low | `dimensions` sent to every OpenAI model | Sent only to `text-embedding-3*`. nomic prefixes: phase 3, measured |
| 15 | Low | Worker updates unchecked; no atomic claim | Atomic claim (also takes over a job idle for 15 minutes), every update checked |
| 16 | Low | Filters applied after the limit; relaxed HNSW order | Over-fetch x4 when filtering; outer ORDER BY in `search_chunks_vector` |
| 17 | Low | Raw upstream text stored in `ingestion_error` and returned | Only our own error messages are stored or returned; integration test with a garbled upstream error |
| 18 | Low | French text in route headers | Translation pass over all remaining files, separate commit |

### Phase 4 review: findings and resolution

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1-4, 16 | High/Med | SharePoint criticality failed open, by role name not audience, not re-checked; duplicates per sync; deletions not propagated | Audience-based criticality re-derived every sync, fail closed, item-id matching, removal of missing files (ADR 0011, N8, N9) |
| 5 | Medium | Verifier accepted quotes of one or two words matched inside words | Six-word minimum, whole-word matching, heading included |
| 6 | Medium | A passage could instruct the model to report a requirement as met | Passages fenced as untrusted data; injection-like passages give needs-review (heuristic, ADR 0010) |
| 7 | Medium | `validateProgram` reused planner helpers, so a planner bug could pass its own check | Independent validator; each unstaffed audit carries its own issue |
| 8 | Medium | Excel export trusted the stored Action Priority | Rows revalidated and AP recomputed; invalid reports refused with 409 (route test) |
| 9 | Medium | Verifier gold set had no partial gaps; accuracy mixed keyword-screen decisions | Three real partial cases scored strictly; model accuracy and partial recall reported; counts computed from data |
| 10 | Low | Four requirement summaries close to normative wording | Rewritten in plain language |
| 11 | Low | Heading detection and auditor-note pattern false positives | Stricter heading regex; the note pattern needs a colon |
| 12, 13 | Low | No caps on planner input; verify route parsed any body size | Schema caps (200 processes, 100 auditors, 60 clauses); 413 from Content-Length before parsing |
| 14 | Low | 8D accepted impossible dates and dates before the complaint | Calendar validation; D3 and D6 date order checks |
| 15 | Low | Audit frequency and export header claims ahead of code | Frequency 3/2/1 by risk; export takes customer, team, responsibility and sets the revision date; export errors shown on the page |
| 17 | Low | AP colour test only counted distinct fills; no route tests | Exact fill per priority; Vitest route tests in `apps/web/tests/unit` |

### BGE-M3 adoption review: findings and resolution

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1 | Medium | A NULL query vector built `vector()` and raised a syntax error (with the query text) in both search RPCs | Migration `20261222000200`: no dense rows for NULL; pgTAP for the vector and hybrid RPCs |
| 2 | Medium | An embedder returning another size made the RPC raise 22000, failing chat and every search instead of degrading | `HybridSearch` compares the vector size with the registry row and falls back to lexical search with `EmbeddingDimensionMismatchError`; unit test |
| 3 | Medium | Databases that keep nomic until re-indexed lost calibrated abstention silently; no notice when the switch was not queued | Fits for BGE-M3 and nomic are bundled and picked by the search's embedder; the route logs every fallback with its reason; the new migration raises a notice with the switch command |
| 4 | Medium | The index-use test explained a hand-written query as superuser | It calls the function as a low user and checks the per-transaction scan counter of the 1,024-d index, with sequential scans, bitmap scans and sorts disabled; a mutant without the partial predicate leaves the counter unchanged (checked by hand) |
| 5 | Low/Medium | "Only those of the queried model" had no chunk of another 1,024-d model | A `test/other-1024` chunk with the same vector is excluded from BGE-M3 results and returned for its own model |
| 6 | Medium | ADR 0013's VRAM sum (8,558 MiB) exceeded the GPU | Measured with all three models loaded: 7,517 of 8,151 MiB (`reports/llm/vram-stack.txt`) |
| 7 | Low | The answer evaluation skipped the embedder binding | Passes `lastEmbeddingModelId` |
| 8 | Low | A run-context test could not fail | Asserts the hash format when dirty and null when clean |
| 9 | Low | One git process per untracked file; a path exclusion undocumented | `git hash-object --stdin-paths`; the exclusion is explained in the code |
| 10 | Low | `total_chunks` counts chunks without vectors | No change: the worker counts the same set (`pipeline.ts`), so progress reaches 100 % |
| 11 | Low | PERFORMANCE.md latency table still described nomic; CI model download size | Current BGE-M3 latencies added, the old table labelled historical; ADR 0013 states the 1.2 GB CI download |
| 12 | Low | The new 22000 error was undocumented for API consumers | `comment on function`; the leakage run still has no wrong-dimension channel (the error returns no rows by construction) |

### Phase 5 review: findings and resolution

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1 | High | 500 queries per level were 232 and 148 distinct | Distinct by construction (2,144 and 904), build fails below 500, test asserts distinctness |
| 2 | High | Hybrid saw only 41 queries; vector probes only exact embeddings | Hybrid pairs every query with a probe; perturbed probes; unknown model id and huge `match_count` tested |
| 3 | High | Failed calls or an unreached control could still yield "0 leaks" | `leakageFailures`: any failed call or channel without a positive hit makes the run inconclusive (exit 1); control on every channel; anonymous on all RPCs and tables |
| 4 | Medium | Storage, truncated reads and service-role routes not covered | Canary files uploaded and download refused; paginated reads; report states its scope (service-role routes remain an open issue) |
| 5 | High | Partial recall 1.000 carried no information | Partial precision (0.231) and the confusion matrix reported; why "addressed" is not split into met and partial is stated in the report |
| 6 | Medium | An injected passage could steer the citation of another | Any instruction-like candidate sends the requirement to review before the model call (test) |
| 7 | Low-med | Nested tag fragments could rebuild the fence | Tags removed until none is left (test) |
| 8 | Low-med | Patterns matched ordinary procedure text | Patterns need an explicit "as met/compliant" label; three false-positive sentences tested; no corpus passage flagged (test) |
| 9 | Medium | Validator accepted any unstaffed audit with an issue | The issue must be true (no eligible auditor, or all booked in the window); months computed independently |
| 10 | Medium | Missing Content-Length bypassed the size check; malformed multipart gave 500 | 411 and 400 (tests) |
| 11 | Medium | DESIGN.md claimed tokens, CI grep and mono font that do not exist yet | Marked as phase 6 work |
| 12 | Low-med | Contrast check skipped charts and tinted backgrounds | 76 pairs; two chart colours darkened |
| 13 | Low | VRAM baseline not in the evidence file; MB vs MiB | Re-measured with the baseline saved; MiB |
| 14 | Low | Bake-off runs from different commits | Documented in `reports/model_selection.md`; run context now records a diff hash and ignores generated reports |
| 15 | Low | Migration comment overstated | Committed migrations are not edited; the behaviour is stated in ADR 0012 |
| 16 | Low | Route mocks ignored filters | Filters recorded and asserted; admin export and planner-violation tests |
| 17 | Low | Export: bad JSON or id gave 500; confusing message for legacy reports | 400s and a "regenerate" message (tests) |
| 18 | Low | Stale phase 5 line in AUDIT | Updated |
| 19 | Low | Verifier latency hid the max; quotes across heading and body; punctuation words; ASCII boundaries | Max reported; quotes from heading or body only; word tokens need a letter or digit; Unicode boundaries |

### Phase 6 review: findings and resolution

Independent code review of the phase 6 diff (score 7/10, 16 findings). Commits are on `revamp/v2-ui`.

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1 | High | A model draft of a root cause raised the 8D criticality and changed `updated_at`, so the next save failed with 409 | The draft route returns the new version and criticality; the editor adopts it (6c83819, 5 route tests) |
| 2 | Medium | The root-cause route drafted for any report id, including ones the caller cannot edit | `reportId` required; 404 or 403 before any retrieval (6c83819). Inherent limit: a reader with clearance can still copy text by hand into another record |
| 3 | Medium | Actions cited a PFMEA row by position, which went stale when rows moved | Stable row ids kept across saves; actions cite `pfmea_row_id`; the reference shows the current position or "row removed" (537623f, pgTAP) |
| 4 | Medium | Actions raised by an 8D were readable without the 8D's clearance, in the table and through the security-definer function | `eight_d_report_id`; the read policy and `open_quality_actions` apply the report's clearance (537623f, pgTAP) |
| 5 | Low | Lint scanned the production build folder | Ignored (f590599) |
| 6 | Medium | Creators and admins could delete 8D reports and audit programmes directly, unaudited | Delete revoked on all five quality-record tables (80d150d, pgTAP) |
| 7 | Low | One audit-trail query per user on the users page | One grouped function, service role only (3fca2f9, test) |
| 8 | Low | A damaged file gave an HTML 500 on verify | 422 JSON with one shared message, also on chat extract (3fca2f9, test) |
| 9 | Low | Three definitions of "today" | `todayIso()` in the plant time zone everywhere (6f2c12c, tests) |
| 10 | Low | Old open complaints could be missing from the cockpit list | Open complaints read on their own (742413b, test) |
| 11 | Low | Possible double URL decoding; insight PFMEA links built from clipped labels | Checked against the running build: Next.js 15 passes these params encoded, so one decode is right; a malformed sequence now gives 404. Insights store the PFMEA id (742413b, tests) |
| 12 | Low | Audit route accepted NaN paging, any date text, and LIKE wildcards in search | Zod query schema; `%`, `_` escaped and PostgREST's `*` reduced to a one-character match; a bare end date includes the whole day (bare dates are UTC days; the page sends timestamps) (4a92d56 and the second pass, tests) |
| 13 | Low | Provider errors named environment variables to any user; the 8D 409 echoed the number | One helper sends generic messages and logs the detail; transcription, list and save errors no longer leak settings or SQL text. Inherent limit: 8D numbers are unique plant-wide, so a taken number is refused even when its report is hidden; the answer says nothing else about it (tests) |
| 14 | Low | PFMEA dates: 2026-02-31, future completion and "completed" without a date were accepted | Calendar check, completed needs a date, no completion after today, in the grid and the save route (6f2c12c, tests) |
| 15 | Low | Duplicated admin checks and `daysUntil`; stale comments; demo removal paged while deleting | Shared `adminOrResponse()`; `daysBetween` reused; comments fixed; demo users collected before deletion (test with 450 users) |
| 16 | Low | Missing tests | Added with each fix above |

Second pass by a fresh reviewer (7.5/10): 14 findings closed, 12 and 13 partly closed (finished above), and six new findings:

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| A | Medium | Insights called `open_quality_actions` as the service role, which has no clearance, so every 8D action was dropped | Called in the admin's own session; pgTAP states that the service role gets no 8D action |
| B | Medium | Migration 20261222001100 aborts on a database holding an action that cites a row deleted before the upgrade (the backfill finds no id) | Not changed: committed migrations are not edited, and the only databases that exist are local ones where it already ran. Upgrading such a database needs those actions fixed first; recorded under open issues |
| C | Medium | A draft returned the stored version even when the editor's copy was stale, so the next save could overwrite another user's save | The draft request carries the editor's version; a new version is returned only when it matched, and the raise is conditional on the version read (tests) |
| D | Medium | Reports saved before the stricter date rules showed no AP counts and could not be exported | Stored rows are read with field rules only (`'stored'`); the full rules apply on generation and save (tests) |
| E | Low | A model-supplied non-UUID `id` invalidated the whole row | Dropped by the repair step (test) |
| F | Low | An unmatched 8D action stayed readable by everyone | Migration 20261222001400: an 8D action must name its report; the migration refuses to apply while one does not (pgTAP) |

Also fixed: duplicated calendar-date check moved to `packages/quality/src/dates.ts`; duplicate React keys when two PFMEA records share a label; the "indexed pass" comment.

Phase 6 review (eeac54b to the round-9 commit, 7/10). Fixed: the "no passage cited" warning showed on abstentions (`lacksCitations` now skips the refusal sentence, which moved to `@kit/llm/abstention-message` so client code does not load the LLM client); AP High rows without a planned action left their step-6 cells blank instead of marking the gap; due dates in the grid ignored the server's today; insights' evidence check matched bare numbers; the profile menu had no accessible name; stale comments and a misplaced JSDoc. Documented: the axe and workshop scans run by hand and count violations only (ADR 0014). Not changed: a latent nesting of a collapsible list item inside the sidebar `<ul>` (renders valid markup today), and the "Account" label not going through i18n (the app ships English only).

Phase 6 closing review (`9b206b1..8cf2d5b`, the design-round fixes: 78 files, about 3,800 lines; 7/10, 13 findings). All fixed in `167f257` unless stated:

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1 | High | An insight theme was length-checked before record ids were expanded to labels, so it could break the 80-character column and fail the whole run | Ids are dropped from the theme (`withoutRecordIds`) and sent back as a repair note; finding and recommendation still name the records (tests) |
| 2 | Medium | A repeated action was replaced with another action of a cited record | The matched action is quoted with its own record; a repeat of an action planned only on an uncited record drops the theme, as intended (tests; the old test asserted the bug) |
| 3 | Medium | The verifier took a document's own code for a referral when the file name used `_` or a space | `handOverTargets` reads the code with `documentCode()` (tests) |
| 4 | Medium | The demo reset deleted every insight | Only insights citing a demo 8D reference, PFMEA process or action title are deleted (`citesDemoRecord`, tests); the reset already refuses a non-local database |
| 5 | Low | Title lookup on verify: no order, unescaped LIKE pattern | Escaped and newest first. Not changed: the header shows the library title of the document the file is named after, with the file name beneath; a route test of the clearance rule would test the mock, the rule itself is RLS (pgTAP 01) |
| 6 | Low | A model switch was not audited when the re-index worker failed | The request and a failure are recorded (tests) |
| 7 | Low | Changing a PFMEA's AP table did not count as a revision; comment overstated | Migration 20261223000200 (the committed one is not edited); pgTAP 07 has 6 assertions |
| 8 | Low | A theme with no 8D behind it was called recurring | Counted as "a risk with no complaint yet", on the page and in the verdict (tests) |
| 9 | Low | The PFMEA row number hid while its row was edited and on touch screens | Hidden only under the mouse or when the delete button has keyboard focus; on touch the button sits below the number |
| 10 | Nit | Dead table meta `remove`; unused `VerifyResult.summary` | Removed |
| 11 | Nit | Heat-map process order relied on object key order | `coverageHeatmap` takes an ordered array (test with integer-like ids) |
| 12 | Nit | `describeDates` printed "null" for a missing creation date | Handled |
| 13 | Nit | Citation chips renumber while an answer streams | Fixed after the review: `extendCitationOrder` gives each source its number on first citation and the chat keeps that order across renders and across the id change at the end of the stream; tests feed answers in fragments of every size and check every prefix (`tests/unit/citations.test.ts`) |

### Phase 7 review: findings and resolution

Independent code review of the phase 7 diff `89375d6..62a099f` (score 6/10, 18 findings). Resolved in the commit that follows this log.

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1 | High | CI e2e teardown read the placeholder service-role key: its `.env.local` parser kept the first occurrence of a name | The CI job exports the stack keys to the environment and writes `.env.local` without the placeholders; the parser keeps the last occurrence, as dotenv does |
| 2 | Medium | The teardown deleted with the service-role key against any database, and chat sessions of any user | Refuses hosts other than 127.0.0.1 and localhost; deletes only the demo users' sessions with a user message starting "E2E check:"; checks every delete |
| 3 | Medium | The medium-clearance test matched "Control Plan" in a low document's title | Exact title "CP-HSG-100 Production Control Plan for Housing HSG-100" |
| 4 | Medium | The low-clearance test never checked medium documents | New test: no medium title for the low user; the admin positive control proves the pattern matches |
| 5 | Medium | `retries: 1` lets a console error pass in CI | Kept, so the suite can pass while N12 is open; `scripts/e2e_summary.py --github` puts a warning for every flaky test on the CI run. Decision rule: honesty over a green badge, and nothing hidden |
| 6 | Medium | The compliance notes claimed 0 console errors | Reworded with the real counts from `reports/e2e/summary.json` |
| 7 | Medium | The CI seed fell back to `npx supabase` | Fixed by item 1 (keys in the environment) |
| 8 | Medium | Removing `app/home/loading.tsx` left no feedback during client navigation | Each sidebar link shows a pending dot (Next.js `useLinkStatus`, after 150 ms, still under reduced motion); page-level Suspense boundaries are not brought back while N12 is open |
| 9 | Low | The admin redirect dropped refreshed session cookies | Cookies written on the response are copied to the redirect |
| 10 | Low | Teardown ignored delete errors | Every step checks its error; audit-trail rows are kept on purpose (the trail is not rewritten) |
| 11 | Low | The Excel check accepted H/M/L anywhere | Each body row's AP must equal `computeActionPriority` of its S, O and D columns |
| 12 | Low | SECURITY.md implied the chat leakage test runs in CI | Says it runs locally (it needs the model) |
| 13 | Low | Unrelated lockfile changes | Lockfile regenerated from the base; only the e2e packages are added |
| 14 | Low | Column count measured on every scroll event and not on container resize | Measured at most once per frame; a ResizeObserver on the container and table |
| 15 | Low | Duplicated comment | Removed |
| 16 | Low | `reports/e2e/results.json` held local paths and colour codes | Untracked and ignored; `reports/e2e/summary.json` keeps counts, outcomes and first error lines without paths |
| 17 | Low | CI kept nothing from a failed run | `web.log`, test results and reports uploaded on failure |
| 18 | Low | SECURITY.md overstated the admin-API evidence | Names the endpoints the e2e probes and the shared `adminOrResponse` guard for the rest |

### Bake-off, Docker and parser review: findings and resolution

Independent code review of `99f3b99..2692555` (score 6/10, 20 findings). Findings 2 and 3 were already fixed in `61b4cbf`, which the reviewer saw as uncommitted edits; the rest are resolved in the commit that follows this log.

| # | Sev. | Finding | Resolution |
|---|---|---|---|
| 1 | High | `scripts/smoke.sh` and `scripts/bench.sh` were not executable, so the CI smoke step would exit 126 | Executable bit set on every shell script in `scripts/` |
| 2 | High | Ports published on all interfaces, with the public demo JWT secret and open sign-up | Bound to 127.0.0.1 (`61b4cbf`); sign-up disabled in the Docker stack (the seed creates accounts through the admin API) |
| 3 | Medium | The web runtime was not distroless; ADR 0015 described the slim image | Distroless runtime (`61b4cbf`); ADR 0015 updated |
| 4 | Medium | The anon key build argument had no default, so a plain `docker build` baked an empty key | Defaults to the local stack's public anon key, as the comment says |
| 5 | Medium | `attackLimit` of 500 or more, or a negative value, could let a capped leakage run pass the gate | The run records `capped`, `leakageFailures` always rejects a capped run, and `attackLimit` must be a positive integer; unit tests for both |
| 6 | Medium | The parser ran the CPU-bound conversion on the event loop | Runs in the thread pool, one conversion at a time behind a lock |
| 7 | Medium | The parser read the whole body before checking its size | Rejects a declared oversized body before reading it, and stops reading a streamed body at the limit; tests for both |
| 8 | Medium | The seed job ran again on every `docker compose up` and wiped edits to the demo data | `seed:demo --if-empty` in the stack; the README gives the reset command; unit tests for the demo count |
| 9 | Medium | The CPU-against-GPU benchmark never checked that the GPU mode ran on the GPU | Reads `/api/ps` after the warm-up and fails when the GPU mode holds no VRAM or the CPU mode holds some; records the VRAM per mode. The report is re-run |
| 10 | Medium | Thin provenance; stale k6 summaries could be stamped with the current commit; speech and Docling revisions not pinned | Provenance adds the CPU name, core count, RAM, GPU with driver, OS and Python. `k6_report.py` records the summary's SHA-256 and time and refuses one older than 10 minutes. The speech bake-off pins all three model revisions. Docling: the bake-off did not pin the layout model, but its cache held one snapshot, `8f39ad3c`, which `main` resolved to on that day; the service pins that revision (ADR 0016) |
| 11 | Low | Three routes and the SharePoint sync fell back to pdf-parse without a log line | One helper, `extractDocumentText`, used by all five call sites, logs the fallback with the file name; unit test |
| 12 | Low | Docs drift: README, ARCHITECTURE, PERFORMANCE | README (`2692555`), ARCHITECTURE (parser container, ADR 0016, repository map) and PERFORMANCE (image sizes and build times, `61b4cbf`) updated |
| 13 | Low | The smoke test failed on jobs still in the `created` state | `created` accepted while waiting |
| 14 | Low | CI ran neither the Python services' checks nor the eval integration tests; the integration suite failed instead of skipping without Ollama | New CI job runs ruff, mypy and pytest for the reranker and the parser. The integration suite skips when Ollama is down. It still runs locally only: it needs the eval database and the embedder, and CI's eval job covers the retrieval path |
| 15 | Low | The dev scripts left the reranker running | `dev.sh` traps the uv process, which passes the signal on; `dev.ps1` stops the process tree in a `finally` |
| 16 | Low | `bench.ps1` ignored Python failures; `bench.sh` used `eval` on command output | Exit codes checked; the keys are parsed with `sed`, nothing is evaluated |
| 17 | Low | The Inter font download had no checksum | The three font files are pinned by SHA-256 |
| 18 | Low | Parser scoring: empty gold cells would always match, one-cell rows would raise, pdf-parse timing includes Node start-up | Checked rather than re-run: the gold tables have 16 rows, no empty cell and no one-cell row, so the scores are unaffected; the start-up cost only adds to pdf-parse's 0.12 s per page, and speed does not decide the ranking. Recorded here |
| 19 | Low | `COPY . .` before `pnpm install` invalidated the install layer on any change | `pnpm fetch` from the lockfile first, then an offline install |
| 20 | Low | Lockfile changes never mark a report stale | Kept as a documented limit: third-party versions are pinned by the lockfile and reviewed by hand. This phase's lockfile changes (Next.js, its ESLint packages, postcss, nanoid, source-map-js, sharp, `@types/node`, `@babel/core`) touch none of the packages the evaluation commands import |

### Release clean-up review: findings and resolution

Independent review of `15a4acd..4cfd710` (private notes untracked, report-validity check made comment-insensitive, demo deliverables moved out of the repository). Score 7/10, 8 findings, all fixed in `ae230d1` and `65536ec`.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | High | A script that fails to parse could print the same as its previous version (error recovery drops tokens), leaving a report marked valid | Either side with a parse diagnostic counts as a change; tested |
| 2 | Medium | Previous contents read with one `git show` per changed file and report, before the relevance check | Read only for files the report depends on, cached per commit and path; tested |
| 3 | Medium | The provenance-only exemption for `run-context.ts` was not justified | Comment states why a later edit cannot change a saved report; a test pins the module's exports |
| 4 | Low | CRLF against LF could defeat the comment-only comparison | Line endings normalised; directive and line-ending tests added |
| 5 | Low | Local notes could enter the Docker build context | Excluded in `.dockerignore` |
| 6 | Low | A demo script docstring still cited the private notes | Reworded |
| 7 | Low | The demo output folder was not documented | README row names it |
| 8 | Low | `typescript` imported at run time but declared as a dev dependency with a range | Pinned runtime dependency |

### Final review: findings and resolution

Independent review of `47bba38..5ade5a4` (answer re-runs, demo output outside the repository, repository-relative provenance, local paths removed from reports, Babel overrides for Stryker). Score 8/10, no high findings, 9 findings; all fixed except where noted.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | Medium | The unit-test label counted unittest tests that the saved `reports/tests.json` predates | Test summary re-run at the release commit |
| 2 | Medium | A mutation report written by Stryker holds the local root until `mutation_summary.py` runs; nothing stopped committing it | `scripts/check_local_paths.py` in pre-commit and CI fails on any tracked file naming a local `Users` folder |
| 3 | Low | `portable_command` missed `--option=path`, the root itself, quoting and POSIX case | All four handled; tests added |
| 4 | Low | `strip_root` also rewrote a sibling folder (`<root>2`) | Root matched only before a separator, a quote or the end; tested |
| 5 | Low | The Windows path test was skipped on the Linux runner | Tests take the OS style as a parameter and run everywhere |
| 6 | Low | A cleanup failure in `record_demo.py` replaced the recording's own error | Cleanup errors are reported and the original error propagates |
| 7 | Low | Two saved commands were cleaned of local paths by hand after the run | Recorded in the decisions below |
| 8 | Low | The README gave the demo output folder for Windows only | Both folders named |
| 9 | Low | An unnamed 600 ms pause in the demo script | Named constant |

## README walkthrough

Run on 2026-12-24 on the author's laptop (Windows 11, Windows PowerShell 5.1, Docker Desktop 4.82.0), each path in its own fresh clone in a temporary folder, following the README commands as written. GitHub does not have this branch yet (nothing is pushed), so `git clone` used the local repository at the same branch instead of the GitHub URL; every other command was copied from the README.

| Path | Commands | Result |
| --- | --- | --- |
| Native, Windows PowerShell | `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`, `./scripts/setup.ps1`, `./scripts/dev.ps1` | First attempt: `dev.ps1` stopped on npm warnings, because Windows PowerShell 5.1 turns a native command's redirected stderr into an error under `Stop` (fixed in `f122245`). `setup.ps1` had used an encoding name that exists only in PowerShell 7, and Windows blocks scripts by default; both were fixed before the run, with the policy line added to the README (`28e5d3e`). After the fixes: setup 2 min 8 s (models already in Ollama), app ready on port 3100 within 20 s, the reranker on CUDA. The Playwright suite against this clone: 11 passed and 1 flaky. The flaky test's first attempt hit "JWT issued at future": the Docker VM clock ran ahead of the host's, the environment issue noted under Decisions. |
| Docker, CPU default | `cp .env.example .env`, `docker compose up --build` | Run as a separate Compose project (`COMPOSE_PROJECT_NAME=qpwalk`), so the database, storage and seed started empty and the existing stack's volumes were not touched. Only the 7.2 GB model volume was copied in, to avoid downloading it again. Image layers came from the build cache. The `models`, `migrate` and `seed` jobs exited with code 0 and the web container printed the README's ready line after about 8 minutes; `scripts/smoke.sh` passed (admin 22 documents, low clearance 16). The full Playwright suite did not finish: when Ollama loaded the chat model on the CPU (5.2 GB), the Docker VM, which shares 15.8 GB with another project's containers, ran out of memory and the engine stopped answering for about two minutes. After `docker compose down` and a second `up` (36 s), the seven tests that do not use the chat model passed, the same set the CI e2e job runs. The model journeys passed earlier on the Docker stack with the GPU override (`docs/PERFORMANCE.md`, GPU profile). |
| Dev Container | `devcontainer up` (CLI 0.80.2) | First attempt failed: the docker-in-docker feature cannot install moby on Debian 13, and its error message says to set `"moby": false` (fixed in `9e9af2b`). After the fix it came up in 22 min 27 s, mostly package downloads, with Node.js 24.22.3, pnpm 10.18.2, uv with Python 3.12, Docker 29.10.2 and `.env`; `pnpm --filter @kit/quality test` passed 212/212 inside it. The check container, its volume and its images were removed afterwards. |

## Decisions and scope

One line per significant choice, and each requirement built in a reduced but honest form.

- LLM bake-off re-run on the CI subset (68 question and user pairs, 6 PFMEA scenarios) instead of the full gold set: Qwen3.5-9B answered about one question a minute, so the full set would have taken several hours, beyond the 45-minute cap set for any single benchmark. The intervals in `reports/answers.md` widen accordingly.
- The LLM latencies of that re-run were measured with the desktop, two browsers and the production server holding about 2 GB of VRAM (7.6 of 8.15 GB used, 98 to 100 % GPU utilisation during the Qwen3.5-9B run). They rank the models; the idle-machine numbers of the selected model are the ones quoted in the README.
- Leakage runner: an `attackLimit` option exists for the integration tests only. A capped run records the queries it made, so `leakageFailures()` rejects it; the reported 16,061-call run is uncapped.
- Eval coverage counts the integration tests of the runners (`vitest.int.config.ts`, eval database required); `pnpm test` stays database-free.
- Native development uses port 3100, like the Docker stack: port 3000 is taken on this machine by another project, and one port in every instruction is simpler for a stranger.
- `scripts/dev.*` start the reranker only when `nvidia-smi` is present: on the CPU it needs 9.2 s p95 for 30 passages (`reports/vram/rerank-cpu-30.json`), which would make every answer slow.
- The GPU variant of the Docker stack is an override file (`docker-compose.gpu.yml`) rather than a `gpu` profile: the web service's `RERANK_URL` and its dependency on the reranker cannot change with a profile. `dev`, `data` and `test` profiles are not provided: development runs natively (`scripts/dev.*`), the seed is a one-shot service of the default stack, and tests run from the host.
- The CI smoke job sets `PULL_LLM=false`: it checks the stack, the seed and row-level security without the 6.6 GB chat model, which a free runner's disk cannot hold next to the images.
- `packages/ingestion/src/chunking.ts` keeps its defensive `cleanOverlap.length > 0` branch. Mutation testing showed it cannot be reached (chunks are trimmed, so the overlap is never empty) and a refactor removed it, but every retrieval, answer and abstention report depends on that file, and the report-validity check makes a report invalid once the file changes. Restoring the file byte for byte keeps 69 numbers valid without two hours of re-runs; the branch is the one equivalent mutant recorded in `reports/mutation/summary.md`.
- Parser bake-off timing, corrected after the first run: that run timed Docling through its command line, which loads the models again for every document (11.2 s per page, over the 10 s limit), while MinerU parses through a running server. The second run times parsing only for every candidate (Docling and PaddleOCR-VL in one process with the models loaded first). The selection rule itself is unchanged; both Docling timings are given in `reports/model_selection.md`.
- Writing-guidelines pass (Vercel writing guidelines, fetched 2026-12-24) on README, CONTRIBUTING, CHANGELOG, every file in `docs/` and the service READMEs. Scripted checks: filler words (9 found, all rewritten), em dashes, "here" links and bare URLs (0), placeholders (one `<...>` placeholder in the README, now `path_to_chrome`), and sentences over 35 words (README 1, ADRs 12 and AUDIT 3; the README sentence was split, and the two longest ADR sentences and one in ADR 0015 became lists). Not applied, because the project's own conventions take precedence: curly quotes, the `<Steps/>` component and TypeScript-first examples. The 23 long sentences in the DESIGN.md review log are kept: each one is a dated record of what a review found.
- Docker stack ports are published on 127.0.0.1 only, and the web app listens on 3100 inside the container too, so the start log shows the address a visitor opens.
- Container scan (trivy 0.69.1): Next.js 15.5.9 had three critical advisories. Upgraded to 15.5.31 (`89ca250`); the web runtime moved to a distroless Node 24 image.
- Parser bake-off on four documents rendered to PDF by Chromium (two with tables, 16 table rows; two with 44 numbered clause headings), not a large scanned corpus: the demo corpus is plain text, and the question for this project is whether tables and clause headings survive extraction.
- Speech recognition: the bake-off used synthetic speech (Kokoro voices with machine noise at 10 dB SNR), because no recorded shop-floor audio is available. The recommended model, Parakeet, is not shipped in the stack: voice input stays optional (ADR 0017).
- llama.cpp against Ollama: measured once on the chat model (ADR 0018); Ollama stays by the rule written before the run. A first run with thinking on is discarded and said so in `docs/PERFORMANCE.md`.
- Docker Desktop's VM on this laptop has 15.8 GB, and the containers of another project hold about 7.9 GB of it, which this project must not stop. With the full stack and a browser also running, the VM swapped and some browser tests timed out at sign-in. Results from those runs are reported as they were, and the stack's memory use is listed in `docs/PERFORMANCE.md`; on a machine without other containers this does not occur.
- Commit `87a2773` (a VRAM fix in the CPU against GPU script) also contains the Dev Container change to docker-in-docker and `uv python install`, swept in by `git commit -a`. History is not rewritten; this line records it.
- The saved commands in `reports/vram/recording.json` and `reports/speech/bakeoff.json` were cleaned of local folder paths by hand after their runs (`aefe541`); only paths changed, not arguments or results. Later runs write repository-relative commands themselves (`scripts/provenance.py`).
- Stryker's instrumenter needs Babel 8, while every copy of Next is pinned to Babel 7; a scoped override gives the instrumenter its own version (`5ade5a4`), so all four packages are mutated at one commit.
- Container base images moved from Debian 12 to Debian 13 (`node:24.24.0-trixie-slim`, `python:3.12.16-slim-trixie`): every HIGH and CRITICAL finding in the reranker image was in Debian 12 system packages.

## Open issues

- Insight recommendations are only as good as the local model's reading of the records: on the demo seed it proposed a visual presence check for an O-ring that was pinched, not missing (round 18 review). The page labels the wording as the model's and lists the actions already planned beside it; improving the recommendation itself needs prompt or model work measured on a gold set of insights, which does not exist yet.
- Insights depend on the local model following the citation format; the validator and the verification pass drop what they cannot confirm, so a run can return no theme. Measured on the demo seed: two themes on each of three runs of the 06f3313 code (two direct runs, one in the app).
- Upgrade path: migration 20261222001100 cannot backfill an action whose cited PFMEA row was deleted before the upgrade, and fails. No such database exists; before upgrading one, point those actions at an existing row or clear their PFMEA link.
- Phase 3 remainder: per-document text-search configuration (the corpus is English only), and measuring the streamed answer path end to end in the browser.
- First-token latency: 2,020 ms p95 for the selected model on the CI subset at `1fd4b2b`, over the 1.5 s budget; the model's own share is 1,137 ms and the rest is retrieval with the embedder on the CPU. Moving the embedder back to the GPU would use up the 1.5 GB of free GPU memory kept as headroom.
- Reranker latency: bge-reranker-v2-m3 needs 271 ms p50 for 50 candidates, against the 150 ms budget (ONNX Runtime or TensorRT, fewer candidates and the GPU performance mode not yet tried).
- When the client disconnects during a streamed answer, the question is stored without an answer.
- Leakage through server routes that read with the service-role client (exports, saved PFMEA reports, chat history, audit plans) is not covered by `reports/leakage.md`; each route checks ownership in code and has unit tests, but no adversarial run.
- Citations give the document, clause number and clause title but no page number: the demo corpus is plain text without pages. A PDF corpus would need page offsets stored per chunk at ingestion.
- The PFMEA grid save is last-write-wins: two people editing the same report at once overwrite each other (no version check).
- The re-index worker runs inside the admin API request started from Model settings ("Switch and re-index", "Resume re-index"); a corpus of thousands of documents would need a background job.
- Quality actions and audit programmes are readable by every signed-in user (`*_read` policies `using (true)` in `20261222000400_quality_workspace.sql`). 8D reports are now scoped: `20261222001000_quality_record_scope_and_retention.sql` gives each report a criticality, raised when a root-cause draft quotes higher-criticality passages, and only readers with that clearance, the author or an admin can open it. A plant that needs need-to-know access to actions and programmes must add the same scoping there. To be carried into `docs/SECURITY.md` (threat model).
- The demo seed computes the AP of its PFMEA rows with the built-in AIAG-VDA table; a plant that sets `AP_TABLE_PATH` to its own table gets seeded APs from the default table until the rows are edited and saved.
- No component tests: rendering React in Vitest on this Windows machine fails to resolve `react/jsx-runtime` ("Cannot find module './cjs/react-jsx-runtime.development.js'"). Logic-heavy parts are pure functions with unit tests (`lib/chat-markdown.ts`, `lib/pfmea-grid.ts`, `lib/citations.ts`, `components/quality/format.ts`); the screens are covered by the Playwright captures and journeys.
- One capture run (2026-12-22) stalled for ten minutes after clicking a PFMEA link on the production build: the link took focus but no navigation started. Not reproduced in the next five runs, three of which click the same links (`a11y.record.ts`). The capture script now opens records by their link address.
- One unexplained failure of the re-index integration test (run right after editing a neighbouring test; output not kept). It did not recur in 7 consecutive runs. Gate logs are now kept in full.
- Development server only: about one load in three logs a React hydration mismatch on the Radix ids of the sidebar (`next dev --turbopack`, Next.js 15.5.9). The server HTML ids are identical on every load; the client intermittently computes a different tree position, and the diff passes through the dev-only segment explorer nodes. A production build (`next build` + `next start`) logged no hydration error over 36 loads of 12 pages on 2026-12-22. Re-checked later the same day: in dev it now appears on every hard load of a `/home` page, and goes away when `app/home/loading.tsx` is removed; the production build (`NEXT_DIST_DIR=.next-prod`, port 3101) still logs no console error of any kind on six pages. Screen captures and the demo recording therefore run on the production build. The production run also found the sidebar's Audit trail link pointing to a missing route (fixed; `tests/unit/paths-config.test.ts` now checks every configured path).
- The document verifier is over-cautious: on the 27 gold cases it reported 8 of the 11 fully addressed requirements as partial (partial precision 0.250, `reports/verifier.md`, run at ed9aed6), often where the procedure hands the point to another procedure. The headline accuracy (0.963) counts that as correct. The page now shows such a finding as "Referred" to the named document; fixing the verdict itself needs verifier work (passages from the referenced procedure, or a stricter "met" rule) measured on the same cases.
- A broad question about a procedure ("What does our procedure require for measurement-system analysis?") does not retrieve every relevant section: the acceptance-criteria section of PR-QA-07 is not among the 30 candidates, so the answer omits the gauge R&R limits, and the model still opens with the quality manual's sentence. The procedure focus (`contextFor`, up to six passages from the leading procedure) made the answer cite four PR-QA-07 sections instead of two.
- Production build only: a rare React hydration error 418 is still open (N12). Measured on 2026-12-24 at the phase 7 commit: 4 of 9 full e2e runs had one failing test on Chromium 159 (each a different page: documents, PFMEA, cockpit, chat, verify) and the remaining 5 were clean; Edge showed a similar rate earlier. Not reproduced by 8 dev-server runs of the journeys, 16 dev journey tests, 25 production sign-in loops through three pages, or 30 loops of rapid navigation. Of six captured failures, five reported `document.readyState === "loading"` from the page that raised it (React started hydrating while the browser was still parsing the response) and one reported `complete`, so the partial-parse explanation covers most cases but not all; no public source confirming it was found, and the root cause is open. React recovers by rendering that page on the client, and the content is the same. Decision (honesty over a green badge): the console guard stays strict, with no allow-list; `retries: 1` in `apps/e2e/playwright.config.ts` reports such a test as "flaky" in `reports/e2e/results.json` rather than hiding it.

## Backlog (suggestions, not built)

Suggestions from reviewers and design rounds that go beyond the planned scope. They are recorded, not scheduled.

- PFMEA register Owner column: not built, by decision. Showing colleagues' names needs a row-level-security exception on `accounts`; the access model allows no such exceptions.
- A work-element (4M) column in the PFMEA grid; one process-step naming scheme across PFMEAs (OP against Station); the referred document's review status on the document check; a warning when an auditor would audit their own work (design round 26, `docs/DESIGN.md`).
- PFMEA register: a stored report has no revision number or team; the last-revised date exists since migration 20261223000100 (design rounds 11 and 23). An Owner column needs colleagues' names, which row-level security lets each user read only for their own account; showing them needs a reviewed exception.
- Audit programme: the planner schedules process-based QMS audits only; IATF 16949 manufacturing-process audits (all shifts) and product audits are not planned, and audits have no done or overdue record, so the calendar cannot show their status (design round 23).
- Quality actions have no write path in the app: they come from the seed and the PFMEA step-6 columns feed the cockpit through `open_quality_actions()`. Creating, editing and closing actions in the UI is not built.
- The audit trail records what happened, not the values before and after an edit; diffs per entry need a schema change.
- Ishikawa causes are free text with no "verified" flag, so the diagram cannot mark the verified root causes; it needs a field in `IshikawaSchema` and in the drafting prompt.
- The audit programme stores planned audits only; there is no record of an audit being carried out, so the calendar cannot show done or overdue audits. It needs an `audit_executions` table (date, auditor, findings) and a screen to record them.
- Auditor independence is checked against department and process ownership only. An auditor who owns open corrective actions or leads an 8D in the audited process is not flagged. The planner would need the action and 8D owners as input.
- Records lack fields that reviewers asked for: customer impact on 8D reports (line stop, safety, quantity), approval and effective dates on documents, and a link from a PFMEA action to the 8D it came from.
- The audit programme has one audit kind and no shift dimension; IATF 16949 9.2.2.1 expects system, manufacturing-process and product audits across all shifts. Users show no department, which the independence check uses. Chat citations do not flag a cited document that is overdue for review.
