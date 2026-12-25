# 0007. Clause-aware chunking

Date: 2026-12-21. Status: accepted.

## Context
A generic chunker packs paragraphs into fixed-size chunks (for example 1,000 characters with 12 % overlap). In QMS documents the unit of meaning is the numbered clause ("4.2 Acceptance criteria", "8.5.1.1 Control plan"): answers and citations refer to it, and a packed chunk often mixes the end of one clause with the start of another, without saying which clause either part belongs to.

## Options considered
1. Keep paragraph packing, tune size and overlap. Does not give a clause number to cite.
2. Layout-aware parsing (Docling, MinerU) for every format. Best for PDFs with complex tables, but heavy; it is part of the document-parser bake-off, not a prerequisite for clause structure.
3. Heading detection on extracted text plus section chunks with a breadcrumb. Chosen.

## Decision
`packages/ingestion/src/clause-chunking.ts`, the default chunker of `ingestDocumentText` and of the SharePoint sync:
- Headings are markdown headings or plain lines such as `7.1.5 Monitoring and measuring resources` (number, then a capitalised title, at most 100 characters, not ending like a sentence). A heading closes every open heading at the same or a deeper level, which gives each section its path.
- One chunk per clause that has its own text; a long clause is split at sentence boundaries into numbered parts; markdown tables are never split.
- Each chunk starts with a breadcrumb line (`document title > 4 Method > 4.2 Acceptance criteria`) and stores `clause`, `clauseTitle`, `path`, `part`, `parts` and `referencedClauses` (clause numbers of ISO 9001, IATF 16949, ISO 14001 or ISO 45001 cited in the text) in `metadata`, for citations.

## Consequences
- Gold set (`reports/eval.md`, run `clause-chunking` against `nomic-prefixes`): 169 chunks instead of 52, a harder retrieval problem, yet hybrid MRR@10 0.885 to 0.930, recall@1 0.783 to 0.892, recall@5 0.988 (unchanged); dense MRR@10 0.828 to 0.919. BM25 alone dropped slightly (MRR@10 0.888 to 0.882, recall@5 0.988 to 0.952), and hybrid now beats each branch on its own.
- Numbered lists in work instructions that do not end with a full stop could be taken as headings; unit tests cover the sentence rule, and the evaluation shows no passage split across chunks.
- Documents without numbered headings fall back to one preamble section split at sentence boundaries.
