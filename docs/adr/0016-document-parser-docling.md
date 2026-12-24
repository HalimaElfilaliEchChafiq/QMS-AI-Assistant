# 0016. Document parser: Docling as an optional service, pdf-parse as the fallback

Date: 2026-12-24. Status: accepted.

## Context
Uploaded PDFs were extracted with pdf-parse, which returns the text stream of each page. Control plans and PFMEA worksheets are tables, and CLAUDE.md A.2b asks for the parser with the best table fidelity among Docling, MinerU 2.5 and PaddleOCR-VL. The parser bake-off (`reports/model_selection.md`, Document parser) measured the four on six pages of the demo corpus with a rule written before the run.

## Options considered
1. Keep pdf-parse: fast (0.12 s per page) and finds every clause heading, but 0 of 16 table rows intact.
2. MinerU: 16 of 16 rows, 3.0 s per page, but its basic-tier ONNX model bundle states no licence, so it fails the licence rule (CLAUDE.md B.9.2).
3. PaddleOCR-VL: 16 of 16 rows, Apache-2.0, but 277 s per page on the CPU, far over the 10 s budget.
4. Docling: 14 of 16 rows, 1.8 s per page with the models loaded once, MIT code with CDLA-Permissive-2.0 and Apache-2.0 models.

Where it runs: Docling is a Python library with PyTorch models, and the web app is Node.js. Calling a Python process per upload reloads the models each time (11 s per page in the first measurement).

## Decision
Docling, in a small FastAPI service (`services/parser`) that loads the models once and exposes `POST /parse` (PDF bytes in, Markdown out). The web app uses it when `PARSER_URL` is set; otherwise, and whenever the service fails, it extracts with pdf-parse and logs a warning, so an upload never fails because the parser is down.

The layout model revision is pinned in the service (`docling-project/docling-layout-heron` at `8f39ad3c0b4c58e9c2d2c84a38465abf757272d8`, the one measured); Docling pins TableFormer itself (`docling-project/docling-models`, tag `v2.3.0`).

## Consequences
- Tables in uploaded PDFs reach the chunker as Markdown rows, which the clause-aware chunker keeps whole.
- The service is not part of the Docker stack: its image would add about 2 GB of PyTorch for a step the demo does not need (the demo corpus is Markdown). The README documents how to start it.
- The retrieval evaluation runs on the Markdown sources, so its numbers do not depend on the parser; the parser's own numbers come from the bake-off only.
- Six pages is a small sample: the rows-intact shares move by 0.06 per row. The decision rests on the gap between pdf-parse and the layout-aware parsers, which is large, and on the licence and speed limits, not on the 0.875 figure.
