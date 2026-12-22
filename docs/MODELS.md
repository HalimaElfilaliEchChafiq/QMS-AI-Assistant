# Models

Every model the project runs or has benchmarked, with its licence and pinned revision (CLAUDE.md B.9). Selection measurements: `reports/model_selection.md`.

Licences were read on each model card on Hugging Face (dates in the table). Parameter counts of the Hugging Face models run by `services/reranker` were computed from the downloaded safetensors headers; for models served by Ollama the source is given in the cell. VRAM is measured on the RTX 5060 Laptop GPU by the bake-off scripts.

## In use

| Role | Model | Repository | Pinned revision | Licence (checked) | Parameters | Format / quantisation | Measured VRAM |
|---|---|---|---|---|---|---|---|
| Embeddings | BGE-M3 | `BAAI/bge-m3`, served by Ollama as `bge-m3` | HF `5617a9f61b028005a4858fdac845db406aefb181`; Ollama digest `790764642607` | MIT (2026-12-22) | 568 M (model card) | GGUF F16 (Ollama) | 812 MiB (nvidia-smi delta) |
| Reranker | bge-reranker-v2-m3 | `BAAI/bge-reranker-v2-m3` | `953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e` | Apache-2.0 (2026-12-21) | 568 M | safetensors F32, run in fp16 | 1,191 MB peak |
| Local LLM | Gemma 4 E4B (instruction-tuned) | `google/gemma-4-E4B-it`, served by Ollama as `gemma4:e4b` | Ollama digest `dc35e8d9c606` | Apache-2.0 (2026-12-22) | E4B, effective 4 B (model name) | GGUF Q4_K_M (Ollama) | 4,546 MiB (nvidia-smi delta) |

## Benchmarked, not selected

| Role | Model | Repository | Pinned revision | Licence (checked) | Parameters | Format | Measured VRAM | Reason |
|---|---|---|---|---|---|---|---|---|
| Reranker | Qwen3-Reranker-0.6B | `Qwen/Qwen3-Reranker-0.6B` | `e61197ed45024b0ed8a2d74b80b4d909f1255473` | Apache-2.0 (2026-12-21) | 596 M | safetensors BF16, run in fp16 | 1,264 MB peak | Same quality within the intervals at 2.9 times the latency |
| Reranker | mxbai-rerank-large-v2 | `mixedbread-ai/mxbai-rerank-large-v2` | `ca7e1ee484c37c0ddd8d178a9a5c33cec575c5e6` | Apache-2.0 (2026-12-21) | 1,544 M | safetensors F16 | 3,224 MB peak | Not better on any metric, six times slower, too large next to a 9 B LLM |
| Local LLM | Qwen3.5-9B | `Qwen/Qwen3.5-9B`, served by Ollama as `qwen3.5:9b` | Ollama digest `56671c2ab938` | Apache-2.0 (2026-12-22) | 9 B (model name) | GGUF Q4_K_M (Ollama) | 5,531 MiB (nvidia-smi delta) | Failed the latency budget: first token p95 14.6 s and 16.3 s in two runs (budget 1.5 s) |
| Local LLM | Qwen3.5-4B | `Qwen/Qwen3.5-4B`, served by Ollama as `qwen3.5:4b` | Ollama digest `d8b0f5e9760c` | Apache-2.0 (2026-12-22) | 4 B (model name) | GGUF Q4_K_M (Ollama) | 3,752 MiB (nvidia-smi delta) | Within budget but lower grounded hits (0.843) and supported sentences; kept as the low-VRAM fallback |
| Embeddings | nomic-embed-text v1.5 (prefixed) | `nomic-ai/nomic-embed-text-v1.5`, served by Ollama as `nomic-embed-text` | HF `e9b6763023c676ca8431644204f50c2b100d9aab`; Ollama digest `0a109f422b47` | Apache-2.0 (2026-12-21) | 137 M (model card) | GGUF F16 (Ollama) | 470 MiB (nvidia-smi delta) | Previous default; recall@5 0.988 and MRR@10 0.919 against 1.000 and 0.947, intervals overlapping; kept registered for databases not yet re-indexed |
| Embeddings | Qwen3-Embedding-0.6B | `Qwen/Qwen3-Embedding-0.6B`, served by Ollama as `qwen3-embedding:0.6b` | HF `97b0c614be4d77ee51c0cef4e5f07c00f9eb65b3`; Ollama digest `ac6da0dfba84` | Apache-2.0 (2026-12-22) | 0.6 B (model name) | GGUF Q8_0 (Ollama) | 1,283 MiB (nvidia-smi delta) | Lowest recall@5 (0.976) and MRR@10 (0.868) of the four, most VRAM |
| Embeddings | EmbeddingGemma-300m | `google/embeddinggemma-300m`, served by Ollama as `embeddinggemma:300m` | HF revision not readable (gated repository, HTTP 401); Ollama digest `85462619ee72` | Gemma Terms of Use (2026-12-22), use restrictions | 300 M (model name) | GGUF BF16 (Ollama) | 805 MiB (nvidia-smi delta) | Recall@5 0.988, MRR@10 0.915, below BGE-M3; its licence is not a permissive open-source licence |

## Where weights are stored

- Hugging Face models: the Hugging Face cache (`HF_HOME`, default `~/.cache/huggingface`), downloaded at the pinned revision by `services/reranker` on first start. Nothing is committed to git.
- Ollama models: Ollama's model store (`~/.ollama/models`).
