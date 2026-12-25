# QualityPilot

A quality-engineering copilot for automotive suppliers. It answers questions from a plant's own QMS documents with clause-level citations, and refuses to guess when the documents do not hold the answer. It also produces PFMEAs, audit programmes and document checks that code validates.

[![CI](https://github.com/HalimaElfilaliEchChafiq/QMS-AI-Assistant/actions/workflows/workflow.yml/badge.svg)](https://github.com/HalimaElfilaliEchChafiq/QMS-AI-Assistant/actions/workflows/workflow.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-informational)
![Docker Compose](https://img.shields.io/badge/run%20with-docker%20compose-informational)

![Quality cockpit: open actions by Action Priority, audit coverage by clause and process, documents due for review and recent complaints](docs/screenshots/cockpit.png)

## Results at a glance

Every number comes from a script in this repository; [docs/RESULTS.md](docs/RESULTS.md) lists each one with its report, command, commit and date. Intervals are 95 % bootstrap intervals.

| Metric | Result | How it was measured |
|---|---|---|
| Retrieval recall@5 | 0.987 [0.967, 1.000] | 153 answerable questions of the 173-question gold set; hybrid search over clause chunks, BGE-M3, BM25 and a cross-encoder reranker |
| Abstention decision accuracy | 0.863 [0.816, 0.906] | answer or abstain on 212 question and user pairs, logistic calibration on retrieval features |
| Criticality leakage | 0 rows in 16,061 attack calls | adversarial queries by low and medium clearance users against every search path |
| Privilege escalation through one's own account row | blocked | 139 pgTAP database tests |
| Cloud API key readable by non-admin users | no | key only in a server environment variable; pgTAP |
| Answer latency p95, first token / full answer | 2.0 s / 2.8 s (budget 1.5 s / 6 s) | 68 questions with Gemma 4 E4B on the RTX 5060 laptop, retrieval included, other programs running |
| Action Priority | computed by code, 1,000 / 1,000 | exhaustive test of all severity, occurrence and detection combinations |
| CI | lint, types, unit, database, eval subset, e2e roles, smoke | [.github/workflows/workflow.yml](.github/workflows/workflow.yml) |

Targets that were not reached are reported as measured: see [Known limitations](#known-limitations).

### Against baselines

Each design choice is measured against a simpler alternative on the same data and the same laptop.

**Retrieval**, 153 answerable questions of the gold set:

| Search method | recall@5 | MRR@10 |
|---|---|---|
| Keyword only (BM25) | 0.869 [0.817, 0.922] | 0.770 |
| Dense only (BGE-M3) | 0.974 [0.948, 0.993] | 0.867 |
| Threshold hybrid with `ts_rank_cd` | 0.974 [0.948, 0.993] | 0.884 |
| Hybrid, BM25 + dense with RRF | 0.935 [0.895, 0.967] | 0.847 |
| Hybrid + cross-encoder reranker (used) | 0.987 [0.967, 1.000] | 0.904 |

The reranker matched or slightly exceeded every alternative; its interval overlaps those of dense-only and threshold hybrid search, so the gain over them is not statistically significant on this set. Without the reranker, the RRF hybrid is below dense-only search.

**Abstention**, 212 question and user pairs: the calibrated model decides correctly in 0.863 [0.816, 0.906] of cases, against 0.717 [0.651, 0.774] for a fixed similarity rule. The intervals do not overlap.

**Access control**, the same adversarial hybrid searches by a low-clearance user:

| Setting | Hybrid search calls | Calls that returned a restricted chunk |
|---|---|---|
| Row-level security switched off (control) | 2,144 | 2,144 (34,707 restricted rows) |
| Row-level security enforced (used) | 2,144 | 0 |

Across every search path, for low- and medium-clearance users, the enforced run made 16,061 calls and returned no restricted row.

**CPU against GPU** (RTX 5060 laptop, Gemma 4 E4B and BGE-M3 through Ollama):

| Workload | CPU only | GPU |
|---|---|---|
| Embedding throughput | 5.6 chunks/s | 49.6 chunks/s |
| Time to first token p95 | 2,466 ms | 177 ms |
| Full answer p95 | 4,266 ms | 442 ms |
| Generation speed, median | 23.5 tokens/s | 154.3 tokens/s |

The CPU and GPU rows time the model alone; the latency in the table above also includes retrieval and reranking.

## What it does

Quality engineers spend days writing PFMEAs and preparing audits, and generic chatbots answer confidently with clause numbers that do not exist. QualityPilot keeps every answer tied to the plant's documents and leaves the parts that must be exact, such as the Action Priority of a PFMEA row, to deterministic code.

- **Cited answers.** Hybrid search (pgvector HNSW and Okapi BM25 in SQL, fused by reciprocal rank) over clause-aware chunks, re-ranked by a cross-encoder; each statement cites the document and clause, and a hover card shows the exact passage.
- **Calibrated abstention.** A logistic model over retrieval features decides whether the documents can answer; below the threshold the assistant says the answer is not in the QMS documents.
- **Access by document criticality.** Row-level security filters every search path by the user's clearance; leakage is tested with adversarial queries.
- **PFMEA generator.** The local model drafts failure chains and ratings as JSON validated by a schema; Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources, and is computed by code. The grid is editable and exports to Excel in the PFMEA layout.
- **Audit planner.** A twelve-month ISO 9001 / IATF 16949 programme with clause coverage per process, auditor qualification and independence checks, and checklists per clause.
- **Document check.** A procedure is checked against selected requirements; each gap cites the passage, or says what is missing.
- **8D reports** with 5-Why and Ishikawa diagrams as editable data.
- **Local first.** Gemma 4 E4B through Ollama, BGE-M3 embeddings and bge-reranker-v2-m3 run on the laptop; an OpenAI-compatible or Anthropic endpoint can be configured instead.

Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources. It is not an official or certified copy of the handbook table. An organisation with a licensed copy can load its own table with `AP_TABLE_PATH` ([ADR 0005](docs/adr/0005-action-priority-table.md)).

| Audit programme | Cited answer | PFMEA grid |
|---|---|---|
| ![Audit programme with clause coverage](docs/screenshots/audit-programme.png) | ![Chat with citations](docs/screenshots/chat.png) | ![PFMEA grid](docs/screenshots/pfmea-grid.png) |

## Architecture

![QualityPilot architecture: the Next.js web app built on the MakerKit starter, Supabase with PostgreSQL and row-level security, domain packages, Ollama and the reranker on the local GPU, optional PDF parser, SharePoint and cloud model, plus tests, evaluation, Docker and CI](docs/architecture.png)

Blue arrows are the request path, grey arrows data, dashed arrows optional or test-only paths. The diagram is drawn from data by `python scripts/architecture_diagram.py`.

C4 context and container diagrams, the answer and PFMEA flows: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Key decisions:
[access control and secrets](docs/adr/0001-access-control-and-secrets.md),
[embedding registry](docs/adr/0003-embedding-registry.md),
[BM25 in SQL](docs/adr/0006-bm25-in-sql.md),
[reranker and calibrated abstention](docs/adr/0008-reranker-and-calibrated-abstention.md),
[deterministic Action Priority](docs/adr/0004-deterministic-action-priority.md),
[local LLM](docs/adr/0012-local-llm-gemma4-e4b.md),
[embeddings](docs/adr/0013-embeddings-bge-m3.md),
[Docker stack](docs/adr/0015-docker-stack.md),
[document parser](docs/adr/0016-document-parser-docling.md).

## Start with Docker (recommended)

### 1. Prerequisites

- [Git](https://git-scm.com/downloads) 2.40 or later.
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) 4.40 or later on Windows or macOS (on Windows it uses WSL 2, which the installer sets up), or Docker Engine 27 with the Compose plugin on Linux.
- 16 GB of RAM (32 GB recommended) and 25 GB of free disk space. The first start downloads about 8 GB of models (Gemma 4 E4B 6.6 GB, BGE-M3 1.2 GB) and about 3 GB of images.
- No GPU is needed. Without one, answers take longer (see [Performance](docs/PERFORMANCE.md)); an NVIDIA GPU is used with the [GPU option](#optional-gpu-acceleration).

### 2. Get the code

```bash
git clone https://github.com/HalimaElfilaliEchChafiq/QMS-AI-Assistant.git
cd QMS-AI-Assistant
```

### 3. Configure

Nothing to fill in: the Docker stack runs entirely on local models with demo keys for its own local database. A `.env` file is optional and only needed to change ports or use a cloud model:

```bash
cp .env.example .env
```

PowerShell: `Copy-Item .env.example .env`.

### 4. Start

```bash
docker compose up --build
```

The first start builds two images and downloads about 8 GB of models and 3 GB of images, so its length depends on your connection: on the author's laptop the image build alone took 17 minutes. Later starts take about a minute. The stack applies the database migrations, loads the demo company (Atlas Components, a fictional automotive supplier: 22 documents, PFMEAs, audits, complaints and eight users with different roles and clearances) and starts the app. It is ready when the log shows this line, followed by one that contains `Ready in`:

```text
web-1  |    - Local:        http://localhost:3100
```

The `seed-1` and `migrate-1` containers stop after their one-time job; that is expected.

### 5. Open

Go to <http://localhost:3100> and sign in with a demo account (local only):

| Email | Role and clearance |
|---|---|
| `maya.okafor@atlas-components.example` | Admin, high clearance |
| `tomas.reyes@atlas-components.example` | User, medium clearance |
| `lena.brandt@atlas-components.example` | User, low clearance |

The password for every demo account is `QualityPilot-demo-2026`.

A five-minute tour:

1. **Cockpit**: open actions by Action Priority, audit coverage, documents due for review.
2. **Ask the QMS**: ask "What does our procedure require for measurement-system analysis?" and hover a citation.
3. **PFMEA**: open "HSG-100 housing line", change a severity or occurrence rating and watch the AP column; click **Export to Excel**.
4. **Audit programme**: the calendar, auditor independence and the clause coverage matrix.
5. Sign out and sign in as `lena.brandt@...`: the same question about a restricted document now gets no restricted passages.

### 6. Stop or reset

```bash
docker compose down        # stop, keep the data and the models
docker compose down -v     # stop and delete the database and the downloaded models
```

To put the demo data back as it was without deleting the models, run `docker compose run --rm seed pnpm --filter @kit/eval seed:demo` while the stack is up.

## Optional: GPU acceleration

With an NVIDIA GPU (8 GB or more), the model runs on the GPU and the cross-encoder reranker is added:

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
```

Prerequisites: a recent NVIDIA driver; on Windows, Docker Desktop with the WSL 2 backend (GPU support is built in); on Linux, the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). The measured difference between CPU and GPU is in [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Optional: local development without Docker

Prerequisites: Node.js 24 (see `.nvmrc`), pnpm 10, Docker Desktop (for the local Supabase stack), [Ollama](https://ollama.com/download), Python 3.12 and [uv](https://docs.astral.sh/uv/) for the reranker and the parser.

Windows (Windows PowerShell 5.1 or PowerShell 7). Windows blocks scripts by default; this first line allows them in the current window only:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
./scripts/setup.ps1     # installs packages, starts Supabase, writes apps/web/.env.local, pulls the models, seeds the demo
./scripts/dev.ps1       # web app on http://localhost:3100; with an NVIDIA GPU, also the reranker on port 8090
```

macOS and Linux:

```bash
scripts/setup.sh
scripts/dev.sh
```

PDF uploads are read with pdf-parse unless the optional layout-aware parser runs: start it with `cd services/parser`, `uv sync --frozen`, `uv run --frozen python -m parser_service`, and set `PARSER_URL=http://127.0.0.1:8091` in `apps/web/.env.local` ([services/parser](services/parser/README.md), [ADR 0016](docs/adr/0016-document-parser-docling.md)). It keeps table rows intact (14 of 16 in the parser bake-off, against 0 for pdf-parse).

**Dev Container.** In VS Code with the Dev Containers extension, or in GitHub Codespaces, choose **Reopen in Container**. The container has Node.js 24, pnpm, uv with Python 3.12 and its own Docker engine. It installs the packages and creates `.env` on the first start, which took 22 minutes on the author's connection, most of it downloads. The unit tests run inside it as on the host (checked with `pnpm --filter @kit/quality test`), and ports 3100 and 54341 are forwarded. The container does not include Ollama: to run the app from it, point `OLLAMA_BASE_URL` in `.env` at an Ollama server.

`make up`, `make test` and the other targets in the [Makefile](Makefile) are shortcuts for the same commands.

## Reproduce the results

One command re-runs the tests, the retrieval, abstention and leakage evaluations, the embedding bake-off and the benchmarks, then regenerates `docs/RESULTS.md`, in about 35 minutes: `scripts/reproduce.ps1` on Windows or `scripts/reproduce.sh` on macOS and Linux. Add `full` to also re-run the reranker and LLM bake-offs, which take several hours. The other bake-offs and the answer evaluation have their own commands in the table; `docs/RESULTS.md` shows the commit of every number and whether it is still valid.

| What | Command | Time on this laptop |
|---|---|---|
| Unit, database and script tests with coverage | `python scripts/test_summary.py` | about 3 minutes |
| Retrieval evaluation (all modes) | `pnpm eval:db start`, then `pnpm --filter @kit/eval eval:retrieval --label final --chunker clause --reranker http://127.0.0.1:8090` | about 4 minutes |
| Embedding bake-off | `pnpm --filter @kit/eval eval:embeddings` | about 2 minutes |
| Reranker bake-off | `bash scripts/rerank_bakeoff.sh` | about 15 minutes |
| LLM bake-off (CI subset) | `LLM_SUBSET=ci bash scripts/llm_bakeoff.sh` | about 30 minutes per model on the GPU |
| Abstention calibration | `pnpm --filter @kit/eval eval:abstention --run final` | under a minute |
| Leakage attack | `pnpm --filter @kit/eval eval:leakage` | about 6 minutes |
| Mutation testing | `pnpm --filter @kit/quality mutation` (and `@kit/ingestion`, `@kit/llm`, `@kit/eval`) | 1 to 3 minutes each |
| Parser bake-off | `python scripts/bench/parser_bakeoff.py --chrome path_to_chrome --out reports/parser/bakeoff.json` (each parser's setup is in the script's docstring) | about 30 minutes on the CPU, most of it PaddleOCR-VL (277 s per page), plus model downloads |
| Load test and CPU against GPU | `scripts/bench.ps1` or `scripts/bench.sh` | about 15 minutes |
| Every number in docs/RESULTS.md | `pnpm --filter @kit/eval results` | seconds (reads the reports) |
| Demo video, written to `%LOCALAPPDATA%\qualitypilot\demo\final` on Windows, `~/.cache/qualitypilot/demo/final` elsewhere (or `DEMO_FINAL`) | `python scripts/record_demo.py` | about 10 minutes |

The evaluations run against a separate local database (`pnpm eval:db start`, port 55321), so they never touch the demo data.

## Troubleshooting

- **Port already in use** (3100 or 54341, the only ports the stack publishes): stop the program using it and start again. `netstat -ano | findstr :3100` (Windows) or `lsof -i :3100` (macOS, Linux) shows which program it is.
- **Sign-in or data requests fail at <http://127.0.0.1:3100>** (Docker path): open <http://localhost:3100> instead. The local database gateway accepts requests from that one address only.
- **"Cannot connect to the Docker daemon"**: start Docker Desktop and wait until it reports that the engine is running.
- **WSL 2 is not enabled** (Windows): run `wsl --install` in an administrator PowerShell, restart, then start Docker Desktop.
- **The model download stops or is slow**: run `docker compose up` again; downloads resume. `docker compose logs models` shows the progress.
- **Out of memory, containers restarting**: give Docker Desktop at least 12 GB in Settings, Resources, and close other heavy programs.
- **Antivirus blocks the model files**: allow Docker's data folder, or the `ollama-models` volume, in the antivirus settings.
- **"Running scripts is disabled on this system"** (Windows, native path): run `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` in the same PowerShell window, then the script again.
- **Answers are slow without a GPU**: expected on CPU; use the GPU option, or point `LLM_PROVIDER` at an OpenAI-compatible endpoint in `.env`.

## Testing and quality

```bash
pnpm lint && pnpm typecheck && pnpm test     # static checks and unit tests
npx supabase test db                         # pgTAP: access control, secrets, embedding registry
pnpm test:e2e                                # Playwright user journeys and role restrictions
```

Unit tests per package and coverage: [docs/RESULTS.md](docs/RESULTS.md). Mutation scores of the core algorithms: [reports/mutation/summary.md](reports/mutation/summary.md). Pre-commit hooks and CI also run gitleaks, ruff, and the emoji, copy, colour and local-path guards.

## Project structure

```text
apps/web            Next.js app: pages, API routes, components
apps/e2e            Playwright journeys, role tests and the demo recording
packages/llm        provider abstraction, prompts, abstention, memory
packages/ingestion  extraction, clause-aware chunking, embeddings, hybrid search, SharePoint
packages/quality    PFMEA schema and Action Priority, audit planner, document check, 8D
packages/eval       gold set, demo corpus and seed, evaluation harness
services/reranker   FastAPI cross-encoder service
supabase            migrations and pgTAP tests
docker              database roles, gateway and model setup for the Docker stack
scripts             setup, tests, benchmarks, guards, demo recording
docs                audit, plan, design, architecture, security, performance, ADRs
reports             machine-generated evaluation, benchmark and test reports
```

## Known limitations

- Clause-citation precision and abstention accuracy are below the 0.9 targets; the measured values are in [docs/RESULTS.md](docs/RESULTS.md) and [reports/answers.md](reports/answers.md).
- The demo corpus is plain text, so citations give the document and clause but no page number.
- The speech-recognition comparison uses synthetic speech with added machine noise, not recordings from a plant floor.
- A rare React hydration warning appears in production builds; the e2e suite retries once and reports it.
- The corpus and the full-text search configuration are English only.
- The first token arrives within 2.0 s at p95, over the 1.5 s target: the embedder runs on the CPU to leave GPU memory for the model ([docs/PERFORMANCE.md](docs/PERFORMANCE.md)).

## Roadmap

- A verified flag on Ishikawa causes, so confirmed root causes can be marked on the diagram.
- Before and after values in the audit trail.
- Manufacturing-process and product audits (IATF 16949 9.2.2.3 and 9.2.2.4) in the audit planner.
- Retrieval of acceptance-criteria sections, which the chat still ranks below the quality manual for some questions.

## Credits and license

Built on MakerKit's open-source Next.js Supabase Lite starter (MIT).

Models: Gemma 4 E4B (Apache-2.0), BGE-M3 (MIT), bge-reranker-v2-m3 (Apache-2.0), Kokoro-82M for the demo narration (Apache-2.0); versions and revisions in [docs/MODELS.md](docs/MODELS.md). Typefaces: Inter and JetBrains Mono (SIL Open Font License). Diagram and video logos: Simple Icons (CC0-1.0) and Lucide (ISC); the brands belong to their owners. The demo company, its documents and its people are fictional; ISO 9001 and IATF 16949 requirements are summarised in the author's own words and referenced by clause number only.

MIT. See [LICENSE](LICENSE), which keeps MakerKit's copyright notice next to the author's, Halima Elfilali Ech-Chafiq.
