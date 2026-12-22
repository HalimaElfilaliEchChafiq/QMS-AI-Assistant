"""Reranker latency for the bake-off rule "within 150 ms for 50 candidates".

Sends gold-set questions with 50 passages cut from the demo corpus to a
running reranker service and reports server-side and round-trip p50/p95.
Passage lengths follow the measured clause-chunk distribution of the corpus
(p50 251, p90 380, max 1,466 characters); --fixed-chars 800 gives a uniform
worst case instead. Standard library only.

    python scripts/rerank_latency.py --url http://127.0.0.1:8090 --out reports/rerank/latency-<slug>.json
"""

from __future__ import annotations

import argparse
import json
import statistics
import time
import urllib.request
from pathlib import Path

from provenance import provenance

ROOT = Path(__file__).resolve().parent.parent
#: Candidates per request in the bake-off rule; production reranks 30 (DEFAULT_RERANK_CANDIDATES).
PASSAGES = 50
#: Clause-chunk lengths measured on the demo corpus (169 chunks: p50 251, p90 380, max 1,466).
CHUNK_LENGTH_MIX = [251, 180, 320, 260, 380, 200, 1466, 240, 300, 220]
QUERIES = 30
WARMUP = 3


def corpus_passages(lengths: list[int]) -> list[str]:
    """Consecutive windows over the corpus bodies, cycling through `lengths`."""
    text = []
    for path in sorted((ROOT / "packages" / "eval" / "corpus").glob("*.md")):
        body = path.read_text(encoding="utf-8").split("---", 2)[2]
        text.append(" ".join(body.split()))
    joined = " ".join(text)
    out, position, k = [], 0, 0
    while position + max(lengths) < len(joined):
        size = lengths[k % len(lengths)]
        out.append(joined[position : position + size])
        position, k = position + size, k + 1
    return out


def percentile(values: list[float], p: float) -> float:
    """Nearest-rank percentile."""
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, round(p * (len(ordered) - 1))))]


def post(url: str, payload: dict[str, object]) -> dict[str, object]:
    """POST /rerank and return the decoded reply."""
    request = urllib.request.Request(  # noqa: S310 - http(s) URL checked in main()
        f"{url}/rerank", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=120) as response:  # noqa: S310 - local service URL from the command line
        return json.loads(response.read())


def main() -> None:
    """Run the benchmark and write the JSON result."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8090")
    parser.add_argument("--out", required=True)
    parser.add_argument("--passages", type=int, default=PASSAGES, help="passages per request")
    parser.add_argument("--fixed-chars", type=int, default=0, help="uniform passage length instead of the chunk mix")
    args = parser.parse_args()
    if not args.url.startswith(("http://", "https://")):
        raise SystemExit("--url must be an http(s) URL")

    questions = [
        q["question"] for q in json.loads((ROOT / "packages/eval/gold/questions.json").read_text("utf-8"))["questions"]
    ]
    lengths = [args.fixed_chars] if args.fixed_chars else CHUNK_LENGTH_MIX
    passages = corpus_passages(lengths)
    if not passages:
        raise SystemExit("no corpus passages found")
    with urllib.request.urlopen(f"{args.url}/health", timeout=10) as response:  # noqa: S310
        health = json.loads(response.read())

    server, round_trip = [], []
    for i in range(WARMUP + QUERIES):
        # Passages taken cyclically (the demo corpus has fewer windows than requested).
        documents = [passages[(i * 7 + k) % len(passages)] for k in range(args.passages)]
        payload = {"query": questions[i % len(questions)], "documents": documents}
        t0 = time.perf_counter()
        body = post(args.url, payload)
        elapsed = (time.perf_counter() - t0) * 1000
        if i >= WARMUP:
            server.append(float(body["elapsed_ms"]))  # type: ignore[arg-type]
            round_trip.append(elapsed)

    with urllib.request.urlopen(f"{args.url}/health", timeout=10) as response:  # noqa: S310
        health_after = json.loads(response.read())
    result = {
        "model": health["model"],
        "revision": health["revision"],
        "device": health["device"],
        "dtype": health["dtype"],
        "passages_per_request": args.passages,
        "passage_chars": args.fixed_chars or "clause-chunk mix (p50 251, p90 380, max 1466)",
        "requests": QUERIES,
        "server_ms": {
            "p50": round(percentile(server, 0.5), 1),
            "p95": round(percentile(server, 0.95), 1),
            "mean": round(statistics.fmean(server), 1),
        },
        "round_trip_ms": {"p50": round(percentile(round_trip, 0.5), 1), "p95": round(percentile(round_trip, 0.95), 1)},
        "peak_gpu_memory_mb": health_after["peak_gpu_memory_mb"],
        "date": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "context": provenance(),
    }
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
