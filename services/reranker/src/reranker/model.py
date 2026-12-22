"""Model loading and scoring, separate from HTTP so it can be tested with a fake."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

from reranker.settings import Settings

logger = logging.getLogger(__name__)

#: Passages scored once at start-up to warm the device.
WARMUP_PASSAGES = 8


class Scorer(Protocol):
    """Scores (query, passage) pairs; higher means more relevant."""

    def score(self, query: str, passages: Sequence[str]) -> list[float]:
        """Return one relevance score per passage, in input order."""
        ...

    def peak_memory_mb(self) -> float | None:
        """Peak GPU memory allocated by the model since start, or None on CPU."""
        ...


@dataclass(frozen=True)
class LoadedModel:
    """A scorer plus what was actually loaded, for the health endpoint."""

    scorer: Scorer
    name: str
    revision: str
    device: str
    dtype: str


class CrossEncoderScorer:
    """sentence-transformers CrossEncoder wrapper (fp16 on CUDA, fp32 on CPU)."""

    def __init__(self, settings: Settings) -> None:
        """Load the model; downloads go to HF_HOME, pinned to the configured revision."""
        import torch  # noqa: PLC0415 - heavy import kept out of module import time
        from sentence_transformers import CrossEncoder  # noqa: PLC0415

        cuda = torch.cuda.is_available()
        if settings.device == "cuda" and not cuda:
            msg = "RERANK_DEVICE=cuda but no CUDA device is available"
            raise RuntimeError(msg)
        self.device = "cuda" if settings.device != "cpu" and cuda else "cpu"
        dtype = torch.float16 if self.device == "cuda" else torch.float32
        self.dtype = str(dtype).removeprefix("torch.")
        self._batch_size = settings.batch_size
        self._model = CrossEncoder(
            settings.model,
            revision=settings.revision,
            device=self.device,
            max_length=settings.max_length,
            model_kwargs={"torch_dtype": dtype},
        )
        # Some decoder-based rerankers (Qwen3) ship without a padding token.
        tokenizer = self._model.tokenizer
        if tokenizer.pad_token is None:
            tokenizer.pad_token = tokenizer.eos_token
        # One batch before serving: CUDA initialisation and kernel selection
        # happen here, not in the first user request.
        self.score("warm-up query", ["warm-up passage"] * min(settings.batch_size, WARMUP_PASSAGES))
        logger.info("loaded %s@%s on %s (%s)", settings.model, settings.revision[:12], self.device, self.dtype)

    def score(self, query: str, passages: Sequence[str]) -> list[float]:
        """Score every passage against the query in batches."""
        if not passages:
            return []
        # Every pair in a batch is padded to the longest one: sorting by length
        # keeps long clauses together instead of inflating every batch
        # (measured: 30 real-length chunks 328 ms -> 215 ms, docs/PERFORMANCE.md).
        order = sorted(range(len(passages)), key=lambda i: len(passages[i]))
        sorted_scores = self._model.predict(
            [(query, passages[i]) for i in order],
            batch_size=self._batch_size,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        scores = [0.0] * len(passages)
        for position, i in enumerate(order):
            scores[i] = float(sorted_scores[position])
        return scores

    def peak_memory_mb(self) -> float | None:
        """Peak memory allocated by PyTorch on the GPU (weights plus activations)."""
        if self.device != "cuda":
            return None
        import torch  # noqa: PLC0415

        return round(torch.cuda.max_memory_allocated() / 2**20, 1)


def load_model(settings: Settings) -> LoadedModel:
    """Load the configured cross-encoder."""
    scorer = CrossEncoderScorer(settings)
    return LoadedModel(
        scorer=scorer, name=settings.model, revision=settings.revision, device=scorer.device, dtype=scorer.dtype
    )
