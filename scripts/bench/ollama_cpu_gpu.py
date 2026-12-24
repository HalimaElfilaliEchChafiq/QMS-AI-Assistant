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
import shutil
import statistics
import subprocess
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
#: How long to wait for Ollama to release an unloaded model.
UNLOAD_TIMEOUT_S = 60
UNLOAD_POLL_S = 0.5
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


def is_model(entry: dict, model: str) -> bool:
    """Whether an /api/ps entry is the model, by its name or model key."""
    return any(entry.get(key, "").startswith(model) for key in ("name", "model"))


def placement(model: str, mode: str) -> int:
    """Ollama's VRAM bytes for the model (/api/ps); fails if the mode is not where it should be.

    Only the placement is trusted: Ollama 0.40.21 reports 243 MB for the chat model while
    nvidia-smi shows it adding about 3.4 GiB, so the size itself comes from gpu_used_mib().
    """
    match = next(
        (m for m in loaded_models() if is_model(m, model)),
        None,
    )
    if match is None:
        raise RuntimeError(f"{model} is not loaded after the warm-up")
    vram = int(match.get("size_vram", 0))
    if mode == "gpu" and vram == 0:
        raise RuntimeError(f"{model} runs on the CPU in the GPU mode: no usable GPU, so the comparison is void")
    if mode == "cpu" and vram > 0:
        raise RuntimeError(f"{model} holds {vram} bytes of VRAM in the CPU mode")
    return vram


def loaded_models() -> list[dict]:
    """Models Ollama holds in memory (/api/ps)."""
    with urllib.request.urlopen(OLLAMA + "/api/ps", timeout=REQUEST_TIMEOUT_S) as response:  # noqa: S310 - fixed local URL
        return json.load(response).get("models", [])


def unload(model: str) -> None:
    """Unload a model and wait until Ollama has released it, so the next mode starts clean."""
    post("/api/generate", {"model": model, "keep_alive": 0}).read()
    deadline = time.monotonic() + UNLOAD_TIMEOUT_S
    while any(is_model(m, model) for m in loaded_models()):
        if time.monotonic() > deadline:
            raise RuntimeError(f"{model} is still loaded {UNLOAD_TIMEOUT_S} s after the unload request")
        time.sleep(UNLOAD_POLL_S)


def gpu_used_mib() -> int | None:
    """GPU memory in use on the first GPU (nvidia-smi), or None without an NVIDIA GPU."""
    smi = shutil.which("nvidia-smi")
    if smi is None:
        return None
    out = subprocess.run(
        [smi, "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return int(out.split()[0])


def vram_delta(before: int | None) -> int | None:
    """MiB the model added to GPU memory since `before` (nvidia-smi), when measurable."""
    after = gpu_used_mib()
    return None if before is None or after is None else after - before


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
    before = gpu_used_mib()
    post(
        "/api/embed",
        {"model": EMBED_MODEL, "input": chunks[:EMBED_BATCH], **options(mode)},
    ).read()
    ollama_vram = placement(EMBED_MODEL, mode)
    vram_mib = vram_delta(before)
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
        "ollamaVramBytes": ollama_vram,
        "vramMiB": vram_mib,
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
    before = gpu_used_mib()
    answer(mode, QUESTIONS[0])
    ollama_vram = placement(CHAT_MODEL, mode)
    vram_mib = vram_delta(before)
    runs = [answer(mode, q) for _ in range(rounds) for q in QUESTIONS]
    unload(CHAT_MODEL)
    ttft = [r["ttft_ms"] for r in runs]
    total = [r["total_ms"] for r in runs]
    tps = [r["tokens_per_s"] for r in runs if r["tokens_per_s"]]
    return {
        "answers": len(runs),
        "ollamaVramBytes": ollama_vram,
        "vramMiB": vram_mib,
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
