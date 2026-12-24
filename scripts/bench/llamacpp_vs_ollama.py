"""llama.cpp's llama-server against Ollama for the chat model on the GPU (CLAUDE.md B.9.4).

Both servers load the same GGUF file: the gemma4:e4b model blob from the Ollama
store, which Ollama serves as qualitypilot/gemma4-e4b-text. Both answer the
same short grounded prompts as scripts/bench/ollama_cpu_gpu.py (same passages,
questions, 160-token limit, temperature 0), streamed, after one warm-up answer,
one server at a time so they never share the GPU.

Rule written before the run: llama.cpp replaces Ollama only if it is more than
10 % better on both first-token p95 and median tokens per second; otherwise
Ollama stays, because it also pulls, derives and unloads the models.

    python scripts/bench/llamacpp_vs_ollama.py --llama-server <folder>/llama-server.exe \\
        --gguf <Ollama models folder>/blobs/sha256-<model blob> --out reports/perf/llamacpp-vs-ollama.json

Standard library only; needs Ollama running and the llama.cpp CUDA build.
"""

from __future__ import annotations

import argparse
import json
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from ollama_cpu_gpu import (
    ANSWER_TOKENS,
    CHAT_MODEL,
    CONTEXT,
    QUESTIONS,
    answer_latency,
    gpu_used_mib,
    percentile,
    unload,
    vram_delta,
)
from provenance import provenance

PORT = 8099
LLAMA = f"http://127.0.0.1:{PORT}"
CONTEXT_TOKENS = 4096
#: llama-server loads a 5 GB model; give it time on a cold disk cache.
START_TIMEOUT_S = 300
START_POLL_S = 1.0
REQUEST_TIMEOUT_S = 900
#: Better by more than this share on both metrics to replace Ollama.
MIN_GAIN = 0.10


def wait_ready(process: subprocess.Popen[bytes]) -> None:
    """Wait until llama-server answers /health with 200, or fail."""
    deadline = time.monotonic() + START_TIMEOUT_S
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"llama-server exited with code {process.returncode} while loading")
        try:
            with urllib.request.urlopen(LLAMA + "/health", timeout=5) as response:  # noqa: S310 - fixed local URL
                if response.status == 200:
                    return
        except (urllib.error.URLError, ConnectionError):
            pass
        time.sleep(START_POLL_S)
    raise RuntimeError(f"llama-server not ready after {START_TIMEOUT_S} s")


def llama_answer(question: str) -> dict:
    """One streamed answer from llama-server's OpenAI-compatible endpoint."""
    body = {
        "stream": True,
        "temperature": 0,
        "max_tokens": ANSWER_TOKENS,
        "messages": [
            {"role": "system", "content": "Answer only from the passages and cite them as [S1] or [S2].\n" + CONTEXT},
            {"role": "user", "content": question},
        ],
    }
    request = urllib.request.Request(  # noqa: S310 - fixed local URL
        LLAMA + "/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    start = time.perf_counter()
    first = None
    timings: dict = {}
    text: list[str] = []
    reasoning = False
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S) as response:  # noqa: S310 - fixed local URL
        for raw in response:
            line = raw.decode().strip()
            if not line.startswith("data: ") or line == "data: [DONE]":
                continue
            event = json.loads(line[len("data: ") :])
            delta = (event.get("choices") or [{}])[0].get("delta", {})
            if first is None and delta.get("content"):
                first = time.perf_counter() - start
            text.append(delta.get("content") or "")
            reasoning = reasoning or bool(delta.get("reasoning_content"))
            timings = event.get("timings", timings)
    total = time.perf_counter() - start
    return {
        "ttft_ms": round((first or total) * 1000),
        "total_ms": round(total * 1000),
        "tokens_per_s": timings.get("predicted_per_second"),
        "text": "".join(text),
        "reasoning": reasoning,
    }


