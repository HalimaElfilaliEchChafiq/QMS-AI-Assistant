# Performance

Hardware for every number below unless stated otherwise: Intel Core i7-13620H (10 cores, 16 threads), 32 GB DDR5, NVIDIA GeForce RTX 5060 Laptop GPU (8 GB, driver 621.47), Windows 11 Home, Docker Desktop (WSL2), local Supabase (PostgreSQL 17, pgvector 0.8.2). Power: on AC (Windows `Win32_Battery.BatteryStatus = 2`, read on 2026-12-24), Windows power plan Balanced, power-mode overlay Balanced (`ActiveOverlayAcPowerScheme` = all zeros). GIGABYTE Control Center was running; its own performance mode cannot be read from software, so it is not recorded. The runs before 2026-12-24 did not record the power state.

## Lexical search: BM25 in SQL

Command: `docker exec -i supabase_db_qms-ai-assistant psql -qU postgres -v n=<chunks> < scripts/bench_bm25.sql` (synthetic chunks in a rolled-back transaction; every chunk matches every query term, which is the worst case; the query runs as an authenticated low-clearance user, so row-level security is included). Date 2026-12-21, base commit `5c26137` plus the BM25 migration.

|  Chunks |   First BM25 implementation | Final BM25 (cold / warm) | Legacy ts_rank_cd |
| ------: | --------------------------: | -----------------------: | ----------------: |
|   2,000 | more than 120 s (cancelled) |            27 ms / 32 ms |              3 ms |
|  20,000 |                     not run |          212 ms / 163 ms |              6 ms |
| 100,000 |                     not run |          905 ms / 897 ms |             26 ms |

The first implementation was quadratic in two places (see ADR 0006). `ts_rank_cd` is faster because AND semantics return almost nothing for natural-language questions (recall@5 = 0.289 on the gold set); it is not a usable alternative.

## Retrieval latency in the evaluation

From `reports/eval.md`, end-to-end through PostgREST from Node, query embedding included for the dense, hybrid and rerank modes.

Current configuration (run `bge-m3`, commit `7941e7b`: 169 clause chunks, BGE-M3 embeddings, bge-reranker-v2-m3 over 30 candidates):

