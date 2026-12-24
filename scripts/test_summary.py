"""Run every test suite and record counts and coverage with provenance.

Writes reports/tests.json (read by docs/RESULTS.md) and the coverage summaries
under reports/coverage/<package>/. Needs the local Supabase stack for pgTAP.

    python scripts/test_summary.py
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from provenance import provenance

ROOT = Path(__file__).resolve().parent.parent
REPORT = ROOT / "reports" / "tests.json"

# (key, pnpm filter, measure coverage, Vitest config): coverage targets apply to the core packages.
# The eval package's coverage includes the integration tests of its runners, which need the eval database.
VITEST_PACKAGES = [
    ("llm", "@kit/llm", True, None),
    ("ingestion", "@kit/ingestion", True, None),
    ("quality", "@kit/quality", True, None),
    ("eval", "@kit/eval", True, "vitest.int.config.ts"),
    ("web", "web", False, None),
]


def run(*command: str) -> subprocess.CompletedProcess[str]:
    """Run a command from the repository root, without a shell, and capture its output."""
    # which() finds the pnpm.cmd and npx.cmd shims on Windows.
    executable = shutil.which(command[0])
    if executable is None:
        sys.exit(f"Command not found: {command[0]}")
    return subprocess.run(
        [executable, *command[1:]],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )


def vitest(key: str, name: str, coverage: bool, config: str | None, scratch: Path) -> dict[str, object]:
    """Run one package's Vitest suite; return counts and, for core packages, coverage."""
    out = scratch / f"{key}.json"
    command = [
        "pnpm",
        "-s",
        "--filter",
        name,
        "exec",
        "vitest",
        "run",
        "--reporter=json",
        f"--outputFile={out.as_posix()}",
    ]
    if config:
        command += ["--config", config]
    cov_dir = ROOT / "reports" / "coverage" / key
    if coverage:
        command += [
            "--coverage",
            "--coverage.reporter=json-summary",
            f"--coverage.reportsDirectory={cov_dir.as_posix()}",
        ]
    result = run(*command)
    if not out.exists():
        sys.exit(f"{name}: Vitest wrote no report (exit {result.returncode}):\n{result.stderr[-2000:]}")
    data = json.loads(out.read_text(encoding="utf-8"))
    entry: dict[str, object] = {
        "tests": data["numTotalTests"],
        "passed": data["numPassedTests"],
        "failed": data["numFailedTests"],
    }
    if coverage:
        total = json.loads((cov_dir / "coverage-summary.json").read_text(encoding="utf-8"))["total"]
        entry["coverage"] = {"lines": total["lines"]["pct"], "branches": total["branches"]["pct"]}
    return entry


def node_scripts() -> dict[str, object]:
    """Count the node:test tests of the repository scripts."""
    result = run("pnpm", "-s", "test:scripts")
    # TAP output reads "# tests 3"; Node 24 here prints the spec form, "\u2139 tests 3".
    tests = re.search(r"^(?:#|\u2139) tests (\d+)", result.stdout, re.MULTILINE)
    passed = re.search(r"^(?:#|\u2139) pass (\d+)", result.stdout, re.MULTILINE)
    if not tests or not passed:
        sys.exit(f"Script tests printed no summary:\n{result.stdout[-2000:]}{result.stderr[-2000:]}")
    return {
        "tests": int(tests.group(1)),
        "passed": int(passed.group(1)),
        "failed": int(tests.group(1)) - int(passed.group(1)),
    }


def python_scripts() -> dict[str, object]:
    """Count the unittest tests of the Python scripts."""
    result = subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-s", "scripts/tests", "-p", "test_*.py"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    ran = re.search(r"^Ran (\d+) tests?", result.stderr, re.MULTILINE)
    if not ran:
        sys.exit(f"Python script tests printed no summary:\n{result.stderr[-2000:]}")
    failures = re.search(r"failures=(\d+)", result.stderr)
    errors = re.search(r"errors=(\d+)", result.stderr)
    failed = sum(int(m.group(1)) for m in (failures, errors) if m)
    return {"tests": int(ran.group(1)), "passed": int(ran.group(1)) - failed, "failed": failed}


def pgtap() -> dict[str, object]:
    """Run the pgTAP suite on the local stack and count its assertions."""
    result = run("npx", "supabase", "test", "db")
    text = result.stdout + result.stderr
    match = re.search(r"Files=(\d+), Tests=(\d+)", text)
    if not match:
        sys.exit(f"pgTAP printed no summary:\n{text[-2000:]}")
    tests = int(match.group(2))
    return {
        "files": int(match.group(1)),
        "tests": tests,
        "passed": tests if "Result: PASS" in text else 0,
        "failed": 0 if "Result: PASS" in text else tests,
    }


def main() -> None:
    """Run all suites and write the report."""
    context = provenance()
    with tempfile.TemporaryDirectory() as tmp:
        suites = {key: vitest(key, name, cov, config, Path(tmp)) for key, name, cov, config in VITEST_PACKAGES}
    suites["scripts"] = node_scripts()
    suites["python"] = python_scripts()
    suites["pgtap"] = pgtap()
    total = sum(int(s["tests"]) for s in suites.values())
    failed = sum(int(s["failed"]) for s in suites.values())
    script_tests = int(suites["scripts"]["tests"]) + int(suites["python"]["tests"])
    unit = sum(int(suites[key]["tests"]) for key, _, _, _ in VITEST_PACKAGES) + script_tests
    REPORT.write_text(
        json.dumps(
            {"context": context, "suites": suites, "unitTests": unit, "totalTests": total, "failed": failed}, indent=2
        )
        + "\n",
        encoding="utf-8",
    )
    print(json.dumps({"unitTests": unit, "totalTests": total, "failed": failed}))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
