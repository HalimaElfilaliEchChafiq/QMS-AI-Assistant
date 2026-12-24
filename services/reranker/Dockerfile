# syntax=docker/dockerfile:1.7
# Cross-encoder reranking service (FastAPI). The image installs the locked
# dependencies with uv (PyTorch CUDA 12.8 wheels, which also run on a CPU) and
# runs as an unprivileged user. Model weights are downloaded on first start
# into the HF_HOME volume, never into the image.

ARG PYTHON_IMAGE=python:3.12.12-slim-bookworm
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.9.18

FROM ${UV_IMAGE} AS uv

FROM ${PYTHON_IMAGE} AS build
COPY --from=uv /uv /usr/local/bin/uv
# A long HTTP timeout: the CUDA wheels are large and slow connections time out.
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_HTTP_TIMEOUT=600
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project
COPY src ./src
COPY README.md ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev

FROM ${PYTHON_IMAGE} AS runtime
RUN useradd --create-home --uid 10001 reranker \
    && mkdir -p /models && chown reranker:reranker /models
COPY --from=build --chown=reranker:reranker /app /app
ENV PATH=/app/.venv/bin:$PATH HF_HOME=/models RERANK_HOST=0.0.0.0 RERANK_PORT=8090
USER reranker
WORKDIR /app
EXPOSE 8090
HEALTHCHECK --interval=15s --timeout=5s --start-period=600s --retries=3 \
  CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8090/health', timeout=4).status == 200 else 1)"]
CMD ["python", "-m", "reranker"]
