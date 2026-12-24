# Models

Every model the project runs or has benchmarked, with its licence and pinned revision (CLAUDE.md B.9). Selection measurements: `reports/model_selection.md`.

Licences were read on each model card on Hugging Face (dates in the table). Parameter counts of the Hugging Face models run by `services/reranker` were computed from the downloaded safetensors headers; for models served by Ollama the source is given in the cell. VRAM is measured on the RTX 5060 Laptop GPU by the bake-off scripts.

## In use

| Role | Model | Repository | Pinned revision | Licence (checked) | Parameters | Format / quantisation | Measured VRAM |
|---|---|---|---|---|---|---|---|
| Embeddings | BGE-M3 | `BAAI/bge-m3`, served by Ollama as `bge-m3` | HF `5617a9f61b028005a4858fdac845db406aefb181`; Ollama digest `790764642607` | MIT (2026-12-22) | 568 M (model card) | GGUF F16 (Ollama) | 0 MiB in the application (runs on the CPU, `EMBEDDING_DEVICE=cpu`); 847 MiB on the GPU in the bake-off |
| Reranker | bge-reranker-v2-m3 | `BAAI/bge-reranker-v2-m3` | `953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e` | Apache-2.0 (2026-12-21) | 568 M | safetensors F32, run in fp16 | 1,191 MB peak |
| Local LLM | Gemma 4 E4B (instruction-tuned), text only | `google/gemma-4-E4B-it`, pulled by Ollama as `gemma4:e4b` and served as `qualitypilot/gemma4-e4b-text` (vision and audio projector removed by `pnpm models:setup`) | Ollama digest `dc35e8d9c606` (source model) | Apache-2.0 (2026-12-22) | E4B, effective 4 B (model name) | GGUF Q4_K_M (Ollama) | 3,494 MiB (nvidia-smi delta over the reranker, `reports/vram/stack-after.json`) |
| Document parser (optional service) | Docling layout model (Heron) and TableFormer, run by Docling 2.159.2 | `docling-project/docling-layout-heron`; `docling-project/docling-models` | `8f39ad3c0b4c58e9c2d2c84a38465abf757272d8` (pinned by `services/parser`); tag `v2.3.0` (pinned by Docling), cached as `fc0f2d45e2218ea24bce5045f58a389aed16dc23` | Apache-2.0; CDLA-Permissive-2.0 and Apache-2.0 (2026-12-24) | not measured | PyTorch, run on the CPU | 0 MiB (CPU) |
| Speech recognition (selected; optional, runs outside the stack) | Parakeet TDT 0.6B v3, ONNX export | `istupakov/parakeet-tdt-0.6b-v3-onnx`, export of `nvidia/parakeet-tdt-0.6b-v3` | `14bad591109f9512ad41f964d38c55b3c5d4a67e` | CC-BY-4.0, both repositories (2026-12-24); attribution to NVIDIA required | 600 M (NVIDIA model card) | ONNX, run by onnx-asr 0.13.0 on the CPU | 0 (CPU only) |

## Benchmarked, not selected

