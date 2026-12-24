# Model selection

These are the model bake-offs. Each section gives the selection rule, which was written before the measurements, then the candidates, the measured results and the decision. Licences, pinned revisions and sizes are in `docs/MODELS.md`.

Every number below comes from the clean measurement run on gold set v2: 173 questions (`packages/eval/gold/questions.json`, commit `d11ce9a`), of which 153 have a gold passage and 20 are unanswerable. The runs were made at commit `c757a6f` on 2026-12-22, and their reports were committed in `b505ff4`. An earlier version of this file used the 97-question gold set v1; those numbers are superseded and are no longer quoted here.

Hardware for every measurement:
- Intel Core i7-13620H, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU (8 GB, driver 621.47).
- Windows 11 Home on AC power, Windows power plan "Balanced", Node v24.17.0.
- The GIGABYTE performance mode is set in a vendor application that these scripts cannot read, so it is not recorded.

Brackets are 95 % percentile-bootstrap intervals over questions (2,000 resamples, fixed seed).

## Reranker

Rule: best nDCG@10 within 150 ms for 50 candidates.

How it was measured:
- Command: `bash scripts/rerank_bakeoff.sh`.
- For each candidate, the script starts `services/reranker` at a pinned revision (fp16 on CUDA, length-sorted batches of 8).
- It then runs the retrieval evaluation in `rerank` mode: clause chunker, BGE-M3 embeddings, and the cross-encoder over the top 30 hybrid candidates.
- Last, it times 30 requests of 30 passages and 30 requests of 50 passages, with passage lengths that follow the corpus's clause-chunk distribution (`scripts/rerank_latency.py`).
- One correction: the `--note` text inside the three retrieval reports still says "prefixed nomic embedder". That text was copied from the v1 run. The recorded embedding model in each report is `ollama/bge-m3`.

Quality over 153 scored questions (source: `reports/eval/retrieval-rerank-<model>.json`, summarised in `reports/eval.md`):

| Model | nDCG@10 | MRR@10 | Recall@1 | Recall@5 | Leaked queries |
|---|---|---|---|---|---|
| none (hybrid only) | 0.876 [0.84, 0.91] | 0.843 [0.80, 0.89] | 0.771 | 0.941 | 0 / 173 |
| BAAI/bge-reranker-v2-m3 | 0.927 [0.90, 0.95] | 0.904 [0.87, 0.94] | 0.843 | 0.987 | 0 / 173 |
| Qwen/Qwen3-Reranker-0.6B | 0.933 [0.91, 0.96] | 0.910 [0.88, 0.94] | 0.843 | 0.987 | 0 / 173 |
| mixedbread-ai/mxbai-rerank-large-v2 | 0.925 [0.90, 0.95] | 0.901 [0.86, 0.94] | 0.843 | 0.980 | 0 / 173 |

Latency and memory: server-side time per request over 30 requests, after 3 warm-up requests. Peak GPU memory is the value PyTorch reports. Source: `reports/rerank/latency-rerank-<model>-<30|50>.json`, measured 2026-12-22 11:40 to 11:58 UTC.

| Model | 30 passages p50 / p95 ms | 50 passages p50 / p95 ms | Peak GPU memory |
|---|---|---|---|
| bge-reranker-v2-m3 | 170 / 215 | 248 / 290 | 1,191 MB |
| Qwen3-Reranker-0.6B | 507 / 574 | 757 / 817 | 1,263 MB |
| mxbai-rerank-large-v2 | 1,045 / 1,219 | 1,588 / 1,692 | 3,224 MB |

Decision: **bge-reranker-v2-m3**, unchanged from gold set v1.
- No candidate meets the 150 ms budget for 50 candidates on this laptop. The rule therefore selects nothing. The fallback is the fastest candidate whose quality is not measurably below the best one.
- Qwen3-Reranker-0.6B has the highest point estimates: nDCG@10 is 0.006 higher than bge and MRR@10 is 0.006 higher, but the intervals overlap almost entirely. It is three times slower.
- mxbai-rerank-large-v2 is not better than bge on any metric. It is six times slower and needs 3.2 GB of VRAM.
- On the harder set, reranking clearly helps. With bge, MRR@10 rises from 0.843 to 0.904, recall@1 from 0.771 to 0.843 and recall@5 from 0.941 to 0.987. The intervals for nDCG@10 and MRR@10 do not overlap with hybrid alone.

Measured miss: bge needs 248 ms p50 for 50 candidates, not 150 ms. The application reranks 30 candidates (170 ms p50). Open options, not yet measured: ONNX Runtime or TensorRT inference, a smaller candidate pool, and the GPU's maximum-performance power mode.

