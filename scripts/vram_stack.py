"""GPU memory of the full local stack: reranker, embedding model and LLM loaded.

Unloads this project's Ollama models (never another project's), records the
used memory with only the reranker service running, then loads the embedding
model and the LLM one after the other and records the used memory after each.
Ollama evicts a model when it thinks memory is short, so the embedding model
is called again after the LLM and the run records whether both stayed loaded.
Free memory is the total minus the used memory, so other programs that use
the GPU (browser, desktop effects) count against it, as they do in a demo.

    python scripts/vram_stack.py --llm gemma4:e4b --out reports/vram/stack-gemma4-e4b.json

Standard library only; needs nvidia-smi, Ollama and the reranker service.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

from provenance import provenance

OLLAMA = "http://127.0.0.1:11434"
#: Models of another project on the same Ollama server, never unloaded here.
OTHER_PROJECT_PREFIX = "helpdesk"
SETTLE_S = 5


def gpu_memory() -> tuple[int, int]:
    """Used and total MiB from nvidia-smi."""
    out = subprocess.run(
        ["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    used, total = (int(x) for x in out.strip().split(","))
    return used, total


def post(path: str, body: dict) -> dict:
    request = urllib.request.Request(  # noqa: S310 - fixed local or pinned release URL
        f"{OLLAMA}{path}", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=600) as response:  # noqa: S310 - fixed local URL
        return json.loads(response.read())


def unload_own_models() -> None:
    with urllib.request.urlopen(f"{OLLAMA}/api/ps", timeout=30) as response:  # noqa: S310 - fixed local URL
        loaded = json.loads(response.read())["models"]
    for model in loaded:
        if not model["name"].startswith(OTHER_PROJECT_PREFIX):
            post("/api/generate", {"model": model["name"], "keep_alive": 0})
    time.sleep(SETTLE_S)


def reranker_health(url: str) -> dict:
    with urllib.request.urlopen(f"{url}/health", timeout=30) as response:  # noqa: S310 - fixed local URL
        return json.loads(response.read())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--llm", required=True, help="Ollama tag of the chat model")
    parser.add_argument("--embedder", default="bge-m3")
    parser.add_argument("--embed-device", choices=["cpu", "gpu"], default="cpu", help="as EMBEDDING_DEVICE in the app")
    parser.add_argument("--reranker", default="http://127.0.0.1:8090")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    health = reranker_health(args.reranker)
    unload_own_models()
    steps = []
    used, total = gpu_memory()
    steps.append({"step": f"reranker only ({health['device']})", "used_mib": used})

    embed = {"model": args.embedder, "input": ["What does the MSA procedure require?"]}
    if args.embed_device == "cpu":
        embed["options"] = {"num_gpu": 0}
    post("/api/embed", embed)
    time.sleep(SETTLE_S)
    steps.append({"step": f"+ {args.embedder} ({args.embed_device})", "used_mib": gpu_memory()[0]})

    post(
        "/api/chat",
        {
            "model": args.llm,
            "think": False,
            "stream": False,
            "messages": [{"role": "user", "content": "Answer in one word: what does PFMEA stand for?"}],
        },
    )
    time.sleep(SETTLE_S)
    steps.append({"step": f"+ {args.llm}", "used_mib": gpu_memory()[0]})
    # A chat request follows a query embedding in the app: embed again and see what stays loaded.
    post("/api/embed", embed)
    time.sleep(SETTLE_S)
    used, _ = gpu_memory()
    steps.append({"step": f"+ {args.embedder} called again", "used_mib": used})
    with urllib.request.urlopen(f"{OLLAMA}/api/ps", timeout=30) as response:  # noqa: S310 - fixed local URL
        loaded = [
            {"name": m["name"], "context": m.get("context_length")} for m in json.loads(response.read())["models"]
        ]
    names = {m["name"].removesuffix(":latest") for m in loaded}

    result = {
        "llm": args.llm,
        "embedder": args.embedder,
        "reranker": {k: health.get(k) for k in ("model", "device", "dtype", "peak_gpu_memory_mb")},
        "total_mib": total,
        "steps": steps,
        "embed_device": args.embed_device,
        "free_mib_all_loaded": total - used,
        "all_resident": {args.llm.removesuffix(":latest"), args.embedder.removesuffix(":latest")} <= names,
        "ollama_ps": loaded,
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
        "context": provenance(),
    }
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
