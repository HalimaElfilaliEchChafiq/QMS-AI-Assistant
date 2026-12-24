# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## 2.0.0 (2026-12-24)

The rewrite of the QMS assistant into QualityPilot. Measured results for every claim below are in [docs/RESULTS.md](docs/RESULTS.md).

### Security
- A user could raise their own role and clearance by updating their account row, then read restricted documents. Role and clearance now change only through an audited admin function; column grants and a guard trigger block direct updates (pgTAP tests).
- The cloud LLM key was stored in a table every signed-in user could read. It now lives only in the server environment (`LLM_API_KEY`), and the settings table is admin-only.
- The model server address an admin can set is checked against an allow-list, which closes a server-side request forgery path.
- Adversarial leakage test: 16,061 search calls by low-clearance users, 0 restricted rows returned.
- Next.js upgraded from 15.5.9 to 15.5.31, which fixes the critical advisories a container scan (trivy) reported. The web image runs on a distroless Node base, and the Docker stack publishes its ports on 127.0.0.1 only.

### Retrieval and answers
- Embedding registry: every chunk records the model that produced it, and queries always use the index's model. Switching models re-indexes in the background.
- BM25 in SQL replaces the cover-density ranking that was described as BM25. Hybrid search fuses BM25 and dense results by reciprocal rank fusion.
- Clause-aware chunking keeps each clause with its number, title and parent path.
- BGE-M3 embeddings, a bge-reranker-v2-m3 cross-encoder, and Gemma 4 E4B as the local model, each chosen by a bake-off on the project's gold set.
- Abstention by a calibrated logistic model instead of hand-weighted thresholds.
- Citations name the document, clause and title, with a hover card showing the passage. Their numbers stay fixed while an answer streams.

### Quality deliverables
- PFMEA generation in the AIAG-VDA seven-step structure, validated with Zod, with repair of invalid rows. The editable grid shows the Action Priority in colour and exports to Excel in the standard form layout.
- Action Priority computed by a deterministic function from a replaceable data file, tested for all 1,000 severity, occurrence and detection combinations. Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.
- Audit planner with clause coverage by process, an auditor-independence check and per-clause checklists.
- Document check: a procedure against selected requirements, returning a gap list with quoted evidence.
- 8D assistant with 5-Why and Ishikawa editors.
- Quality cockpit as the home page: open actions by Action Priority, audit coverage, review due dates and recent complaints.

### Engineering
- Evaluation harness (`packages/eval`) with a gold set, a separate evaluation database, and `docs/RESULTS.md`, which flags any number whose code or data changed since it was measured.
- Playwright journeys and role-restriction scenarios. A console guard fails a test on any browser error.
- One-command Docker stack, CPU only by default, with a GPU override and a smoke test that CI runs.
- Optional layout-aware PDF parser service (Docling), chosen by a bake-off against pdf-parse, MinerU and PaddleOCR-VL; pdf-parse remains the fallback.
- Provider abstraction for Ollama, OpenAI-compatible endpoints and Anthropic, selected by configuration.
- Mutation testing (StrykerJS) of Action Priority, chunking, abstention and calibration: every file between 72.97 and 95.30 %, above the 70 % threshold ([reports/mutation/summary.md](reports/mutation/summary.md)).
- English throughout, design tokens, and guards against hard-coded colours, emoji, marketing copy and local folder paths.

### Removed
- The starter's demo dashboard, Google sign-in, unused starter components and their dependencies.

## 0.2.0 (2025-02-24)

Upstream MakerKit Next.js Supabase Lite starter, on which this project is built.

- Updated dependencies
- Updated ESLint configuration to v9
- Updated Tailwind CSS to v4
- Updated dark theme colours to a less contrasting palette
- Updated the UI components to use the new spacing system in Tailwind CSS v4
- Minor bug fixes ported from the full kit

## 0.1.0

- Initial release of the Next.js Supabase SaaS Kit Lite template
