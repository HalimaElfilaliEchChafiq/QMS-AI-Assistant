# 0018. LLM server: Ollama kept after a measured comparison with llama.cpp

Date: 2026-12-24. Status: accepted.

## Context
CLAUDE.md B.9.4 asks to serve the local LLM with llama.cpp (`llama-server`) or Ollama, and to compare both on this laptop. The stack uses Ollama 0.40.21: it pulls the models, derives `qualitypilot/gemma4-e4b-text` (thinking off, ADR 0012), unloads idle models and runs in the Docker stack with the same API. llama.cpp release b13683 (CUDA 13.5 Windows build, checked on the release page on 2026-12-24) can serve the same GGUF file through an OpenAI-compatible API with JSON-schema constrained output.

## Options considered
1. Ollama, as today.
2. llama.cpp `llama-server`, loading the `gemma4:e4b` GGUF blob directly, with thinking off.

Rule written before the run: llama.cpp replaces Ollama only if it is more than 10 % better on both first-token p95 and median tokens per second.

## Decision
Ollama stays. On 10 grounded prompts with every layer on the GPU (`reports/perf/llamacpp-vs-ollama.json`, commit `f9b0319`), llama.cpp reached the first token sooner (p95 94 ms against 169 ms) but generated 59.5 tokens per second against 148.4, so its full answers took longer (p95 872 ms against 452 ms). It passes one half of the rule and fails the other.

## Consequences
- The provider layer still accepts any OpenAI-compatible endpoint (ADR 0002), so llama-server can be configured as the cloud or local endpoint without code changes.
- The comparison covers one llama.cpp build and one model at a 160-token answer length; the slower generation was measured, not explained. A later llama.cpp build may change the result.
- Ollama's own memory figure for Gemma 4 is wrong (243 MB reported), so both servers' GPU memory was read from `nvidia-smi`: about 3.5 GB each.