## Embeddings

Rule, written before the run: best recall@5 on the gold set, then best MRR@10, among models with a permissive licence that fit in VRAM next to the LLM and the reranker. Qwen3-Embedding-4B was to be tried only if VRAM allowed. It does not fit, so it was not run.

Source: `reports/embeddings.md`, from `pnpm --filter @kit/eval eval:embeddings` (commit `c757a6f`, 2026-12-22 11:34 UTC). The test uses dense retrieval only, with exact cosine in memory over the same clause chunks for every model, on the 153 scored questions.

| Model | Licence | Dim. | Recall@1 | Recall@5 | MRR@10 | Index chunks/s | Query p50 / p95 ms | VRAM (nvidia-smi delta) |
|---|---|---|---|---|---|---|---|---|
| nomic-embed-text v1.5 (prefixed) | Apache-2.0 | 768 | 0.752 | 0.935 [0.90, 0.97] | 0.834 [0.78, 0.88] | 54.3 | 45 / 79 | 535 MiB |
| Qwen3-Embedding-0.6B | Apache-2.0 | 1,024 | 0.739 | 0.922 [0.88, 0.96] | 0.814 [0.76, 0.87] | 48.6 | 48 / 75 | 1,291 MiB |
| **BGE-M3** | MIT | 1,024 | 0.778 | 0.974 [0.95, 0.99] | 0.868 [0.83, 0.91] | 42.1 | 51 / 69 | 847 MiB |
| EmbeddingGemma-300m | Gemma Terms of Use | 768 | 0.804 | 0.967 [0.93, 0.99] | 0.870 [0.82, 0.91] | 57.3 | 53 / 78 | 782 MiB |

Paired comparison (BGE-M3 minus each other model, on the same questions, paired bootstrap):

| Compared with | Recall@5 difference | MRR@10 difference |
|---|---|---|
| nomic-embed-text v1.5 | +0.039 [+0.007, +0.078] | +0.034 [-0.006, +0.081] |
| Qwen3-Embedding-0.6B | +0.052 [+0.013, +0.092] | +0.054 [+0.013, +0.098] |
| EmbeddingGemma-300m | +0.007 [-0.013, +0.033] | -0.001 [-0.034, +0.033] |

Decision: **BGE-M3**, unchanged from gold set v1 (ADR 0013).
- On the harder set, BGE-M3 is measurably ahead of nomic and Qwen3-Embedding on recall@5. On gold set v1 the intervals overlapped.
- The gain comes mostly from paraphrase questions (recall@5 1.000 against 0.889 for nomic) and multi-document questions (0.750 against 0.583). The per-category table is in `reports/embeddings.md`.
- EmbeddingGemma ties BGE-M3 within the intervals. It is under the Gemma Terms of Use, which add use restrictions, so the licence clause excludes it.
- Since commit `738c8bc` the application runs BGE-M3 on the CPU (`EMBEDDING_DEVICE=cpu`) to free GPU memory. The VRAM column above is the GPU cost measured during the bake-off. It is not what the application uses now. See "GPU memory with every model loaded" below.

## Local LLM

Rule, written before the runs: choose Qwen3.5-9B unless it fails the latency budget. The budget is time to first token p95 at most 1.5 s, and full answer p95 at most 6 s. If the 9B fails, choose the candidate with the best answer quality within the budget. Quality is read from grounded hits, supported sentences, citation precision, abstention accuracy and PFMEA schema validity.

### Current re-run (commit `1fd4b2b`, CI subset)

The full-set runs below predate prompt and retrieval changes, so the three candidates were re-run with a clean tree on 2026-12-24 at commit `1fd4b2b`, after the zod 4 upgrade, with the commands listed in `reports/answers.md`. The runs used the CI subset: 58 questions and 68 answers, plus 6 PFMEA scenarios. The full set would have taken several hours with Qwen3.5-9B, which is over the 45-minute cap (`docs/AUDIT.md`, "Decisions and scope"). During the runs the desktop, a browser and the production web server were running, and the embedder runs on the CPU, so these latencies rank the models but are higher than on an idle machine.

