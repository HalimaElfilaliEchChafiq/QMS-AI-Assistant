"""Docling in one process: load the models once, then time each PDF (parser bake-off helper).

    python docling_warm.py <out_dir> <pdf> [<pdf> ...]

Writes <out_dir>/<stem>.md per PDF and prints one JSON object: seconds per PDF.
The first PDF is converted once untimed, so model loading is not measured.
"""

import json
import sys
import time
from pathlib import Path

from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions
from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions
from docling.document_converter import DocumentConverter, PdfFormatOption

out_dir = Path(sys.argv[1])
pdfs = [Path(p) for p in sys.argv[2:]]
options = PdfPipelineOptions(accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU))
converter = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})
converter.convert(pdfs[0])
seconds = {}
for pdf in pdfs:
    start = time.perf_counter()
    markdown = converter.convert(pdf).document.export_to_markdown()
    seconds[pdf.stem] = time.perf_counter() - start
    (out_dir / f"{pdf.stem}.md").write_text(markdown, encoding="utf-8")
print(json.dumps(seconds))
