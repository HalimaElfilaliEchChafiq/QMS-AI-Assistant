"""CPU against GPU for the two local model workloads (CLAUDE.md A.1d and B.6).

1. Embedding throughput: the demo corpus split into paragraph chunks, embedded
   with bge-m3 in batches, as ingestion does. Reported in chunks per second.
2. Answer latency: a fixed set of short grounded prompts answered by the
   application's chat model, streamed. Reported as time to first token and
   full answer time (p50 and p95), and generated tokens per second.

The CPU runs pass `num_gpu: 0` to Ollama, which keeps every layer on the CPU;
the GPU runs send no option and let Ollama offload every layer that fits. Each
mode is warmed up first, so model loading is not measured.

    python scripts/bench/ollama_cpu_gpu.py --out reports/perf/cpu-gpu.json

Standard library only; needs Ollama with bge-m3 and the chat model pulled.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from provenance import provenance

OLLAMA = "http://127.0.0.1:11434"
ROOT = Path(__file__).resolve().parents[2]
CORPUS = ROOT / "packages" / "eval" / "corpus"
EMBED_MODEL = "bge-m3"
CHAT_MODEL = "qualitypilot/gemma4-e4b-text"
EMBED_BATCH = 16
#: Paragraphs shorter than this are joined to the next one, like the chunker's minimum.
MIN_CHUNK_CHARS = 200
ANSWER_TOKENS = 160
REQUEST_TIMEOUT_S = 900
CONTEXT = (
    "Passage S1 (PR-QA-08, clause 4.2): Torque wrenches are calibrated every six months "
    "against the reference transducer; a wrench outside 3 percent of nominal is removed "
    "from use and the parts checked since its last calibration are assessed.\n"
    "Passage S2 (PR-QA-07, clause 5.1): A gauge R&R study is required for every new "
    "measurement system listed in a control plan; results under 10 percent are accepted."
)
QUESTIONS = [
    "How often are torque wrenches calibrated, and what happens when one is out of tolerance?",
    "When is a gauge R&R study required, and what result is accepted?",
    "What is done with parts checked by a wrench found out of tolerance?",
    "Which document sets the calibration interval for torque wrenches?",
    "What acceptance limit applies to a gauge R&R result?",
]


def post(path: str, body: dict) -> urllib.request.addinfourl:
    """POST JSON to Ollama and return the open response."""
    request = urllib.request.Request(  # noqa: S310 - fixed local or pinned release URL
        OLLAMA + path,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    return urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S)  # noqa: S310 - fixed local or pinned release URL


def options(mode: str) -> dict:
    """Ollama options for a mode: all layers on the CPU, or Ollama's default offload."""
    return {"options": {"num_gpu": 0}} if mode == "cpu" else {}


def placement(model: str, mode: str) -> int:
    """Bytes of the loaded model in VRAM (Ollama /api/ps); fails if the mode is not where it should be."""
    with urllib.request.urlopen(OLLAMA + "/api/ps", timeout=REQUEST_TIMEOUT_S) as response:  # noqa: S310 - fixed local URL
        loaded = json.load(response).get("models", [])
    match = next(
        (m for m in loaded if m.get("name", "").startswith(model) or m.get("model", "").startswith(model)), None
    )
    if match is None:
        raise RuntimeError(f"{model} is not loaded after the warm-up")
    vram = int(match.get("size_vram", 0))
    if mode == "gpu" and vram == 0:
        raise RuntimeError(f"{model} runs on the CPU in the GPU mode: no usable GPU, so the comparison is void")
    if mode == "cpu" and vram > 0:
        raise RuntimeError(f"{model} holds {vram} bytes of VRAM in the CPU mode")
    return vram


def unload(model: str) -> None:
    """Unload a model so the next mode loads it with its own placement."""
    post("/api/generate", {"model": model, "keep_alive": 0}).read()


def corpus_chunks() -> list[str]:
    """Paragraph chunks of the demo corpus, short paragraphs joined."""
    chunks: list[str] = []
    for file in sorted(CORPUS.glob("*.md")):
        buffer = ""
        for paragraph in file.read_text(encoding="utf-8").split("\n\n"):
            buffer = f"{buffer}\n\n{paragraph}".strip()
            if len(buffer) >= MIN_CHUNK_CHARS:
                chunks.append(buffer)
                buffer = ""
        if buffer:
            chunks.append(buffer)
    return chunks


