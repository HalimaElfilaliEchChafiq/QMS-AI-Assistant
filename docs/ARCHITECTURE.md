# Architecture

QualityPilot is a Next.js application on Supabase that answers questions from a plant's quality documents and produces validated quality records (PFMEA, audit programmes, document checks, 8D reports). Language models run locally through Ollama by default. This page shows the system at two levels of the C4 model and links the decisions behind it.

## System context

```mermaid
C4Context
  title QualityPilot: system context
  Person(engineer, "Quality engineer", "Asks questions, drafts PFMEAs, 8D reports and audit programmes")
  Person(admin, "Quality manager (admin)", "Uploads documents, sets clearance, chooses models")
  System(qp, "QualityPilot", "Grounded answers with clause citations and validated quality records")
  System_Ext(sharepoint, "SharePoint (optional)", "Source of controlled documents and their audiences")
  System_Ext(cloud, "Cloud LLM (optional)", "OpenAI-compatible or Anthropic endpoint, off by default")
  Rel(engineer, qp, "Uses", "HTTPS, browser")
  Rel(admin, qp, "Administers", "HTTPS, browser")
  Rel(qp, sharepoint, "Imports documents", "Microsoft Graph")
  Rel(qp, cloud, "Sends prompts when the cloud provider is selected", "HTTPS")
```

Everything runs on the user's machine unless an administrator selects a cloud provider or connects SharePoint.

## Containers

```mermaid
C4Container
  title QualityPilot: containers
  Person(user, "Quality engineer or manager")
  System_Boundary(qp, "QualityPilot") {
    Container(web, "Web app", "Next.js 15, React 19", "Pages, API routes, streaming chat, PFMEA grid, Excel export")
    Container(pkgs, "Domain packages", "TypeScript", "@kit/llm (providers, prompts, abstention), @kit/ingestion (chunking, hybrid search), @kit/quality (Action Priority, PFMEA, audit, 8D)")
    ContainerDb(db, "Postgres", "Supabase Postgres 17, pgvector", "Documents, chunks, embedding registry, quality records; row-level security by clearance")
    Container(auth, "Auth", "Supabase Auth (GoTrue)", "Accounts and sessions")
    Container(rest, "Data API", "PostgREST", "Row-level-secured queries and search functions")
    Container(storage, "File storage", "Supabase Storage", "Uploaded procedures")
    Container(ollama, "Model server", "Ollama", "Gemma 4 E4B (text) for answers and drafts, BGE-M3 for embeddings")
    Container(rerank, "Reranker", "FastAPI, PyTorch", "bge-reranker-v2-m3 cross-encoder (GPU)")
    Container(parser, "PDF parser (optional)", "FastAPI, Docling", "PDF to Markdown with table rows kept; pdf-parse is the fallback")
  }
  Rel(user, web, "Uses", "HTTPS")
  Rel(web, pkgs, "Calls", "in process")
  Rel(web, auth, "Signs in", "HTTP")
  Rel(web, rest, "Reads and writes as the user", "HTTP, JWT")
  Rel(web, storage, "Stores files", "HTTP")
  Rel(rest, db, "SQL as the user's role")
  Rel(pkgs, ollama, "Chat, structured output, embeddings", "HTTP")
  Rel(pkgs, rerank, "Scores the top 30 candidates", "HTTP")
  Rel(pkgs, parser, "Converts uploaded PDFs when PARSER_URL is set", "HTTP")
```

In development the Supabase CLI runs Auth, PostgREST, Storage and Postgres. In Docker (`docker-compose.yml`) the same images run behind an nginx gateway ([ADR 0015](adr/0015-docker-stack.md)); the reranker joins with the GPU override, and the parser runs only natively ([ADR 0016](adr/0016-document-parser-docling.md)).

## How a question is answered

1. The chat route embeds the question with the active embedding model of the registry. A query never uses vectors from another model ([ADR 0003](adr/0003-embedding-registry.md), [ADR 0013](adr/0013-embeddings-bge-m3.md)).
2. `search_chunks_hybrid` runs as the user (`security invoker`). It fuses dense search (HNSW) and BM25 by reciprocal rank fusion ([ADR 0006](adr/0006-bm25-in-sql.md)). Row-level security drops every chunk above the user's clearance before ranking ([ADR 0001](adr/0001-access-control-and-secrets.md)).
3. The reranker scores the top 30 candidates. A calibrated logistic model decides whether the evidence is good enough to answer or whether to abstain ([ADR 0008](adr/0008-reranker-and-calibrated-abstention.md)).
4. The model answers from the numbered passages only. Citations are rebuilt from the user's own results, so a citation cannot name a document the user may not read.

## How a PFMEA is generated

The model proposes failure chains as JSON validated with Zod, and invalid rows are repaired or flagged ([ADR 0010](adr/0010-structured-deliverables.md)). Severity, occurrence and detection are validated as integers from 1 to 10. The Action Priority comes from a deterministic function over a data-file table, never from the model ([ADR 0004](adr/0004-deterministic-action-priority.md), [ADR 0005](adr/0005-action-priority-table.md)). Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.

## Decisions

| ADR | Decision |
|---|---|
| [0001](adr/0001-access-control-and-secrets.md) | Access control in the database; secrets only in server environment |
| [0002](adr/0002-llm-provider-abstraction.md) | Provider chosen by configuration (Ollama, OpenAI-compatible, Anthropic) |
| [0003](adr/0003-embedding-registry.md) | Embedding registry and re-index job |
| [0004](adr/0004-deterministic-action-priority.md) | Action Priority computed by code |
| [0005](adr/0005-action-priority-table.md) | Action Priority table as replaceable data |
| [0006](adr/0006-bm25-in-sql.md) | BM25 in SQL |
| [0007](adr/0007-clause-aware-chunking.md) | Clause-aware chunking |
| [0008](adr/0008-reranker-and-calibrated-abstention.md) | Cross-encoder reranker and calibrated abstention |
| [0009](adr/0009-review-rule-sets.md) | Review rule sets used in code, design and writing reviews |
| [0010](adr/0010-structured-deliverables.md) | Structured deliverables with validation and repair |
| [0011](adr/0011-sharepoint-criticality-from-audience.md) | SharePoint audiences mapped to clearance |
| [0012](adr/0012-local-llm-gemma4-e4b.md) | Local LLM: Gemma 4 E4B |
| [0013](adr/0013-embeddings-bge-m3.md) | Embeddings: BGE-M3 |
| [0014](adr/0014-front-end-tokens-and-screen-captures.md) | Design tokens and screen captures |
| [0015](adr/0015-docker-stack.md) | One-command Docker stack |
| [0016](adr/0016-document-parser-docling.md) | Document parser: Docling service, pdf-parse fallback |

## Repository map

| Path | Contents |
|---|---|
| `apps/web` | Next.js app: pages under `app/home`, API routes under `app/api`, components |
| `apps/e2e` | Playwright journeys, role scenarios, screen captures |
| `packages/llm` | Providers, prompts, calibrated abstention |
| `packages/ingestion` | Text extraction, chunking, embeddings, hybrid search client, reranker client, SharePoint |
| `packages/quality` | Action Priority, PFMEA schema and export, audit programme, requirements catalogue, 8D |
| `packages/eval` | Gold sets, evaluation commands, demo seed, `docs/RESULTS.md` generator |
| `services/reranker` | Cross-encoder service (Python) |
| `services/parser` | Optional PDF parser service (Python, Docling) |
| `supabase` | Migrations and pgTAP tests |
| `docker`, `docker-compose*.yml` | Docker stack |
| `reports` | Machine-generated results, each with its command and commit |
