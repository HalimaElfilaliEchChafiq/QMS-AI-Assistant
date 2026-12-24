from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from parser_service.app import create_app
from parser_service.settings import Settings


class FakeConverter:
    """Echoes the size of the PDF, or fails on a marker."""

    def __init__(self) -> None:
        self.calls = 0

    def convert(self, pdf: bytes) -> tuple[str, int]:
        self.calls += 1
        if b"BROKEN" in pdf:
            raise ValueError("damaged xref table")
        return f"| rows | {len(pdf)} |", 2


@pytest.fixture
def converter() -> FakeConverter:
    return FakeConverter()


@pytest.fixture
def client(converter: FakeConverter) -> Iterator[TestClient]:
    with TestClient(create_app(Settings(max_bytes=2048), loader=lambda _: converter)) as test_client:
        yield test_client


def test_health(client: TestClient) -> None:
    assert client.get("/health").json() == {"status": "ok", "device": "cpu"}


def test_parse_returns_markdown_and_pages(client: TestClient) -> None:
    body = client.post("/parse", content=b"%PDF-1.7 content").json()
    assert body["markdown"] == "| rows | 16 |"
    assert body["pages"] == 2
    assert body["elapsed_ms"] >= 0


def test_rejects_non_pdf_without_parsing(client: TestClient, converter: FakeConverter) -> None:
    response = client.post("/parse", content=b"PK\x03\x04 a zip file")
    assert response.status_code == 415
    assert converter.calls == 0


def test_rejects_oversized_bodies(client: TestClient, converter: FakeConverter) -> None:
    response = client.post("/parse", content=b"%PDF-" + b"x" * 4096)
    assert response.status_code == 413
    assert converter.calls == 0


def test_rejects_a_declared_oversized_body_before_reading_it(client: TestClient, converter: FakeConverter) -> None:
    def body() -> Iterator[bytes]:
        yield b"%PDF-1.7"
        raise AssertionError("the body was read")

    response = client.post("/parse", content=body(), headers={"Content-Length": "999999"})
    assert response.status_code == 413
    assert converter.calls == 0


def test_rejects_a_streamed_body_once_it_passes_the_limit(client: TestClient, converter: FakeConverter) -> None:
    def body() -> Iterator[bytes]:
        yield b"%PDF-"
        for _ in range(10):
            yield b"x" * 1024

    response = client.post("/parse", content=body())
    assert response.status_code == 413
    assert converter.calls == 0


def test_damaged_pdf_is_a_422_not_a_crash(client: TestClient) -> None:
    response = client.post("/parse", content=b"%PDF-1.7 BROKEN")
    assert response.status_code == 422
    assert response.json() == {"detail": "The PDF could not be parsed."}


def test_service_answers_503_until_models_are_loaded() -> None:
    app = create_app(Settings(), loader=lambda _: FakeConverter())
    # Without the lifespan (no `with`), the converter is never loaded.
    response = TestClient(app).post("/parse", content=b"%PDF-1.7")
    assert response.status_code == 503
