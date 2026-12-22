"""Typed configuration, read from RERANK_* environment variables."""

from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

#: Default model: chosen by the bake-off in reports/model_selection.md.
DEFAULT_MODEL = "BAAI/bge-reranker-v2-m3"
#: Pinned revision of the default model (Hugging Face commit, checked 2026-12-21).
DEFAULT_REVISION = "953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e"


class Settings(BaseSettings):
    """Service settings."""

    model_config = SettingsConfigDict(env_prefix="RERANK_")

    model: str = DEFAULT_MODEL
    revision: str = DEFAULT_REVISION
    device: Literal["auto", "cuda", "cpu"] = "auto"
    #: Pairs scored per forward pass; small batches of length-sorted pairs pad least
    #: (8 was fastest for 30-50 clause chunks on the RTX 5060 laptop GPU).
    batch_size: int = Field(default=8, ge=1, le=256)
    #: Tokens per (query, passage) pair; longer pairs are truncated.
    max_length: int = Field(default=512, ge=64, le=8192)
    #: Upper bound on passages per request, to bound latency and memory.
    max_documents: int = Field(default=100, ge=1, le=1000)
    #: Upper bound on characters per passage or query.
    max_chars: int = Field(default=8000, ge=100, le=100_000)
