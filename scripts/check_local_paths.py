"""Fail when a git-tracked file contains a path to someone's home folder.

Benchmark and mutation reports are written with the absolute paths of the
machine that ran them; scripts/provenance.py and scripts/mutation_summary.py
make them relative, and this check catches a report committed without that
step (or any other file that names a local user folder).

Matched: `C:\\Users\\<name>` and `C:/Users/<name>` (any drive letter, JSON-escaped
backslashes included), Git Bash `/c/Users/<name>` and macOS `/Users/<name>`. Linux `/home/<name>` is
not matched: `/home/...` is also the app's route prefix in the UI reports.

Allowed: the test files in ALLOWED_PREFIXES, whose fixtures are fake home
folders, and this file.

Usage: python scripts/check_local_paths.py
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALLOWED_PREFIXES = (
    "scripts/tests/",  # fake home folders that test the path-cleaning scripts
    "scripts/check_local_paths.py",  # the examples in this docstring
    "packages/eval/src/__tests__/eval-stack.test.ts",  # a fake path with a space, to test quoting
)
HOME = re.compile(r"(?:\b[A-Za-z]:(?:\\{1,2}|/)|(?<![\w.])/(?:[a-z]/)?)Users(?:\\{1,2}|/)[A-Za-z]")
BINARY_SUFFIXES = (
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".woff",
    ".woff2",
    ".pdf",
    ".docx",
    ".xlsx",
    ".mp4",
)


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True)
    return [
        f
        for f in out.stdout.splitlines()
        if not f.startswith(ALLOWED_PREFIXES) and not f.lower().endswith(BINARY_SUFFIXES)
    ]


def main() -> int:
    findings = []
    for name in tracked_files():
        path = ROOT / name
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for number, line in enumerate(text.splitlines(), start=1):
            if HOME.search(line):
                findings.append(f"{name}:{number}: {line.strip()[:120]}")
    for finding in findings:
        print(finding, file=sys.stderr)
    if findings:
        print(f"{len(findings)} line(s) name a local home folder; make the path relative.", file=sys.stderr)
        return 1
    print("No local home-folder paths in tracked files.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
