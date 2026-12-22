"""Measure prompt-processing and generation speed of an Ollama model.

Sends the same grounded prompt (about 2,000 tokens of corpus text) several
times and records Ollama's own timings: prompt tokens per second, generated
tokens per second and time to first token, plus GPU memory in use. Used to
tell a slow model from a model slowed by GPU memory pressure (other models
or services resident on the same card).

Usage:
    python scripts/llm_latency_probe.py --model qwen3.5:9b --label alone --runs 5

Writes reports/llm/probe-<model>-<label>.json. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import statistics
import subprocess
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CORPUS = REPO / "packages" / "eval" / "corpus"
PROMPT_CHARS = 8000
NUM_PREDICT = 200
TIMEOUT_S = 300


def gpu_memory_mb() -> int | None:
    """Return the GPU memory in use (MiB), or None without nvidia-smi."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],  # noqa: S607 - tool on PATH
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        ).stdout
        return int(out.strip().splitlines()[0])
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return None


def build_prompt() -> str:
    """Build a grounded prompt from about PROMPT_CHARS characters of corpus procedures."""
    text = ""
    for path in sorted(CORPUS.glob("PR-QA-*.md")):
        text += path.read_text(encoding="utf-8") + "\n\n"
        if len(text) >= PROMPT_CHARS:
            break
    return (
        "Answer from the passages only and cite them.\n\n"
        f"{text[:PROMPT_CHARS]}\n\n"
        "Question: What does the procedure require for measurement system analysis?"
    )


def call(base_url: str, model: str, prompt: str, think: bool | None) -> dict:
    """Run one non-streamed generation; return Ollama timings and the wall-clock time."""
    body: dict = {
        "model": model,
        "prompt": prompt,
        "stream": False,
        "options": {"num_predict": NUM_PREDICT, "temperature": 0},
    }
    if think is not None:
        body["think"] = think
    request = urllib.request.Request(  # noqa: S310 - local Ollama URL
        f"{base_url}/api/generate",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    started = time.perf_counter()
    with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:  # noqa: S310 - local Ollama URL
        data = json.loads(response.read())
    data["wall_ms"] = (time.perf_counter() - started) * 1000
    return data


def main() -> None:
    """Run the probe and write the JSON report."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--model", required=True)
    parser.add_argument("--label", required=True)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--think", choices=["on", "off"])
    parser.add_argument("--base-url", default="http://127.0.0.1:11434")
    args = parser.parse_args()

    think = None if args.think is None else args.think == "on"
    prompt = build_prompt()
    call(args.base_url, args.model, prompt, think)  # warm-up: load weights, fill caches
    runs = []
    for _ in range(args.runs):
        # A different first line defeats Ollama's prompt cache so every run processes the full prompt.
        data = call(args.base_url, args.model, f"Run {len(runs)}.\n{prompt}", think)
        ns = 1e9
        runs.append(
            {
                "prompt_tokens": data["prompt_eval_count"],
                "prompt_tokens_per_s": data["prompt_eval_count"] / (data["prompt_eval_duration"] / ns),
                "generated_tokens": data["eval_count"],
                "generated_tokens_per_s": data["eval_count"] / (data["eval_duration"] / ns),
                "time_to_first_token_ms": (data["load_duration"] + data["prompt_eval_duration"]) / 1e6,
                "wall_ms": data["wall_ms"],
            }
        )

    summary = {
        key: statistics.median(r[key] for r in runs)
        for key in (
            "prompt_tokens",
            "prompt_tokens_per_s",
            "generated_tokens_per_s",
            "time_to_first_token_ms",
            "wall_ms",
        )
    }
    with urllib.request.urlopen(f"{args.base_url}/api/ps", timeout=10) as response:  # noqa: S310 - local Ollama URL
        resident = [
            {"name": m["name"], "size_mb": m["size"] // 2**20, "vram_mb": m["size_vram"] // 2**20}
            for m in json.loads(response.read())["models"]
        ]
    result = {
        "command": "python scripts/llm_latency_probe.py "
        + " ".join(f"--{k.replace('_', '-')} {v}" for k, v in vars(args).items() if v is not None),
        "date": datetime.now(UTC).isoformat(),
        "model": args.model,
        "label": args.label,
        "gpu_memory_used_mb": gpu_memory_mb(),
        "ollama_resident": resident,
        "median": summary,
        "runs": runs,
    }
    out = REPO / "reports" / "llm" / f"probe-{args.model.replace(':', '-')}-{args.label}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    line = {"label": args.label, "gpu_memory_used_mb": result["gpu_memory_used_mb"]}
    print(json.dumps(line | {k: round(v) for k, v in summary.items()}))


if __name__ == "__main__":
    main()
