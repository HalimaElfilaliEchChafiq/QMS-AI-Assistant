# Parser service

An optional FastAPI service that turns a PDF into Markdown with [Docling](https://github.com/docling-project/docling), keeping table rows and clause headings intact. When `PARSER_URL` is set, the web app sends uploaded PDFs here (`packages/ingestion/src/text-extractor.ts`); when it is not set, the app extracts the text with pdf-parse, and when the service fails it falls back to pdf-parse and logs a warning. Model choice and measurements: `reports/model_selection.md` (Document parser), ADR 0016.

## Run

Requires Python 3.11 or 3.12 and [uv](https://docs.astral.sh/uv/). Runs on the CPU.

```bash
cd services/parser
uv sync --frozen
uv run --frozen python -m parser_service      # listens on http://127.0.0.1:8091
```

Then set `PARSER_URL=http://127.0.0.1:8091` in `apps/web/.env.local` and restart the web app. The first start downloads Docling's layout and table-structure models (about 0.5 GB) into the Hugging Face cache (`HF_HOME`).

## API

- `GET /health`: `{"status": "ok", "device": "cpu"}` once the models are loaded; HTTP 503 before.
- `POST /parse` with the PDF bytes as the body (`Content-Type: application/pdf`): returns `{"markdown": "...", "pages": 3, "elapsed_ms": 5400.0}`. A body that is not a PDF gets HTTP 415, one over the size limit HTTP 413, and a PDF Docling cannot read HTTP 422.

The service keeps nothing: each PDF is converted in a temporary directory removed at the end of the request. It does not check users; the web app calls it after its own access checks, and it listens on `127.0.0.1` by default.

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PARSER_DEVICE` | `cpu` | `auto`, `cuda` or `cpu` |
| `PARSER_MAX_BYTES` | `20971520` | Largest PDF accepted (20 MB, the upload limit) |
| `PARSER_HOST`, `PARSER_PORT` | `127.0.0.1`, `8091` | Listen address |

## Checks

```bash
uv run --frozen ruff check . && uv run --frozen ruff format --check .
uv run --frozen mypy
uv run --frozen pytest                        # PARSER_REAL_MODELS=1 also runs Docling on tests/fixtures/table.pdf
```
