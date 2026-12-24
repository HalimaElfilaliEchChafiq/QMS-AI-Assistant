"""One real conversion with Docling's models (opt-in: they download about 0.5 GB on first use)."""

import os
from pathlib import Path

import pytest

from parser_service.converter import DoclingConverter

FIXTURE = Path(__file__).parent / "fixtures" / "table.pdf"


@pytest.mark.skipif(os.environ.get("PARSER_REAL_MODELS") != "1", reason="set PARSER_REAL_MODELS=1 to run Docling")
def test_docling_keeps_heading_and_table_rows() -> None:
    markdown, pages = DoclingConverter(device="cpu").convert(FIXTURE.read_bytes())
    assert pages == 1
    assert "8.5.1.1" in markdown
    rows = [" ".join(line.split()) for line in markdown.splitlines() if line.startswith("|")]
    assert any("| 10 | Receive housing | Bore diameter | Air gauge |" in row for row in rows)
    assert any("| 30 | Wash | Cleanliness | Gravimetric test |" in row for row in rows)