def llama_latency(server: Path, gguf: Path, rounds: int) -> dict:
    """Start llama-server with every layer on the GPU, measure, stop it."""
    before = gpu_used_mib()
    # Thinking off, as Ollama runs the derived text model: Gemma 4's template
    # otherwise spends the whole 160-token budget on reasoning (first run).
    command = [
        str(server), "-m", str(gguf), "-ngl", "999", "-c", str(CONTEXT_TOKENS),
        "--port", str(PORT), "--jinja", "--reasoning", "off",
    ]  # fmt: skip
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        wait_ready(process)
        llama_answer(QUESTIONS[0])
        vram_mib = vram_delta(before)
        runs = [llama_answer(q) for _ in range(rounds) for q in QUESTIONS]
    finally:
        process.terminate()
        try:
            process.wait(timeout=60)
        except subprocess.TimeoutExpired:
            # Never leave llama-server holding the GPU memory.
            process.kill()
            process.wait()
    ttft = [r["ttft_ms"] for r in runs]
    total = [r["total_ms"] for r in runs]
    tps = [r["tokens_per_s"] for r in runs if r["tokens_per_s"]]
    return {
        "answers": len(runs),
        "vramMiB": vram_mib,
        "ttft_ms": {"p50": percentile(ttft, 0.5), "p95": percentile(ttft, 0.95)},
        "total_ms": {"p50": percentile(total, 0.5), "p95": percentile(total, 0.95)},
        "tokens_per_s_median": round(statistics.median(tps), 1) if tps else None,
        # Thinking would make the comparison unfair (Ollama runs with think off).
        "anyReasoningTokens": any(r["reasoning"] for r in runs),
        "sampleAnswer": runs[0]["text"],
    }


def verdict(llama: dict, ollama: dict) -> dict:
    """Apply the rule written before the run; undetermined when a measure is missing or unfair."""
    rule = (
        f"llama.cpp replaces Ollama only if more than {MIN_GAIN:.0%} better on both first-token p95 "
        "and median tokens per second"
    )
    if llama.get("anyReasoningTokens") or not llama["tokens_per_s_median"] or not ollama["tokens_per_s_median"]:
        # Thinking tokens or a missing speed would compare different things.
        return {"rule": rule, "winner": "undetermined"}
    ttft_gain = 1 - llama["ttft_ms"]["p95"] / ollama["ttft_ms"]["p95"]
    tps_gain = llama["tokens_per_s_median"] / ollama["tokens_per_s_median"] - 1
    return {
        "rule": rule,
        "ttftP95Gain": round(ttft_gain, 3),
        "tokensPerSecondGain": round(tps_gain, 3),
        "winner": "llama.cpp" if ttft_gain > MIN_GAIN and tps_gain > MIN_GAIN else "Ollama",
    }


def server_version(server: Path) -> str:
    """The version line llama-server prints."""
    out = subprocess.run([str(server), "--version"], capture_output=True, text=True, check=False)
    lines = (out.stdout + out.stderr).strip().splitlines()
    return next((line for line in lines if line.startswith("version")), lines[0] if lines else "unknown")


def main() -> int:
    """Measure Ollama, then llama.cpp, and write the report."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--llama-server", type=Path, required=True)
    parser.add_argument("--gguf", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--rounds", type=int, default=2, help="passes over the question set per server")
    args = parser.parse_args()
    sys.stdout.write("Ollama on the GPU...\n")
    ollama = answer_latency("gpu", args.rounds)
    unload(CHAT_MODEL)
    sys.stdout.write("llama.cpp on the GPU...\n")
    llama = llama_latency(args.llama_server, args.gguf, args.rounds)
    report = {
        "context": provenance(),
        "gguf": args.gguf.name,
        "ollamaModel": CHAT_MODEL,
        "llamaServer": server_version(args.llama_server),
        "ollama": ollama,
        "llamaCpp": llama,
        "verdict": verdict(llama, ollama),
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    sys.stdout.write(json.dumps(report["verdict"], indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