def embed_throughput(mode: str, chunks: list[str]) -> dict:
    """Chunks per second for bge-m3 in one mode, after a warm-up batch."""
    unload(EMBED_MODEL)
    post(
        "/api/embed",
        {"model": EMBED_MODEL, "input": chunks[:EMBED_BATCH], **options(mode)},
    ).read()
    vram = placement(EMBED_MODEL, mode)
    start = time.perf_counter()
    for i in range(0, len(chunks), EMBED_BATCH):
        post(
            "/api/embed",
            {
                "model": EMBED_MODEL,
                "input": chunks[i : i + EMBED_BATCH],
                **options(mode),
            },
        ).read()
    seconds = time.perf_counter() - start
    unload(EMBED_MODEL)
    return {
        "chunks": len(chunks),
        "vramBytes": vram,
        "seconds": round(seconds, 2),
        "chunks_per_s": round(len(chunks) / seconds, 1),
    }


def answer(mode: str, question: str) -> dict:
    """One streamed answer: time to first token, total time, tokens per second."""
    body = {
        "model": CHAT_MODEL,
        "stream": True,
        "think": False,
        "messages": [
            {
                "role": "system",
                "content": "Answer only from the passages and cite them as [S1] or [S2].\n" + CONTEXT,
            },
            {"role": "user", "content": question},
        ],
        "options": {
            **options(mode).get("options", {}),
            "num_predict": ANSWER_TOKENS,
            "temperature": 0,
        },
    }
    start = time.perf_counter()
    first = None
    final: dict = {}
    with post("/api/chat", body) as response:
        for line in response:
            event = json.loads(line)
            if first is None and event.get("message", {}).get("content"):
                first = time.perf_counter() - start
            if event.get("done"):
                final = event
    total = time.perf_counter() - start
    tokens = final.get("eval_count", 0)
    eval_s = final.get("eval_duration", 0) / 1e9
    return {
        "ttft_ms": round((first or total) * 1000),
        "total_ms": round(total * 1000),
        "tokens": tokens,
        "tokens_per_s": round(tokens / eval_s, 1) if eval_s else None,
    }


def percentile(values: list[float], q: float) -> float:
    """Nearest-rank percentile."""
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, round(q * len(ordered)) - 1))]


def answer_latency(mode: str, rounds: int) -> dict:
    """Latency over rounds x questions answers in one mode, after one warm-up answer."""
    unload(CHAT_MODEL)
    answer(mode, QUESTIONS[0])
    vram = placement(CHAT_MODEL, mode)
    runs = [answer(mode, q) for _ in range(rounds) for q in QUESTIONS]
    unload(CHAT_MODEL)
    ttft = [r["ttft_ms"] for r in runs]
    total = [r["total_ms"] for r in runs]
    tps = [r["tokens_per_s"] for r in runs if r["tokens_per_s"]]
    return {
        "answers": len(runs),
        "vramBytes": vram,
        "ttft_ms": {"p50": percentile(ttft, 0.5), "p95": percentile(ttft, 0.95)},
        "total_ms": {"p50": percentile(total, 0.5), "p95": percentile(total, 0.95)},
        "tokens_per_s_median": statistics.median(tps) if tps else None,
    }


def main() -> int:
    """Run both workloads in both modes and write the report."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--rounds", type=int, default=2, help="passes over the question set per mode")
    args = parser.parse_args()
    chunks = corpus_chunks()
    report: dict = {
        "context": provenance(),
        "embed_model": EMBED_MODEL,
        "chat_model": CHAT_MODEL,
        "embedding": {},
        "answers": {},
    }
    for mode in ("cpu", "gpu"):
        sys.stdout.write(f"Embedding on the {mode.upper()}...\n")
        report["embedding"][mode] = embed_throughput(mode, chunks)
        sys.stdout.write(f"Answering on the {mode.upper()}...\n")
        report["answers"][mode] = answer_latency(mode, args.rounds)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    sys.stdout.write(json.dumps({k: report[k] for k in ("embedding", "answers")}, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
