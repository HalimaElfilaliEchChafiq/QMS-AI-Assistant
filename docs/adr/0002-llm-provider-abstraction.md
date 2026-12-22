# 0002. LLM provider abstraction

Date: 2026-12-21. Status: accepted. API shapes checked on 2026-12-21 against the Ollama, OpenAI and Anthropic API references.

## Context
`CLOUD_LLM_PROVIDER=anthropic` was documented but threw "not yet supported"; Groq was detected from the key prefix `gsk_`; there were no retries, no structured output and no latency logging.

## Options considered
1. Vercel AI SDK. Good streaming support, but a large dependency for three HTTP calls and it hides the request bodies we want to test.
2. LangChain.js. Rejected: heavy, and we need none of its chains.
3. A small in-house interface over `fetch` with injectable `fetch` for tests. Chosen.

## Decision
`LLMProvider` with three implementations (Ollama, OpenAI-compatible, Anthropic) selected by `LLM_PROVIDER` or the admin config, never by key format. JSON-schema output is passed natively (Ollama `format`, OpenAI `response_format`) or as a system instruction (Anthropic). Every request has a timeout (60 s by default). Retries with exponential backoff on 408/429/5xx and on connection failures or timeouts only; programming errors and caller cancellations are not retried. Error messages carry the HTTP status but never the response body, which is kept in a `detail` field for server logs. Every attempt reports provider, model, latency and tokens to an optional sink.

## Consequences
Any OpenAI-compatible server (Groq, vLLM, llama.cpp `llama-server`) works through `LLM_BASE_URL`. Streaming still has to be added to the interface (Phase 3).