| Model | Abstention accuracy | Grounded hits | Supported sentences | Citation precision (passage / document) | Uncited sentences | PFMEA valid first / after repair | First token p50 / p95 ms | Total p50 / p95 ms | PFMEA p95 ms |
|---|---|---|---|---|---|---|---|---|---|
| qwen3.5:9b | 0.897 [0.82, 0.96] | 0.895 [0.79, 0.98] | 0.821 [0.75, 0.89] | 0.404 / 0.670 | 0.157 | 1.000 / 1.000 | 10,975 / 13,814 | 20,963 / 31,015 | 32,847 |
| **qualitypilot/gemma4-e4b-text** | 0.882 [0.80, 0.96] | 0.895 [0.79, 0.98] | 0.917 [0.86, 0.97] | 0.613 / 0.823 | 0.015 | 1.000 / 1.000 | 1,072 / 2,020 | 1,917 / 2,824 | 3,288 |
| qwen3.5:4b | 0.868 [0.78, 0.94] | 0.895 [0.79, 0.98] | 0.791 [0.71, 0.87] | 0.409 / 0.624 | 0.233 | 1.000 / 1.000 | 1,268 / 2,152 | 3,552 / 5,867 | 7,640 |

The re-run confirms the decision. Qwen3.5-9B fails the latency budget by a wide margin. Gemma 4 E4B has the highest supported-sentence rate and citation precision, the lowest uncited-sentence rate and the lowest latency. The abstention and grounded-hit intervals overlap: on these metrics the subset does not separate the models. On this run no candidate met the 1.5 s first-token budget: Gemma's first-token p95 was 2,020 ms, of which the model's own time to first token was 1,137 ms and retrieval (embedding on the CPU, search and reranking) the rest; its full answer p95 of 2,824 ms is within the 6 s budget.

### Earlier full-set runs (commit `c757a6f`, history)

How it was measured:
- Command: `bash scripts/llm_bakeoff.sh`, which runs `pnpm --filter @kit/eval eval:answers --label <label> --model <model> --think off --reranker http://127.0.0.1:8090` for each candidate.
- All three runs used commit `c757a6f`, 2026-12-22, between 11:58 and 12:15 UTC.
- Each run covers 173 questions and 212 answers: the restricted questions are also asked by a low-clearance user.
- Setup: Ollama, Q4_K_M weights, BGE-M3 on the CPU, reranker resident on the GPU.
- Source: `reports/answers.md` and `reports/eval/answers-<label>.json`.

| Model | Abstention accuracy | Grounded hits | Supported sentences | Citation precision (passage / document) | PFMEA valid first / after repair | First token p50 / p95 ms | Total p50 / p95 ms | PFMEA p50 / p95 ms |
|---|---|---|---|---|---|---|---|---|
| qwen3.5:9b | 0.868 [0.82, 0.91] | 0.895 [0.85, 0.94] | 0.897 [0.87, 0.92] | 0.449 / 0.615 | 1.000 / 1.000 | 1,503 / 2,267 | 3,430 / 6,626 | 10,382 / 15,259 |
| **qualitypilot/gemma4-e4b-text** | 0.868 [0.82, 0.91] | 0.876 [0.82, 0.93] | 0.970 [0.95, 0.98] | 0.620 / 0.756 | 1.000 / 1.000 | 809 / 1,325 | 1,405 / 2,098 | 2,368 / 4,456 |
| qwen3.5:4b | 0.868 [0.82, 0.91] | 0.863 [0.81, 0.91] | 0.792 [0.75, 0.83] | 0.487 / 0.725 | 1.000 / 1.000 | 1,068 / 1,417 | 2,499 / 3,626 | 4,783 / 7,992 |

`qualitypilot/gemma4-e4b-text` is `gemma4:e4b` without its vision and audio projector. It has the same weights, renderer and parameters, and `pnpm models:setup` derives it from the pulled model (commit `738c8bc`). The application sends only text to the local model, because images are cloud-only and voice input uses Whisper.

Decision: **qualitypilot/gemma4-e4b-text** (ADR 0012).
- **Qwen3.5-9B** fails both limits of the budget: first token p95 is 2,267 ms against 1,500 ms, and total p95 is 6,626 ms against 6,000 ms.
  - With the embedder moved to the CPU, its first token p95 fell from 14.6 s (gold set v1, about 510 MiB of GPU memory free) to 2.3 s. That confirms GPU memory pressure as the main cause of the earlier slowness, but the 9B still misses the budget.
- **Gemma 4 E4B (text)** and **Qwen3.5-4B** both meet the budget.
  - Gemma 4 has the best supported-sentence rate (0.970) and the best citation precision (0.620 per passage).
  - Its grounded hits (0.876) fall inside the 9B's interval.
  - It drafts PFMEAs four times faster than the 9B.
