"""Run with `uv run python -m parser_service` (port from PARSER_PORT, default 8091)."""

import logging
import os

import uvicorn

from parser_service.app import create_app

DEFAULT_PORT = 8091

if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO, format='{"level":"%(levelname)s","logger":"%(name)s","message":"%(message)s"}'
    )
    uvicorn.run(
        create_app(),
        host=os.environ.get("PARSER_HOST", "127.0.0.1"),
        port=int(os.environ.get("PARSER_PORT", DEFAULT_PORT)),
    )
