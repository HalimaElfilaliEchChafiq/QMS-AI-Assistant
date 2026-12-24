"""PaddleOCR-VL in one process: load the pipeline once, then time each PDF (parser bake-off helper).

    python paddleocr_vl_warm.py <out_dir> <pdf> [<pdf> ...]

Writes the Markdown of every page under <out_dir>/<stem>/ and prints one JSON
object: seconds per PDF. The first PDF is parsed once untimed, so model
loading is not measured.
"""

import json
import sys
import time
from pathlib import Path

from paddleocr import PaddleOCRVL

out_dir = Path(sys.argv[1])
pdfs = [Path(p) for p in sys.argv[2:]]
pipeline = PaddleOCRVL(device="cpu")
list(pipeline.predict(str(pdfs[0])))
seconds = {}
for pdf in pdfs:
    start = time.perf_counter()
    pages = list(pipeline.predict(str(pdf)))
    seconds[pdf.stem] = time.perf_counter() - start
    target = out_dir / pdf.stem
    target.mkdir(parents=True, exist_ok=True)
    for page in pages:
        page.save_to_markdown(save_path=str(target))
print(json.dumps(seconds))
