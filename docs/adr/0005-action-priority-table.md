# 0005. Action Priority table reconstructed from public sources

Date: 2026-12-21. Status: accepted.

## Context
The AIAG & VDA FMEA Handbook (2019) defines Action Priority (High, Medium, Low) as a lookup over severity, occurrence and detection bands. The handbook is copyrighted and was not available to the project. The first transcription of the table in `@kit/quality` could not be traced to a source cell by cell, and secondary sources disagree on some cells (for example severity 9-10 with occurrence 2-3). The author asked for the table to be resolved without manual checking, by majority vote over at least five independent public sources, with every disagreement recorded.

## Options considered
1. Ask the user to check every cell against a licensed handbook. Rejected by the author.
2. Use a single public transcription (for example the Relyence user guide). Less work, but a single source has no error check.
3. Majority vote over several independent sources, with the vote recorded for every contested cell, and a configuration hook for an official copy. Chosen.

## Decision
- The table lives in one data file, `packages/quality/data/ap-table.aiag-vda-2019.json`, with the source list, the per-source rows, the excluded sources with the reason, and a `cellNotes` entry for every cell where sources disagree.
- Eight sources were used (accessed 2026-12-21):
  - complete tables: the Relyence user guide and the IJSER 2021 paper (read from the raw page and PDF);
  - an uploaded copy of the handbook table (pdfcoffee), the Tacit AI article and the SMMT/VDA QMC 2018 alignment extract;
  - three pages with worked examples or a simplified summary (Quality Assist, NextFMEA, MetricMech). Sources that give only part of the table vote only on the cells they show.
- Each cell takes the majority value. A tie is resolved to the higher priority, because over-prioritising an action costs review time while under-prioritising a failure chain can let a risk through. One cell was a tie (severity 2-3, occurrence 8-10, detection 7-10 and 5-6: one Medium, one Low), and it is Medium.
- Eleven cells are not unanimous. The largest disagreement is severity 9-10, occurrence 2-3, detection 2-4: four table sources give Low, two worked-example pages and one simplified summary give High. The table follows the four table sources (Low).
- Excluded: fmearatings.com (its severity 1 rows contain Medium, which contradicts every other source and the definition of severity 1), and pages that show no table as text or could not be reached (quality-one.com, an MDPI article, IQAsystem screenshots, two hosts that did not resolve or timed out).
- The tests read the data file and check that:
  - there are at least five sources from distinct hosts, and every cell has at least two votes;
  - the published value equals the majority with the tie-break;
  - `cellNotes` lists exactly the contested cells with their exact votes;
  - the compiled table matches the file for all 1,000 S/O/D combinations;
  - AP never decreases when S, O or D increases.
- Replaceable without code changes: `AP_TABLE_PATH` points to a JSON file in the same format. `compileApTable` validates it (bands cover 1-10 exactly once, every row complete, only H/M/L) and the server fails at start-up with a clear error if it is invalid. Each PFMEA report stores the `ap_table_id` used.
- Wording, used in the UI, the README and `docs/AUDIT.md`: "Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources." The project never calls the table official or certified.

## Consequences
- AP is deterministic and its provenance is auditable cell by cell. The language model never computes AP.
- The table can still differ from the handbook where the public sources share an error. The contested cells are listed in the data file, and a company with a licensed handbook replaces the whole table by configuration.
- Adding or correcting a source is a data change plus a test run; the tests fail if the published value no longer matches the votes.
