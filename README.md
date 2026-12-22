# QMS AI Assistant

A quality-engineering assistant for manufacturing plants: question answering over your QMS documents with access control by document criticality, and structured quality deliverables (PFMEA, audit plans, document verification).

> Status: the project is being rebuilt on the `revamp/v2` branch. This README describes what works today; the full guide (Docker quick start, results, screenshots) will replace it when the rebuild is finished. Progress and measured results: [docs/PLAN.md](docs/PLAN.md) and [docs/AUDIT.md](docs/AUDIT.md).

## What works today

- **Document search with access control.** Uploaded procedures are chunked, embedded and searchable. Retrieval combines dense vectors (pgvector HNSW) with Okapi BM25 implemented in SQL, using weighted Reciprocal Rank Fusion. Documents are chunked by numbered clause, so answers can cite "PR-QA-07, clause 4.2". On the 97-question gold set, hybrid recall@5 is 0.988, recall@1 0.892 and MRR@10 0.930 (`reports/eval.md`). Row-level security limits every search path to the documents the user's criticality clearance allows; this is covered by SQL tests.
- **One embedding model at a time.** Each vector records the model that produced it, and queries only compare vectors from the same model. Changing the model queues a re-index job; the new model becomes active only when every chunk has been re-embedded.
- **Local or cloud language models.** Ollama, any OpenAI-compatible endpoint, or Anthropic, chosen by configuration. Provider keys are read only from server environment variables.
- **PFMEA rows with deterministic Action Priority.** The model proposes failure chains and severity, occurrence and detection ratings as JSON; every row is validated, and the Action Priority is computed by code, never by the model.

Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources. It is not an official or certified copy of the handbook table. An organisation with a licensed copy can load its own table with `AP_TABLE_PATH` (see [docs/adr/0005-action-priority-table.md](docs/adr/0005-action-priority-table.md)).

## Run it locally

Prerequisites: Node.js 20 or later, pnpm 10, Docker Desktop, and optionally [Ollama](https://ollama.com) for local models (`ollama pull bge-m3` for embeddings).

```bash
pnpm install
npx supabase start          # local database, auth and storage; applies supabase/migrations
cp .env.example apps/web/.env.local
```

Copy the `ANON_KEY` and `SERVICE_ROLE_KEY` values printed by `npx supabase status` into `apps/web/.env.local` (`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`), then start the app:

```bash
pnpm dev                    # http://localhost:3000
```

Load the demo (fictional supplier Atlas Components: 21 documents and one user per role and clearance) into the local database:

```bash
pnpm --filter @kit/eval seed:demo            # prints the demo users and the local-only password
pnpm --filter @kit/eval seed:demo --remove   # removes the demo data again
```

## Evaluation database

Evaluations run on a second local Supabase stack, `qms-ai-assistant-eval` (API on port 55321), generated from `supabase/` with the same migrations. They never need the demo removed and cannot write to it: the evaluation commands only connect to the eval stack (or to `EVAL_SUPABASE_URL` when set), and the demo seed refuses the eval stack.

```bash
pnpm eval:db start          # about 40 s once the app stack's Docker images are pulled
pnpm --filter @kit/eval eval:retrieval --label my-run --subset ci --chunker clause --gate
pnpm eval:db reset          # empty it again after an interrupted run
pnpm eval:db stop
```

## SharePoint connector (optional)

The connector imports a SharePoint document library and derives each file's criticality from who can read it.

1. In Microsoft Entra ID, register an application with an application permission that can read the library's files and their sharing (for example `Sites.Read.All`), and grant admin consent.
2. Set `SHAREPOINT_TENANT_ID`, `SHAREPOINT_CLIENT_ID`, `SHAREPOINT_CLIENT_SECRET`, `SHAREPOINT_SITE_ID` and `SHAREPOINT_DRIVE_ID` in the server environment (`apps/web/.env.local` when running locally; see `.env.example`). Optionally list the groups that mean "the whole organisation" in `SHAREPOINT_ORG_WIDE_GROUPS`.
3. Restart the web app, open **Administration > SharePoint**, test the connection, then synchronise.

## Tests

```bash
pnpm typecheck
pnpm lint
pnpm test                   # unit tests
npx supabase test db        # pgTAP access-control and embedding-registry tests
pnpm test:integration       # ingestion and retrieval against the local database
```

## License

Built on MakerKit's open-source Next.js Supabase Lite starter (MIT).

MIT. See [LICENSE](LICENSE), which keeps MakerKit's copyright notice next to the author's.
