"""Run with `uv run python -m reranker` (port from RERANK_PORT, default 8090)."""

import logging
import os

import uvicorn

from reranker.app import create_app

DEFAULT_PORT = 8090

if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO, format='{"level":"%(levelname)s","logger":"%(name)s","message":"%(message)s"}'
    )
    uvicorn.run(
        create_app(),
        host=os.environ.get("RERANK_HOST", "127.0.0.1"),
        port=int(os.environ.get("RERANK_PORT", DEFAULT_PORT)),
    )
