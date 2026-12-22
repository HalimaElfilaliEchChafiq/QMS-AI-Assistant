from collections.abc import Sequence

from reranker.model import CrossEncoderScorer


class StubCrossEncoder:
    """Scores a pair by its passage length and records the order it was given."""

    def __init__(self) -> None:
        self.seen: list[str] = []
        self.batch_sizes: list[int] = []

    def predict(self, pairs: Sequence[tuple[str, str]], batch_size: int, **_: object) -> list[float]:
        self.seen = [p for _, p in pairs]
        self.batch_sizes.append(batch_size)
        return [float(len(p)) for _, p in pairs]


def make_scorer() -> tuple[CrossEncoderScorer, StubCrossEncoder]:
    scorer = object.__new__(CrossEncoderScorer)  # skip model loading
    stub = StubCrossEncoder()
    scorer._model = stub
    scorer._batch_size = 8
    scorer.device = "cpu"
    return scorer, stub


def test_pairs_are_sent_shortest_first_and_scores_return_in_input_order() -> None:
    scorer, stub = make_scorer()
    passages = ["ccc", "a", "bbbbb", "dd"]
    assert scorer.score("q", passages) == [3.0, 1.0, 5.0, 2.0]
    assert stub.seen == ["a", "dd", "ccc", "bbbbb"]
    assert stub.batch_sizes == [8]


def test_empty_input_skips_the_model() -> None:
    scorer, stub = make_scorer()
    assert scorer.score("q", []) == []
    assert stub.batch_sizes == []


def test_peak_memory_is_none_on_cpu() -> None:
    scorer, _ = make_scorer()
    assert scorer.peak_memory_mb() is None
