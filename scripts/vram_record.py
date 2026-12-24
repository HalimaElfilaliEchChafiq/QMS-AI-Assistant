"""Sample GPU memory while a command runs and record the peak.

Used for the demo-recording check: run the Playwright chat-session recording
with every model loaded and report the peak VRAM in use, and the least free.

    python scripts/vram_record.py --out reports/vram/recording.json -- <command ...>

Standard library only; needs nvidia-smi.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

from provenance import portable_line, provenance

ROOT = Path(__file__).resolve().parent.parent
SAMPLE_MS = 250
OLLAMA_URL = "http://127.0.0.1:11434"


def gpu_memory() -> tuple[int, int]:
    """Used and total MiB from nvidia-smi."""
    out = subprocess.run(
        ["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    used, total = (int(x) for x in out.strip().splitlines()[0].split(","))
    return used, total


def ollama_models() -> list[dict[str, object]]:
    """Models Ollama keeps loaded, with their VRAM share."""
    with urllib.request.urlopen(f"{OLLAMA_URL}/api/ps", timeout=10) as response:  # noqa: S310 - fixed local URL
        data = json.load(response)
    return [{"name": m["name"], "size_vram_mib": round(m.get("size_vram", 0) / 2**20)} for m in data.get("models", [])]


def main() -> None:
    """Run the command while sampling, then write the report."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        sys.exit("Give the command to run after --")
    # No shell: arguments keep their spaces. which() finds pnpm.cmd and the like on Windows.
    executable = shutil.which(command[0])
    if executable is None:
        sys.exit(f"Command not found: {command[0]}")

    context = provenance()
    before_used, total = gpu_memory()
    models_before = ollama_models()
    samples: list[int] = []
    stop = threading.Event()

    def sample() -> None:
        while not stop.is_set():
            samples.append(gpu_memory()[0])
            stop.wait(SAMPLE_MS / 1000)

    sampler = threading.Thread(target=sample, daemon=True)
    start = time.perf_counter()
    sampler.start()
    # The operator's own command, run without a shell.
    result = subprocess.run([executable, *command[1:]], cwd=ROOT, check=False)  # nosemgrep
    stop.set()
    sampler.join()
    seconds = time.perf_counter() - start

    peak = max(samples) if samples else before_used
    report = {
        "context": context,
        "command": portable_line(command),
        "exit_code": result.returncode,
        "seconds": round(seconds, 1),
        "sample_ms": SAMPLE_MS,
        "samples": len(samples),
        "total_mib": total,
        "used_before_mib": before_used,
        "peak_used_mib": peak,
        "min_free_mib": total - peak,
        "models_before": models_before,
        "models_after": ollama_models(),
    }
    out = ROOT / args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(
        json.dumps({k: report[k] for k in ("exit_code", "seconds", "used_before_mib", "peak_used_mib", "min_free_mib")})
    )
    sys.exit(result.returncode)


if __name__ == "__main__":
    main()
