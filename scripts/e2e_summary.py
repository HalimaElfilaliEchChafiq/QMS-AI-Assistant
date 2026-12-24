"""Summarise a Playwright run for the repository (reports/e2e/summary.json).

Playwright's JSON reporter writes reports/e2e/results.json with absolute local
paths and terminal colour codes; that file stays untracked. This script keeps
what a reader needs: counts, each test's outcome and retries, and the first
line of each error, with provenance (rule B.1.6).

    python scripts/e2e_summary.py [--github]

--github prints a workflow warning for every flaky test (failed, then passed on
its retry), so a flaky run is visible on the CI page instead of hidden.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from provenance import provenance

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "reports" / "e2e" / "results.json"
SUMMARY = ROOT / "reports" / "e2e" / "summary.json"
ANSI = re.compile(r"\x1b\[[0-9;]*m")
# Local file paths, which can name the user: Windows drives, macOS homes and CI
# runner folders. App URLs ("localhost:3101/home/verify") are kept.
ABSOLUTE_PATH = re.compile(
    r"(?<![\w])[A-Za-z]:[\\/][^\s\"']*|(?<![\w:/])/(?:Users|home/runner)/[^\s\"']*"
)
ERROR_CHARS = 300


def first_error_line(result: dict) -> str | None:
    """The first meaningful error line of a test attempt, without colours or local paths."""
    message = (result.get("error") or {}).get("message")
    if not message:
        return None
    lines = [
        line.strip() for line in ANSI.sub("", message).splitlines() if line.strip()
    ]
    # The console guard puts the useful line after the assertion header.
    useful = next(
        (line for line in lines if "pageerror" in line or "console at" in line),
        lines[0],
    )
    return ABSOLUTE_PATH.sub("", useful)[:ERROR_CHARS]


def walk(suite: dict, file: str | None = None):
    """Yield (file, title, test) for every test of a suite tree."""
    file = suite.get("file", file)
    for spec in suite.get("specs", []):
        for test in spec.get("tests", []):
            yield spec.get("file", file), spec["title"], test
    for child in suite.get("suites", []):
        yield from walk(child, file)


def summarise(results: dict) -> dict:
    """Counts and per-test outcomes of a Playwright JSON report."""
    tests = []
    for file, title, test in (
        t for suite in results.get("suites", []) for t in walk(suite)
    ):
        attempts = test.get("results", [])
        tests.append(
            {
                "file": Path(file).as_posix() if file else None,
                "title": title,
                "status": test.get("status"),
                "attempts": len(attempts),
                "errors": [e for e in (first_error_line(r) for r in attempts) if e],
            }
        )
    stats = results.get("stats", {})
    return {
        "stats": {
            key: stats.get(key)
            for key in ("expected", "unexpected", "flaky", "skipped", "duration")
        },
        "startTime": stats.get("startTime"),
        "tests": tests,
    }


def main() -> int:
    """Write the summary; return non-zero only when the results file is missing."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--github", action="store_true", help="print workflow warnings for flaky tests"
    )
    args = parser.parse_args()
    if not RESULTS.exists():
        sys.stderr.write(
            f"No Playwright results at {RESULTS.relative_to(ROOT).as_posix()}; run the e2e suite first.\n"
        )
        return 1
    summary = {
        "context": provenance(),
        **summarise(json.loads(RESULTS.read_text(encoding="utf-8"))),
    }
    SUMMARY.write_text(
        json.dumps(summary, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    stats = summary["stats"]
    sys.stdout.write(
        f"{stats['expected']} passed, {stats['unexpected']} failed, {stats['flaky']} flaky, {stats['skipped']} skipped\n"
    )
    if args.github:
        for test in summary["tests"]:
            if test["status"] == "flaky":
                reason = test["errors"][0] if test["errors"] else "failed once"
                sys.stdout.write(
                    f"::warning title=Flaky e2e test::{test['title']}: {reason}\n"
                )
    return 0


if __name__ == "__main__":
    sys.exit(main())
