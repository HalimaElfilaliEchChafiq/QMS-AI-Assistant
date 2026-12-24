"""Turn a k6 summary into the report docs/PERFORMANCE.md cites.

    python scripts/bench/k6_report.py reports/perf/k6-summary.json reports/perf/k6-api.json

Keeps, per scenario, the request count, failure rate and the p50, p95 and p99
latency in milliseconds, and adds the provenance (commit, date, hardware).
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from provenance import provenance

SUBMETRIC = re.compile(r"^(http_req_duration|http_req_failed)\{scenario:(\w+)\}$")


def scenarios(summary: dict) -> dict[str, dict]:
    """Per-scenario latency percentiles and failure rate from a k6 summary."""
    out: dict[str, dict] = {}
    for name, metric in summary["metrics"].items():
        match = SUBMETRIC.match(name)
        if not match:
            continue
        kind, scenario = match.groups()
        values = metric["values"]
        row = out.setdefault(scenario, {})
        if kind == "http_req_duration":
            row.update(
                requests=int(values["count"]),
                p50_ms=round(values["med"]),
                p95_ms=round(values["p(95)"]),
                p99_ms=round(values["p(99)"]),
                max_ms=round(values["max"]),
            )
        else:
            row["failed_rate"] = round(values["rate"], 4)
    return dict(sorted(out.items()))


def main() -> int:
    """Read the k6 summary, write the report, print it."""
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    summary = json.loads(source.read_text(encoding="utf-8"))
    report = {
        "context": provenance(),
        "tool": "k6 2.4.0 (grafana/k6 image)",
        "scenarios": scenarios(summary),
    }
    target.write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    sys.stdout.write(json.dumps(report["scenarios"], indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
