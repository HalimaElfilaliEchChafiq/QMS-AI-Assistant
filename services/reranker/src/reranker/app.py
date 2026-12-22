"""HTTP API: POST /rerank and GET /health.

The service never sees user identities or document access rights: it only
re-orders passages that the caller already retrieved under row-level
security.
"""

from __future__ import annotations

import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from reranker.model import LoadedModel, load_model
from reranker.settings import Settings


class RerankRequest(BaseModel):
    """A query and the passages to order."""

    query: str = Field(min_length=1)
    documents: list[str] = Field(min_length=1)
    top_n: int | None = Field(default=None, ge=1)


class RerankResult(BaseModel):
    """One passage's position in the request and its score."""

    index: int
    score: float


class RerankResponse(BaseModel):
    """Results sorted by score, highest first."""

    model: str
    results: list[RerankResult]
    elapsed_ms: float


class Health(BaseModel):
    """What is loaded and where."""

    status: str
    model: str
    revision: str
    device: str
    dtype: str
    peak_gpu_memory_mb: float | None


def create_app(settings: Settings | None = None, loader: Callable[[Settings], LoadedModel] = load_model) -> FastAPI:
    """Build the app; `loader` is injectable so tests run without model weights."""
    config = settings or Settings()
    state: dict[str, LoadedModel] = {}

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        state["model"] = loader(config)
        yield
        state.clear()

    app = FastAPI(title="QualityPilot reranker", version="0.1.0", lifespan=lifespan)

    def loaded() -> LoadedModel:
        model = state.get("model")
        if model is None:
            raise HTTPException(status_code=503, detail="The model is not loaded yet.")
        return model

    @app.get("/health")
    def health() -> Health:
        model = loaded()
        return Health(
            status="ok",
            model=model.name,
            revision=model.revision,
            device=model.device,
            dtype=model.dtype,
            peak_gpu_memory_mb=model.scorer.peak_memory_mb(),
        )

    @app.post("/rerank")
    def rerank(request: RerankRequest) -> RerankResponse:
        model = loaded()
        if len(request.documents) > config.max_documents:
            raise HTTPException(status_code=422, detail=f"At most {config.max_documents} documents per request.")
        if any(len(t) > config.max_chars for t in [request.query, *request.documents]):
            raise HTTPException(
                status_code=422, detail=f"Query and documents are limited to {config.max_chars} characters."
            )
        start = time.perf_counter()
        scores = model.scorer.score(request.query, request.documents)
        order = sorted(range(len(scores)), key=lambda i: (-scores[i], i))
        if request.top_n is not None:
            order = order[: request.top_n]
        elapsed = (time.perf_counter() - start) * 1000
        return RerankResponse(
            model=model.name,
            results=[RerankResult(index=i, score=scores[i]) for i in order],
            elapsed_ms=round(elapsed, 2),
        )

    return app
