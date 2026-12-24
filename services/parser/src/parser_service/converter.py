"""Docling conversion, loaded once per process (the bake-off winner, reports/model_selection.md)."""

from __future__ import annotations

import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from parser_service.settings import Settings

#: Layout model revision measured in the bake-off (Docling's default is the moving "main").
#: TableFormer is pinned by Docling itself to the tag v2.3.0 of docling-project/docling-models.
LAYOUT_REVISION = "8f39ad3c0b4c58e9c2d2c84a38465abf757272d8"


class Converter(Protocol):
    """Turns PDF bytes into Markdown and a page count."""

    def convert(self, pdf: bytes) -> tuple[str, int]:
        """Return the Markdown of the document and its number of pages."""
        ...


@dataclass
class DoclingConverter:
    """Docling's PDF pipeline with its layout and table-structure models."""

    device: str

    def __post_init__(self) -> None:
        """Load the models now, so the first request is not slow."""
        from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions  # noqa: PLC0415
        from docling.datamodel.base_models import InputFormat  # noqa: PLC0415
        from docling.datamodel.layout_model_specs import DOCLING_LAYOUT_HERON  # noqa: PLC0415
        from docling.datamodel.pipeline_options import LayoutOptions, PdfPipelineOptions  # noqa: PLC0415
        from docling.document_converter import DocumentConverter, PdfFormatOption  # noqa: PLC0415

        layout = LayoutOptions(model_spec=DOCLING_LAYOUT_HERON.model_copy(update={"revision": LAYOUT_REVISION}))
        options = PdfPipelineOptions(
            accelerator_options=AcceleratorOptions(device=AcceleratorDevice(self.device)), layout_options=layout
        )
        self._converter = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})

    def convert(self, pdf: bytes) -> tuple[str, int]:
        """Docling reads from a path, so the bytes go through a temporary file."""
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "upload.pdf"
            path.write_bytes(pdf)
            document = self._converter.convert(path).document
            markdown: str = document.export_to_markdown()
            pages: int = document.num_pages()  # type: ignore[no-untyped-call]
            return markdown, pages


def load_converter(settings: Settings) -> Converter:
    """Build the Docling converter for the configured device."""
    return DoclingConverter(device=settings.device)
