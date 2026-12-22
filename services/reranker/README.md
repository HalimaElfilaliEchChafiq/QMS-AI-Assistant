# Reranker service

A small FastAPI service that scores (query, passage) pairs with a cross-encoder. The web app calls it after hybrid search to reorder the top candidates (`packages/ingestion/src/rerank.ts`, enabled when `RERANK_URL` is set). Model choice and measurements: `reports/model_selection.md`, ADR 0008.

## Run

Requires Python 3.11 and [uv](https://docs.astral.sh/uv/). The lockfile pins PyTorch built for CUDA 12.8, which supports the RTX 50 series; without an NVIDIA GPU the service runs on CPU (slower, see `docs/PERFORMANCE.md`).

```bash
cd services/reranker
uv sync --frozen
uv run --frozen python -m reranker        # listens on http://127.0.0.1:8090
```

The first start downloads the model (about 2.2 GB for the default) into the Hugging Face cache (`HF_HOME`).

## API

- `GET /health`: model, pinned revision, device, dtype, peak GPU memory.
- `POST /rerank` with `{"query": "...", "documents": ["...", "..."], "top_n": 10}` (`top_n` optional): returns `{"model": "...", "results": [{"index": 0, "score": 1.23}, ...], "elapsed_ms": 41.0}`, results sorted by score, highest first. Requests over the limits below are rejected with HTTP 422.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `RERANK_MODEL` | `BAAI/bge-reranker-v2-m3` | Hugging Face repo id |
| `RERANK_REVISION` | pinned commit | Model revision |
| `RERANK_DEVICE` | `auto` | `auto`, `cuda` or `cpu` |
| `RERANK_BATCH_SIZE` | `8` | Pairs per forward pass (pairs are sorted by length first) |
| `RERANK_MAX_LENGTH` | `512` | Tokens per pair |
| `RERANK_MAX_DOCUMENTS` | `100` | Passages per request |
| `RERANK_MAX_CHARS` | `8000` | Characters per query or passage |
| `RERANK_HOST`, `RERANK_PORT` | `127.0.0.1`, `8090` | Listen address |

## Checks

```bash
uv run --frozen ruff check . && uv run --frozen ruff format --check .
uv run --frozen mypy src tests
uv run --frozen pytest
```