| Mode                                       | p50 ms | p95 ms |
| ------------------------------------------ | -----: | -----: |
| hybrid + reranker (the application's path) |    199 |    313 |
| hybrid (dense + BM25)                      |     95 |    125 |
| dense only                                 |     74 |    106 |
| BM25 only                                  |     16 |     25 |

Historical baseline (run `baseline`, 52 paragraph chunks, Ollama `nomic-embed-text` without task prefixes, before BM25):

| Mode                  | p50 ms | p95 ms |
| --------------------- | -----: | -----: |
| hybrid (dense + BM25) |     85 |    115 |
| dense only            |     60 |     76 |
| BM25 only             |     16 |     32 |
| ts_rank_cd (legacy)   |     15 |     24 |

Answer latency with the selected model (`qualitypilot/gemma4-e4b-text`), CI subset of the gold set (68 question and user pairs), commit `1fd4b2b`, with the desktop, a browser and the production web server running: time to first token p95 2,020 ms (retrieval plus model, as the user waits) and full answer p95 2,824 ms (`reports/eval/answers-gemma4-e4b-text.json`, listed in `docs/RESULTS.md`). The model's own time to first token was 1,137 ms p95; the rest is retrieval, where the embedder runs on the CPU to leave GPU memory free. The full-answer budget (6 s) is met; the first-token budget (1.5 s) is not met in this measurement. A second run with the same model on the same commit (`vram-after`) measured 1,896 ms and 2,654 ms. Reranker latency per candidate count: `reports/model_selection.md`. Embedding throughput per model on the GPU: `reports/embeddings.md`.

## CPU against GPU (main workload)

Command: `scripts/bench.sh cpu-gpu` (Windows: `scripts/bench.ps1 cpu-gpu`), which runs `python scripts/bench/ollama_cpu_gpu.py --out reports/perf/cpu-gpu.json`. Commit `0a29155`, clean tree, 2026-12-24 08:32 UTC. Ollama 0.40.21; CPU runs pass `num_gpu: 0`, GPU runs let Ollama offload every layer; each mode is warmed up first. The script fails unless Ollama reports the model in VRAM in the GPU mode and out of it in the CPU mode; the VRAM column is the `nvidia-smi` difference across the warm-up, because Ollama's own figure is wrong for Gemma 4 (243 MB reported).

| Workload                                                                                 |        CPU (i7-13620H) |  GPU (RTX 5060 Laptop) |   Speed-up | GPU memory added |
| ---------------------------------------------------------------------------------------- | ---------------------: | ---------------------: | ---------: | ---------------: |
| Embedding, bge-m3, 167 paragraph chunks in batches of 16                                 | 7.0 chunks/s (23.94 s) | 31.8 chunks/s (5.26 s) |       4.5x |          811 MiB |
| Answer, `qualitypilot/gemma4-e4b-text`, 10 short grounded prompts: first token p50 / p95 |       1,307 / 2,915 ms |           107 / 169 ms |  12x / 17x |        3,499 MiB |
| Same answers: full answer p50 / p95                                                      |       2,391 / 5,057 ms |           320 / 448 ms | 7.5x / 11x |                  |
| Same answers: generated tokens per second (median)                                       |                   22.0 |                  153.8 |       7.0x |                  |

The GPU embedding pass lasts about 5 s, so it varies between runs: a run ten minutes earlier on the same code (`781a338`, before the VRAM fix in the script) measured 45.1 chunks/s. Read the embedding speed-up as 4.5x to 6.5x.

These numbers time the model alone (Ollama API), without retrieval. In the application the embedder runs on the CPU by choice: a query is one short text, and keeping it off the GPU leaves about 1.5 GB of VRAM free (`reports/model_selection.md`, GPU memory), while the reranker and the chat model stay on the GPU. Re-indexing the demo corpus on the CPU takes about 30 s (`ingestSeconds` in `reports/eval/retrieval-final.json`).

## LLM server: llama.cpp against Ollama

Command: `python scripts/bench/llamacpp_vs_ollama.py --llama-server <folder>/llama-server.exe --gguf <Ollama store>/blobs/sha256-370c2879... --out reports/perf/llamacpp-vs-ollama.json`. Commit `f9b0319` (report committed in `38369e6`), 2026-12-24. Both servers load the same GGUF file, the `gemma4:e4b` blob from the Ollama store, with every layer on the GPU, and answer the same 10 short grounded prompts as the CPU against GPU table (160-token limit, temperature 0, streamed), one server at a time. llama.cpp is release b13683 (CUDA 13.5 build, checksums verified against the release page) with `--jinja --reasoning off`; Ollama is 0.40.21 with `qualitypilot/gemma4-e4b-text`.

Rule written before the run: llama.cpp replaces Ollama only if it is more than 10 % better on both first-token p95 and median tokens per second.

| Server | First token p50 / p95 | Full answer p50 / p95 | Tokens per second (median) | GPU memory added |
| --- | ---: | ---: | ---: | ---: |
| Ollama 0.40.21 | 103 / 169 ms | 321 / 452 ms | 148.4 | 3,494 MiB |
| llama.cpp b13683 | 79 / 94 ms | 591 / 872 ms | 59.5 | 3,477 MiB |

llama.cpp starts answering 44 % sooner at p95, but generates at 40 % of Ollama's speed, so its full answers take about twice as long. The rule keeps Ollama (ADR 0018). This run did not look for the cause of the slower generation. A first run without `--reasoning off` is discarded: Gemma 4's chat template spent the whole 160-token budget on thinking, so it produced no answer text.

## API load test (k6)

Command: `scripts/bench.sh k6` (Windows: `scripts/bench.ps1 k6`): the `grafana/k6:2.4.0` image runs `scripts/bench/k6-api.js` against the production build (`next start` on port 3101) signed in as a demo user, then `python scripts/bench/k6_report.py` writes `reports/perf/k6-api.json`. Commit `559e791` (Next.js 15.5.31, zod 4), clean tree, 2026-12-24 08:27 UTC. An earlier run the same morning, taken while two Docker image builds were running, was discarded: its search p50 was 1,654 ms against 913 ms here. The reranker and the chat model run on the GPU, the embedder on the CPU, as in the application. Search runs 60 s with 5 concurrent users; chat runs 90 s each at 1, 2 and 4 concurrent users, full answers (not streamed).

| Scenario                                      | Concurrent users | Requests | Failed | p50 ms | p95 ms | p99 ms |
| --------------------------------------------- | ---------------: | -------: | -----: | -----: | -----: | -----: |
| POST /api/search (hybrid search and reranker) |                5 |      247 |    0 % |    913 |  2,173 |  2,436 |
| POST /api/chat (search, abstention, answer)   |                1 |       35 |    0 % |  2,852 |  3,682 |  3,735 |
| POST /api/chat                                |                2 |       39 |    0 % |  5,346 |  6,647 |  6,810 |
| POST /api/chat                                |                4 |       40 |    0 % | 10,775 | 13,377 | 13,669 |

The local model answers one request at a time, so chat latency grows with the number of users waiting: with four users at once, a full answer takes about 11 s at the median, against 2.9 s for one user. The streamed chat in the browser shows the first words much earlier (first token p95 1.1 s in the answer evaluation, `reports/model_selection.md`). A team larger than a few concurrent users needs a GPU server or a hosted model (the provider switch, ADR 0002).

## Lighthouse

Command: `RECORD_BASE_URL=http://localhost:3101 pnpm --filter web-e2e exec playwright test -c recording lighthouse`. It signs in as the demo admin in Chromium and runs Lighthouse 13.9.1 (desktop preset) on each screen through the same browser, so the session is kept. Production build of `bf13c02`; report from `f2f4eb5`, which changed only the script; clean tree; 2026-12-24; `reports/perf/lighthouse.json`. The report records each page's final address, which proves the signed-in pages were measured and not the sign-in redirect.

| Screen | Performance | Accessibility | Best practices | CLS | LCP |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sign in | 100 | 100 | 100 | 0.000 | 179 ms |
| Quality cockpit | 100 | 100 | 100 | 0.004 | 227 ms |
| Chat | 100 | 100 | 100 | 0.000 | 219 ms |
| PFMEA list | 100 | 100 | 100 | 0.000 | 223 ms |
| Audit planner | 100 | 100 | 100 | 0.000 | 278 ms |
| Document check | 100 | 100 | 100 | 0.010 | 226 ms |
| 8D reports | 100 | 100 | 100 | 0.005 | 223 ms |
| Documents (admin) | 100 | 100 | 100 | 0.011 | 221 ms |

The first run scored 98 for accessibility on every screen because no page had a `main` landmark; the page shells now render one (`41c40b2`). The same commit shortened the sign-in entrance animation from 1,000 ms to 200 ms and turns it off under `prefers-reduced-motion`. The desktop preset fits a tool used at a workstation; the 390 px layout is covered by the screen captures, not by this table.

## Docker images

Measured on this laptop on 2026-12-24 with Docker Desktop (WSL 2), `docker compose build` and `docker image ls`.

| Image                                                    |    Size | Base                                                        |
| -------------------------------------------------------- | ------: | ----------------------------------------------------------- |
| `qualitypilot-web` (Next.js standalone server)           |  353 MB | distroless `nodejs24-debian13`, non-root                    |
| `qualitypilot-seed` (one-shot demo seed, full workspace) | 4.81 GB | `node:24.24.0-trixie-slim`                                  |
| `qualitypilot-reranker` (GPU profile only)               | 11.9 GB | `python:3.12.16-slim-trixie`, non-root, PyTorch CUDA 12.8   |

Sizes are unpacked sizes as `docker image ls` shows them with the containerd image store; the compressed web image is 86 MB. The web image was 456 MB on the Debian slim runtime before the distroless switch. The seed image was 2.53 GB until it switched to `pnpm fetch` from the lockfile and an offline install (review fix in `e006a9a`), which brings in every package of the lockfile; it runs once and is not needed afterwards. The reranker image is almost entirely the CUDA build of PyTorch; its first build took 136 min on this connection, nearly all of it downloading the CUDA wheels. Build times for both images together: 16 min 35 s for the first build (dependency and base-image downloads on a slow connection, about 0.5 MB/s), 18 min 1 s after the Next.js upgrade invalidated the dependency layer, and 2 min 49 s for a rebuild with the dependency layer cached. Moving every base image to Debian 13 rebuilt all three images in 8 min 5 s, with the package caches already filled. Starting the stack from built images and seeded volumes takes 41 s to the end of `docker compose up -d` (`scripts/smoke.sh` then passes).

## GPU profile in Docker

Command: `docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --wait`, then `scripts/smoke.sh` and the Playwright suite against `http://localhost:3100`. Stack files at commit `b0cfc79`. Docker Desktop 4.82.0 (WSL 2), RTX 5060 Laptop GPU, 2026-12-24.

- The reranker container runs on CUDA: PyTorch 2.11.0+cu128 sees the RTX 5060 (Blackwell) and serves `BAAI/bge-reranker-v2-m3` in fp16, peak 1,094 MB of GPU memory (`/health`).
- Ollama in the container runs the chat model on the GPU (`ollama ps`: `qualitypilot/gemma4-e4b-text`, 100% GPU) and the embedder on the CPU, as configured (`EMBEDDING_DEVICE=cpu`). GPU memory in use went from 4,135 MiB to 7,391 MiB once the chat model loaded.
- `scripts/smoke.sh` passes, including the CORS and chat-URL checks.
- The four journeys pass (upload, cited answer, PFMEA with Excel export, document check); the PFMEA journey needed a retry. Of the role scenarios, 8 of 10 passed in the run; the other two timed out while loading the sign-in page, with no assertion failing.

The retries and timeouts come from this machine, not from the stack: the Docker VM has 15.8 GB, another project's containers held 7.9 GB of it, and its 4 GB of swap was full. In that state PostgREST hit statement timeouts, the container DNS failed once (`could not translate host name "db"`), and one request failed with "JWT issued at future" after the VM clock moved. The QualityPilot stack itself used 4.5 GB. The same 12 tests pass 12 of 12 against the native production build on the same code (`559e791`).

Two defects were found and fixed by this check; neither was visible to the HTTP-only smoke test before: the gateway sent no CORS headers, so a browser could not sign in, and the stored local LLM URL (`llm_config.local_url`, default `http://127.0.0.1:11434`) pointed the chat at the web container itself. The smoke test now checks both.

The speed of the GPU against the CPU is measured on the host with the same Ollama version, in "CPU against GPU" above.