- **Qwen3.5-4B** stays the fallback for machines with less free VRAM. Its supported-sentence rate (0.792) and its uncited-sentence rate (0.177, against 0.027 for Gemma 4) are clearly worse.
- **Abstention accuracy** is 0.868 for all three models, with the same answer rate (0.895) in each run. On this set the calibrated retrieval gate in `packages/llm/src/chat-stream.ts`, which runs before the model, made every abstention decision, so abstention does not rank the models.

These three runs come from one commit without uncommitted changes. The Gemma report file was later replaced by the final run of the selected model with the current prompts (commit `d6c3b5d`, idle machine): abstention accuracy 0.877, citation precision 0.571 per passage and 0.765 per document, supported sentences 0.940, first token p95 1,122 ms, full answer p95 2,283 ms. The bake-off version is kept in git: `git show b505ff4:reports/eval/answers-gemma4-e4b-text.json`. The cross-commit provenance limit of the v1 runs no longer applies.

### Serving: llama.cpp against Ollama

llama.cpp and Ollama were compared on this machine. On the same Gemma 4 E4B GGUF, llama.cpp b13683 had a lower first-token p95 (94 ms against 169 ms) but generated 59.5 tokens per second against Ollama's 148.4, so its full answers took longer (872 ms against 452 ms at p95). The rule written before the run required a gain of more than 10 % on both measures, so Ollama stays. Details: `docs/PERFORMANCE.md`, "LLM server", and `reports/perf/llamacpp-vs-ollama.json`.

## Document parser

Command: `python scripts/bench/parser_bakeoff.py --chrome <chromium> --out reports/parser/bakeoff.json` (`reports/parser/bakeoff.json`, commit `a517ceb`, clean tree, 2026-12-24, CPU only: Intel Core i7-13620H).

Four documents of the demo corpus rendered to PDF by Chromium: the housing control plan, the quality manual, the internal audit procedure and a synthetic PFMEA worksheet (`scripts/bench/fixtures/`), 6 pages with 16 table rows and 44 clause headings. A table row counts as intact when every cell of the row appears, in order, on one line of the parser's output.

Rule, written before the run: highest share of table rows intact (shares rounded to the nearest 0.05), ties broken by clause headings found, then by seconds per page; at most 10 s per page on the CPU; code and weights under a permissive licence.

| Parser | Rows intact | Table cells found | Clause headings | Word recall | Seconds per page | Licence | Eligible |
|---|---|---|---|---|---|---|---|
| pdf-parse 1.1.4 (current) | 0 / 16 | 0.072 | 44 / 44 | 0.959 | 0.12 | MIT | yes |
| Docling 2.159.2 | 14 / 16 (0.875) | 0.842 | 44 / 44 | 0.997 | 1.80 (models loaded once) | MIT code; models CDLA-Permissive-2.0 and Apache-2.0 | yes |
| MinerU 4.4.6 (basic tier) | 16 / 16 | 0.947 | 44 / 44 | 0.997 | 3.00 | Apache-2.0 with additional terms; the ONNX model bundle states no licence | no (licence) |
| PaddleOCR-VL 1.8 | 16 / 16 | 0.947 | 44 / 44 | 1.000 | 276.75 | Apache-2.0 | no (over 10 s per page) |

Winner: **Docling**, the best eligible parser. MinerU and PaddleOCR-VL kept every row, but MinerU's model bundle carries no licence and PaddleOCR-VL needs over four minutes per page on this CPU. pdf-parse finds every heading and almost every word but breaks every table row into loose cells, which is why the control-plan and PFMEA tables were unusable for retrieval.

Docling's first measurement, through its command line, loaded the models for every document and took 11.17 to 11.39 s per page; the figures above load them once per process, as the service does (`docs/AUDIT.md`, decisions). Sample: 6 pages, so the rows-intact shares are coarse (one row is 0.0625); the gap between pdf-parse and the three layout-aware parsers is not.

Integration: `services/parser` (ADR 0016), optional through `PARSER_URL`, with pdf-parse as the fallback. The retrieval results in this file and in `docs/RESULTS.md` were measured on the Markdown sources of the corpus, not on PDFs, so they do not depend on the parser.

## Speech recognition

Command: `uv run scripts/bench/speech_bakeoff.py --out reports/speech/bakeoff.json --kokoro <folder with kokoro-v1.0.onnx and voices-v1.0.bin>`, commit `deca26e`, clean tree, 2026-12-24, CPU only (the default Docker profile has no GPU, and the GPU is reserved for the language model). Report: `reports/speech/bakeoff.json`.

There are no recordings of real shop-floor questions, so the test set is synthetic and labelled as such: 40 gold-set questions (178.7 s of audio) spoken by Kokoro-82M in four voices (two American, two British, female and male), each once clean and once mixed with generated machine noise (broadband noise, a 50 Hz hum and its harmonics) at 10 dB signal-to-noise ratio, seed 20261224. Word error rate is computed after normalising case, punctuation and dotted clause numbers; intervals are 95 % bootstrap intervals over questions.

