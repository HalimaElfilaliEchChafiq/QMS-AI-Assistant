from collections.abc import Iterator, Sequence

import pytest
from fastapi.testclient import TestClient

from reranker.app import create_app
from reranker.model import LoadedModel
from reranker.settings import Settings


class KeywordScorer:
    """Deterministic fake: counts query words found in the passage."""

    def __init__(self) -> None:
        self.calls = 0

    def score(self, query: str, passages: Sequence[str]) -> list[float]:
        self.calls += 1
        words = query.lower().split()
        return [float(sum(w in p.lower() for w in words)) for p in passages]

    def peak_memory_mb(self) -> float | None:
        return None


@pytest.fixture
def scorer() -> KeywordScorer:
    return KeywordScorer()


@pytest.fixture
def client(scorer: KeywordScorer) -> Iterator[TestClient]:
    settings = Settings(max_documents=5, max_chars=200)
    loaded = LoadedModel(scorer=scorer, name="fake/model", revision="abc", device="cpu", dtype="float32")
    with TestClient(create_app(settings, loader=lambda _: loaded)) as test_client:
        yield test_client


def test_health_reports_the_loaded_model(client: TestClient) -> None:
    assert client.get("/health").json() == {
        "status": "ok",
        "model": "fake/model",
        "revision": "abc",
        "device": "cpu",
        "dtype": "float32",
        "peak_gpu_memory_mb": None,
    }


def test_results_are_sorted_by_score_and_keep_input_indexes(client: TestClient) -> None:
    body = client.post("/rerank", json={"query": "gauge study", "documents": ["torque", "gauge study", "gauge"]}).json()
    assert [r["index"] for r in body["results"]] == [1, 2, 0]
    assert [r["score"] for r in body["results"]] == [2.0, 1.0, 0.0]
    assert body["model"] == "fake/model"
    assert body["elapsed_ms"] >= 0


def test_ties_keep_the_input_order(client: TestClient) -> None:
    body = client.post("/rerank", json={"query": "x", "documents": ["a", "b", "c"]}).json()
    assert [r["index"] for r in body["results"]] == [0, 1, 2]


def test_top_n_truncates(client: TestClient) -> None:
    body = client.post(
        "/rerank", json={"query": "gauge", "documents": ["gauge", "a", "gauge gauge"], "top_n": 2}
    ).json()
    assert len(body["results"]) == 2


@pytest.mark.parametrize(
    "payload",
    [
        {"query": "", "documents": ["a"]},
        {"query": "q", "documents": []},
        {"query": "q", "documents": ["a"], "top_n": 0},
        {"query": "q", "documents": ["a"] * 6},
        {"query": "q", "documents": ["a" * 201]},
    ],
)
def test_invalid_requests_are_rejected_before_scoring(
    client: TestClient, scorer: KeywordScorer, payload: dict[str, object]
) -> None:
    assert client.post("/rerank", json=payload).status_code == 422
    assert scorer.calls == 0


def test_settings_reject_out_of_range_values() -> None:
    with pytest.raises(ValueError, match="batch_size"):
        Settings(batch_size=0)