| Role | Model | Repository | Pinned revision | Licence (checked) | Parameters | Format | Measured VRAM | Reason |
|---|---|---|---|---|---|---|---|---|
| Reranker | Qwen3-Reranker-0.6B | `Qwen/Qwen3-Reranker-0.6B` | `e61197ed45024b0ed8a2d74b80b4d909f1255473` | Apache-2.0 (2026-12-21) | 596 M | safetensors BF16, run in fp16 | 1,263 MB peak | nDCG@10 0.933 against 0.927, intervals overlapping, at three times the latency |
| Reranker | mxbai-rerank-large-v2 | `mixedbread-ai/mxbai-rerank-large-v2` | `ca7e1ee484c37c0ddd8d178a9a5c33cec575c5e6` | Apache-2.0 (2026-12-21) | 1,544 M | safetensors F16 | 3,224 MB peak | Not better on any metric, six times slower, 3.2 GB of VRAM |
| Local LLM | Qwen3.5-9B | `Qwen/Qwen3.5-9B`, served by Ollama as `qwen3.5:9b` | Ollama digest `56671c2ab938` | Apache-2.0 (2026-12-22) | 9 B (model name) | GGUF Q4_K_M (Ollama) | 5,531 MiB (nvidia-smi delta) | Failed the latency budget: first token p95 2.27 s on the full gold set (budget 1.5 s) and 21.1 s on the CI-subset re-run at `796965d`, total p95 6.63 s and 45.5 s (budget 6 s) |
| Local LLM | Qwen3.5-4B | `Qwen/Qwen3.5-4B`, served by Ollama as `qwen3.5:4b` | Ollama digest `d8b0f5e9760c` | Apache-2.0 (2026-12-22) | 4 B (model name) | GGUF Q4_K_M (Ollama) | 3,752 MiB (nvidia-smi delta) | Lower supported sentences (0.806 against 0.914 for Gemma 4 on the re-run at `796965d`) and four times more uncited sentences (0.238 against 0.021); kept as the low-VRAM fallback |
| Embeddings | nomic-embed-text v1.5 (prefixed) | `nomic-ai/nomic-embed-text-v1.5`, served by Ollama as `nomic-embed-text` | HF `e9b6763023c676ca8431644204f50c2b100d9aab`; Ollama digest `0a109f422b47` | Apache-2.0 (2026-12-21) | 137 M (model card) | GGUF F16 (Ollama) | 535 MiB (nvidia-smi delta) | Previous default; recall@5 0.935 and MRR@10 0.834 against 0.974 and 0.868 for BGE-M3 (recall@5 difference interval excludes zero); kept registered for databases not yet re-indexed |
| Embeddings | Qwen3-Embedding-0.6B | `Qwen/Qwen3-Embedding-0.6B`, served by Ollama as `qwen3-embedding:0.6b` | HF `97b0c614be4d77ee51c0cef4e5f07c00f9eb65b3`; Ollama digest `ac6da0dfba84` | Apache-2.0 (2026-12-22) | 0.6 B (model name) | GGUF Q8_0 (Ollama) | 1,291 MiB (nvidia-smi delta) | Lowest recall@5 (0.922) and MRR@10 (0.814) of the four, most VRAM |
| Embeddings | EmbeddingGemma-300m | `google/embeddinggemma-300m`, served by Ollama as `embeddinggemma:300m` | HF revision not readable (gated repository, HTTP 401); Ollama digest `85462619ee72` | Gemma Terms of Use (2026-12-22), use restrictions | 300 M (model name) | GGUF BF16 (Ollama) | 782 MiB (nvidia-smi delta) | Recall@5 0.967, MRR@10 0.870, tied with BGE-M3 within the intervals; its licence is not a permissive open-source licence |
| Document parser | MinerU 2.5 pipeline, basic tier (MinerU 4.4.6) | `opendatalab/MinerU-4_models_onnx` | `e4fc880d61ed921c967ce796f2f9ec0956f65dce` (as downloaded) | No licence stated for the ONNX bundle (2026-12-24); MinerU code Apache-2.0 with additional terms | not measured | ONNX, CPU | 0 MiB (CPU) | Best table fidelity (16 of 16 rows) but fails the licence rule |
| Document parser | PaddleOCR-VL 1.8 with PP-DocLayoutV4 (paddleocr 3.8.0, paddlepaddle 3.3.1) | `PaddlePaddle/PaddleOCR-VL-1.8`; `PaddlePaddle/PP-DocLayoutV4` | `7ce6ff8e4aac449e61f6086641912161b09216ae`; `d77d29861881a39d6ca2585a586c34d8e0caffb1` | Apache-2.0 (2026-12-24) | not measured | Paddle, CPU | 0 MiB (CPU) | 16 of 16 rows but 277 s per page on the CPU, over the 10 s budget |
| Speech recognition | faster-whisper small (current setting of `WHISPER_LOCAL_MODEL`) | `Systran/faster-whisper-small` | `536b0662742c02347bc0e980a01041f333bce120` | MIT (2026-12-24) | 244 M (OpenAI Whisper paper, small) | CTranslate2, int8 on the CPU | 0 (CPU only) | Noisy WER 0.044 [0.023, 0.067] against 0.028 [0.012, 0.046] for Parakeet, intervals overlapping, at twice the CPU time (real-time factor 0.40 against 0.19) |
| Speech recognition | Whisper large-v3-turbo (faster-whisper conversion) | `mobiuslabsgmbh/faster-whisper-large-v3-turbo` (the page now shows the `dropbox-dash` organisation) | `0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf` | MIT (2026-12-24) | 809 M (`openai/whisper-large-v3-turbo` card) | CTranslate2, int8 on the CPU | 0 (CPU only) | Real-time factor 1.68 on the CPU, over the 0.5 limit set before the run; noisy WER 0.030, no better than Parakeet |

## Where weights are stored

- Hugging Face models: the Hugging Face cache (`HF_HOME`, default `~/.cache/huggingface`), downloaded at the pinned revision by `services/reranker` on first start. Nothing is committed to git.
- Ollama models: Ollama's model store (`~/.ollama/models`).
