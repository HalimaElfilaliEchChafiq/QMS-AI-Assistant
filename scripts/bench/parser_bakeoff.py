# /// script
# requires-python = ">=3.12"
# dependencies = ["markdown==3.10"]
# ///
"""Document-parser bake-off (CLAUDE.md A.2b, B.9).

Renders four documents of the demo corpus style to PDF with headless
Chromium (two with tables: the control plan and a PFMEA worksheet; two with
clause headings), parses each PDF with every candidate, and scores what a
quality document needs to survive parsing:

- table rows intact: every cell of a gold row found, in order, on one line;
- table cells: share of gold cells on the line of their row;
- clause headings: share of numbered headings found at the start of a line;
- word recall: share of the source's distinct words (4+ letters) in the output;
- seconds per page on the CPU, parsing only: models are loaded before the
  clock starts (Docling and PaddleOCR-VL parse every PDF in one process,
  MinerU through its running local server).

Candidates: pdf-parse 1.1.4 (the application's current extractor, Node),
Docling, MinerU 4 (local "basic" tier, ONNX models) and PaddleOCR-VL (through
PaddleOCR's doc_parser), each in its own uv environment, all on the CPU.
MinerU 4 parses through a local server: run `mineru-kit models download --tier
basic`, `mineru config set parse_server.local.mode managed`, `mineru config set
parse_server.local.managed_tier basic`, `mineru telemetry disable` and
`mineru server start` first (each through `uv run --with mineru[core]==4.4.6`).

Selection rule, written before the run: the highest share of table rows
intact; shares are compared rounded to the nearest 0.05 (a tie), broken by clause headings, then by
seconds per page. A candidate must run on the CPU at 10 s per page or less and
have permissive licences for its code and every weight it downloads.

    uv run scripts/bench/parser_bakeoff.py --chrome <chrome.exe> --out reports/parser/bakeoff.json
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import markdown

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from provenance import provenance

REPO = Path(__file__).resolve().parents[2]
CORPUS = REPO / "packages" / "eval" / "corpus"
WORK = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "qualitypilot" / "parser"
SOURCES = ["CP-HSG-100-control-plan.md", "QM-001-quality-manual.md", "PR-QA-15-internal-audit.md"]
MAX_SECONDS_PER_PAGE = 10.0
TIE = 0.05
# A document of at most two pages that takes longer is far beyond the 10 s per page limit.
PAGE_TIMEOUT_S = 600
# The warm-up downloads the models, which can take long on a slow connection; it is not timed.
WARMUP_TIMEOUT_S = 3600

# A synthetic PFMEA worksheet in the corpus style: the second table-heavy document.
PFMEA_WORKSHEET = Path(__file__).with_name("fixtures") / "PF-HSG-100-pfmea-worksheet.md"

# Run in one process with the models loaded once (helpers in parsers/); MinerU keeps its own server warm.
WARM = {"docling", "paddleocr-vl"}

CANDIDATES = {
    "pdf-parse": {"licence": "MIT (pdf-parse 1.1.4; pdf.js Apache-2.0)", "weights": "none"},
    "docling": {
        "package": "docling==2.159.2",
        "licence": "MIT (code); docling-models CDLA-Permissive-2.0 and Apache-2.0, docling-layout-heron Apache-2.0",
        "weights": "permissive",
    },
    "mineru": {
        "package": "mineru[core]==4.4.6",
        "licence": (
            "Apache-2.0 with additional terms (MinerU Open Source License); "
            "the basic-tier ONNX bundle states no licence of its own"
        ),
        "weights": "check",
    },
    "paddleocr-vl": {
        "package": "paddleocr[doc-parser]==3.8.0",
        "extra": ["paddlepaddle==3.3.1"],
        "licence": "Apache-2.0 (code, PaddleOCR-VL-1.8 and PP-DocLayoutV4 weights)",
        "weights": "permissive",
    },
}


def norm(text: str) -> str:
    text = html.unescape(text).lower()
    text = re.sub(r"[|*_`#]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def flatten_html_tables(text: str) -> str:
    """MinerU and PaddleOCR write tables as HTML: one line per row, cells separated."""
    text = re.sub(r"</t[dh]\s*>", " | ", text, flags=re.IGNORECASE)
    text = re.sub(r"</tr\s*>", "\n", text, flags=re.IGNORECASE)
    return re.sub(r"<[^>]+>", " ", text)


def strip_front_matter(src: str) -> str:
    return re.sub(r"\A---\n.*?\n---\n", "", src, flags=re.DOTALL)


def gold_for(md: str) -> dict:
    rows = []
    for line in md.splitlines():
        if line.startswith("|") and not re.match(r"^\|[\s|:-]+\|$", line):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if cells and cells[0].lower() != "step":
                rows.append(cells)
    headings = [
        re.sub(r"^#+\s*", "", line).strip() for line in md.splitlines() if re.match(r"^#{2,4}\s+\d+(\.\d+)*\s", line)
    ]
    words = sorted({w for w in re.findall(r"[a-z]{4,}", md.lower())})
    return {"rows": rows, "headings": headings, "words": words}


def make_inputs(chrome: str) -> list[dict]:
    pdf_dir = WORK / "pdf"
    pdf_dir.mkdir(parents=True, exist_ok=True)
    docs = [(name.removesuffix(".md"), strip_front_matter((CORPUS / name).read_text("utf8"))) for name in SOURCES]
    docs.append((PFMEA_WORKSHEET.stem, PFMEA_WORKSHEET.read_text("utf8")))
    out = []
    style = (
        "body{font-family:Arial,sans-serif;font-size:10.5pt;margin:18mm}"
        "table{border-collapse:collapse;font-size:8.5pt}td,th{border:1px solid #444;padding:3px;vertical-align:top}"
    )
    for stem, md in docs:
        body = markdown.markdown(md, extensions=["tables"])
        page = pdf_dir / f"{stem}.html"
        page.write_text(
            f"<!DOCTYPE html><html><head><meta charset='utf-8'><style>{style}</style></head><body>{body}</body></html>",
            "utf8",
        )
        pdf = pdf_dir / f"{stem}.pdf"
        # Argument list without a shell; the Chrome path is the operator's own setting.
        subprocess.run(
            [  # nosemgrep
                chrome,
                "--headless=new",
                "--disable-gpu",
                "--no-pdf-header-footer",
                f"--print-to-pdf={pdf}",
                page.as_uri(),
            ],
            check=True,
            capture_output=True,
            timeout=120,
        )
        pages = len(re.findall(rb"/Type\s*/Page[^s]", pdf.read_bytes()))
        out.append({"stem": stem, "pdf": str(pdf), "pages": pages, "gold": gold_for(md)})
    return out


def run_candidate(name: str, pdf: Path, out_dir: Path, timeout: int = PAGE_TIMEOUT_S) -> str:
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    spec = CANDIDATES[name]
    if name == "pdf-parse":
        helper = REPO / "scripts" / "bench" / "pdf_parse_extract.mjs"
        res = subprocess.run(
            ["node", str(helper), str(pdf)],
            cwd=REPO / "packages" / "ingestion",
            check=True,
            capture_output=True,
            text=True,
            encoding="utf8",
            timeout=PAGE_TIMEOUT_S,
        )
        return res.stdout
    with_args = ["--with", spec["package"], *[a for x in spec.get("extra", []) for a in ("--with", x)]]
    base = ["uv", "run", "--no-project", "--python", "3.12", *with_args]
    # MinerU 4 CLI: local parse at the CPU tier, every page; telemetry is disabled beforehand.
    out_md = out_dir / f"{pdf.stem}.md"
    cmd = [*base, "mineru", "parse", str(pdf), "--tier", "basic", "--pages", "all", "--force"]
    cmd += ["--no-marker", "--wait", str(PAGE_TIMEOUT_S), "-o", str(out_md)]
    log = out_dir.parent / f"{out_dir.name}.log"
    with log.open("w", encoding="utf8") as fh:
        subprocess.run(cmd, check=True, stdout=fh, stderr=subprocess.STDOUT, timeout=timeout)
    parts = sorted(out_dir.rglob("*.md"))
    if not parts:
        raise RuntimeError(f"{name} wrote no markdown for {pdf.name}; see {log}")
    return "\n".join(p.read_text("utf8", errors="replace") for p in parts)


def run_warm(name: str, docs: list[dict]) -> tuple[dict[str, str], float]:
    """Docling and PaddleOCR-VL in one process (models loaded once, untimed): texts and parse seconds."""
    spec = CANDIDATES[name]
    out_dir = WORK / "out" / name
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    with_args = ["--with", spec["package"], *[a for x in spec.get("extra", []) for a in ("--with", x)]]
    helper = Path(__file__).with_name("parsers") / f"{name.replace('-', '_')}_warm.py"
    cmd = ["uv", "run", "--no-project", "--python", "3.12", *with_args, "python", "-I", str(helper), str(out_dir)]
    cmd += [d["pdf"] for d in docs]
    log = WORK / "out" / f"{name}.log"
    # Argument list without a shell, built from constants and the operator's files.
    res = subprocess.run(
        cmd,  # nosemgrep
        check=False,
        capture_output=True,
        text=True,
        encoding="utf8",
        errors="replace",
        timeout=WARMUP_TIMEOUT_S + PAGE_TIMEOUT_S * len(docs),
    )
    log.write_text(res.stderr, encoding="utf8")
    if res.returncode != 0:
        raise RuntimeError(f"{name} failed (exit {res.returncode}); see {log}")
    seconds = json.loads(res.stdout.strip().splitlines()[-1])
    texts = {}
    for d in docs:
        parts = sorted((out_dir / d["stem"]).rglob("*.md")) or [out_dir / f"{d['stem']}.md"]
        texts[d["stem"]] = "\n".join(p.read_text("utf8", errors="replace") for p in parts if p.exists())
    return texts, sum(seconds.values())


def in_order(line: str, cells: list[str]) -> bool:
    pos = 0
    for c in cells:
        i = line.find(c, pos)
        if i < 0:
            return False
        pos = i + len(c)
    return True


def score(text: str, gold: dict) -> dict:
    lines = [norm(x) for x in flatten_html_tables(text).splitlines()]
    lines = [x for x in lines if x]
    rows_intact = 0
    cells_found = 0
    cells_total = 0
    for row in gold["rows"]:
        cells = [norm(c) for c in row]
        cells_total += len(cells)
        if any(in_order(line, cells) for line in lines):
            rows_intact += 1
        key = cells[1]
        line = next((x for x in lines if key in x), "")
        cells_found += sum(1 for c in cells if c in line)
    heads = [norm(h) for h in gold["headings"]]
    heads_found = sum(1 for h in heads if any(x.startswith(h) for x in lines))
    out_words = set(re.findall(r"[a-z]{4,}", html.unescape(text).lower()))
    words_found = sum(1 for w in gold["words"] if w in out_words)
    return {
        "rows": len(gold["rows"]),
        "rowsIntact": rows_intact,
        "cells": cells_total,
        "cellsFound": cells_found,
        "headings": len(heads),
        "headingsFound": heads_found,
        "words": len(gold["words"]),
        "wordsFound": words_found,
    }


def summarise(per_doc: list[dict], pages: int, seconds: float) -> dict:
    tot = {k: sum(d[k] for d in per_doc) for k in per_doc[0] if isinstance(per_doc[0][k], int)}
    return {
        "tableRowsIntact": tot["rowsIntact"] / tot["rows"],
        "tableCells": tot["cellsFound"] / tot["cells"],
        "clauseHeadings": tot["headingsFound"] / tot["headings"],
        "wordRecall": tot["wordsFound"] / tot["words"],
        "secondsPerPage": seconds / pages,
        "counts": tot,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--chrome", required=True, help="Path to a Chromium or Edge executable")
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--only", nargs="*", default=list(CANDIDATES), choices=list(CANDIDATES))
    args = ap.parse_args()

    docs = make_inputs(args.chrome)
    pages = sum(d["pages"] for d in docs)
    results: dict[str, dict] = {}
    for name in args.only:
        print(f"{name}: parsing {len(docs)} PDFs ({pages} pages)", flush=True)
        per_doc = []
        seconds = 0.0
        try:
            if name in WARM:
                texts, seconds = run_warm(name, docs)
                per_doc = [{"doc": d["stem"], **score(texts[d["stem"]], d["gold"])} for d in docs]
            for d in docs if name not in WARM else []:
                # A warm-up parse loads the models so the timing measures parsing, not downloads.
                if not per_doc and name != "pdf-parse":
                    run_candidate(name, Path(d["pdf"]), WORK / "out" / name / "warmup", WARMUP_TIMEOUT_S)
                start = time.perf_counter()
                text = run_candidate(name, Path(d["pdf"]), WORK / "out" / name / d["stem"])
                seconds += time.perf_counter() - start
                per_doc.append({"doc": d["stem"], **score(text, d["gold"])})
            results[name] = {
                **CANDIDATES[name],
                "summary": summarise(per_doc, pages, seconds),
                "documents": per_doc,
            }
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, RuntimeError, OSError) as err:
            results[name] = {**CANDIDATES[name], "error": str(err)[:500]}
        print(f"{name}: {json.dumps(results[name].get('summary', results[name].get('error')))}", flush=True)

    eligible = {
        n: r
        for n, r in results.items()
        if "summary" in r and r["summary"]["secondsPerPage"] <= MAX_SECONDS_PER_PAGE and r["weights"] != "check"
    }
    ranked = sorted(
        eligible,
        key=lambda n: (
            -round(eligible[n]["summary"]["tableRowsIntact"] / TIE),
            -eligible[n]["summary"]["clauseHeadings"],
            eligible[n]["summary"]["secondsPerPage"],
        ),
    )
    report = {
        "context": provenance(),
        "rule": (
            "Highest share of table rows intact; shares rounded to the nearest 0.05 tie, broken by clause headings, "
            f"then seconds per page. CPU only, at most {MAX_SECONDS_PER_PAGE} s per page, permissive licences."
        ),
        "documents": [{"stem": d["stem"], "pages": d["pages"], "rows": len(d["gold"]["rows"])} for d in docs],
        "pages": pages,
        "results": results,
        "winner": ranked[0] if ranked else None,
        "python": sys.version.split()[0],
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", "utf8")
    print(f"winner: {report['winner']}")


if __name__ == "__main__":
    main()
