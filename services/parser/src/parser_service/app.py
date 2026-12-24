"""HTTP API: POST /parse (body: the PDF bytes) and GET /health.

The service keeps nothing: each PDF is parsed in a temporary directory that is
removed when the request ends. It never sees user identities; the web app
calls it after its own access checks.
"""

from __future__ import annotations

import threading
import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from parser_service.converter import Converter, load_converter
from parser_service.settings import Settings

PDF_MAGIC = b"%PDF-"


class ParseResponse(BaseModel):
    """Markdown of the document."""

    markdown: str
    pages: int
    elapsed_ms: float


class Health(BaseModel):
    """Service state."""

    status: str
    device: str


def create_app(settings: Settings | None = None, loader: Callable[[Settings], Converter] = load_converter) -> FastAPI:
    """Build the app; `loader` is injectable so tests run without Docling's models."""
    config = settings or Settings()
    state: dict[str, Converter] = {}
    # One conversion at a time: Docling's converter is not documented as
    # thread-safe, and parallel conversions would only compete for the CPU.
    convert_lock = threading.Lock()

    def convert(pdf: bytes) -> tuple[str, int]:
        with convert_lock:
            return loaded().convert(pdf)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        state["converter"] = loader(config)
        yield
        state.clear()

    app = FastAPI(title="QualityPilot parser", version="0.1.0", lifespan=lifespan)

    def loaded() -> Converter:
        converter = state.get("converter")
        if converter is None:
            raise HTTPException(status_code=503, detail="The models are not loaded yet.")
        return converter

    @app.get("/health")
    def health() -> Health:
        loaded()
        return Health(status="ok", device=config.device)

    @app.post("/parse")
    async def parse(request: Request) -> ParseResponse:
        loaded()
        too_large = HTTPException(status_code=413, detail=f"PDFs are limited to {config.max_bytes} bytes.")
        declared = request.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > config.max_bytes:
            raise too_large
        body = bytearray()
        async for part in request.stream():
            body.extend(part)
            if len(body) > config.max_bytes:
                raise too_large
        if not body.startswith(PDF_MAGIC):
            raise HTTPException(status_code=415, detail="The body is not a PDF.")
        start = time.perf_counter()
        try:
            # The conversion is CPU-bound and takes seconds: off the event loop,
            # so /health and new requests are answered meanwhile.
            markdown, pages = await run_in_threadpool(convert, bytes(body))
        except Exception as error:  # Docling raises many types for damaged files; the client falls back.
            raise HTTPException(status_code=422, detail="The PDF could not be parsed.") from error
        return ParseResponse(markdown=markdown, pages=pages, elapsed_ms=round((time.perf_counter() - start) * 1000, 2))

    return app