Rule, written before the run: lowest WER on the noisy set among candidates whose real-time factor on the CPU is below 0.5 (a 5-second question transcribed in under 2.5 s).

| Model | Licence | WER clean | WER noisy | Real-time factor (noisy) |
|---|---|---:|---:|---:|
| Parakeet TDT 0.6B v3 (ONNX, onnx-asr 0.13.0) | CC-BY-4.0 | 0.023 [0.008, 0.041] | 0.028 [0.012, 0.046] | 0.19 |
| faster-whisper small (int8) | MIT | 0.044 [0.020, 0.072] | 0.044 [0.023, 0.067] | 0.40 |
| Whisper large-v3-turbo (faster-whisper, int8) | MIT | 0.021 [0.007, 0.040] | 0.030 [0.015, 0.047] | 1.68 |

- Parakeet wins under the rule. Its WER matches or slightly improves on Whisper small (the intervals overlap), at half the CPU time.
- Large-v3-turbo is as accurate but more than three times over the real-time limit on the CPU.
- Synthetic speech is cleaner than a real shop floor: these WERs are a lower bound, useful to rank the models, not a prediction of field accuracy.
- The application does not ship a transcription server: voice questions go to any OpenAI-compatible transcription endpoint (`WHISPER_LOCAL_URL`, `apps/web/app/api/chat/transcribe/route.ts`). Parakeet is the recommended model for that server; the configuration default stays `Systran/faster-whisper-small`, which more servers support. ADR 0017.

## GPU memory with every model loaded

Command: `python scripts/vram_stack.py --llm <model> --embed-device <gpu|cpu> --out reports/vram/stack-<before|after>.json`. The script loads the models one at a time and reads `nvidia-smi` memory.used after each step. Total GPU memory is 8,151 MiB. Both runs: commit `7668c6b`, clean tree, 2026-12-24 02:51 UTC, with the production server, two browsers and the desktop running.

| Configuration | Reranker only | + embedder | + LLM | Free with all loaded |
|---|---|---|---|---|
| Before: `gemma4:e4b`, BGE-M3 on the GPU (`stack-before.json`) | 2,552 MiB | 3,318 MiB | 7,146 MiB (7,593 MiB after the embedder is called again) | 558 MiB |
| After: `qualitypilot/gemma4-e4b-text`, BGE-M3 on the CPU (`stack-after.json`) | 2,560 MiB | 2,554 MiB | 6,054 MiB | 2,097 MiB |

The "reranker only" step includes what the desktop and the browsers use, which varies between runs (the previous measurement at `87bc207` had 1,821 MiB free after the change).

Answer latency before and after the change, same subset and commit (`1fd4b2b`, 68 answers, `reports/answers.md`, runs `vram-before` and `vram-after`): first token p95 1,516 ms before and 1,896 ms after, full answer p95 2,453 ms and 2,654 ms. Moving the embedder to the CPU freed about 1.5 GB and cost latency: the p95 values rose by 380 ms (first token) and 201 ms (full answer). Each figure is a single p95 over 68 answers on a machine that was not idle, so the size of the cost is uncertain; its direction is expected, since every question is now embedded on the CPU.

Peak during a recording (`python scripts/record_demo.py`, whose record stage runs `scripts/vram_record.py --out reports/vram/recording.json` around the Playwright recording of the demo scenes, commit `60b96c5`, clean tree). The script samples `nvidia-smi` every 250 ms while the recording runs in Chromium: sign-in, cockpit, a streamed chat answer, a PFMEA generated by the local model and the audit programme. Results: 7,495 MiB used before the run, a peak of 7,739 MiB, and at least 412 MiB free. The recording itself added 244 MiB. The high starting point came from other desktop programs that held GPU memory during this run (NVIDIA Broadcast, several browsers and media apps); with less room, Ollama kept most of the chat model on the CPU. The earlier recording at commit `5102021`, with those programs closed, peaked at 6,222 MiB with at least 1,929 MiB free, which meets the 1.5 GB headroom target. Close other GPU programs before recording to reproduce that.

Reranker on the CPU instead of the GPU (`reports/vram/rerank-<cpu|gpu>-30.json`, `scripts/rerank_latency.py`, 30 passages, commit `87bc207`): the CPU takes 9,246 ms p95, against 244 ms on the GPU. Moving the reranker off the GPU is therefore not an option for freeing memory.
