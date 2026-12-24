"""Fail on banned marketing words and placeholder text (CLAUDE.md Part C.5).

Checks tracked documentation and UI source files. Usage: python scripts/check_copy.py
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

BANNED = re.compile(
    r"\b(lorem|ipsum|welcome to|seamless(ly)?|revolutioni[sz]e|cutting-edge|unleash|game-changing|powered by ai)\b",
    re.IGNORECASE,
)
CHECKED = re.compile(r"\.(md|mdx|tsx|ts|json|html)$")
# The brief quotes the banned words; this script lists them; locale files of
# other languages and lockfiles are not our copy.
EXCLUDED = re.compile(r"^(CLAUDE\.md|scripts/check_copy\.py)$|pnpm-lock|/locales/(?!en/)|\.d\.ts$")


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True).stdout
    return [p for p in out.decode("utf-8").split("\0") if p and CHECKED.search(p) and not EXCLUDED.search(p)]


def main() -> int:
    failures = 0
    for name in tracked_files():
        try:
            lines = Path(name).read_text(encoding="utf-8").splitlines()
        except (UnicodeDecodeError, FileNotFoundError):
            continue
        for n, line in enumerate(lines, 1):
            match = BANNED.search(line)
            if match:
                failures += 1
                sys.stdout.buffer.write(
                    f"{name}:{n}: '{match.group(0)}' in: {line.strip()[:120]}\n".encode("utf-8", "replace")
                )
    if failures:
        print(f"{failures} banned word(s) or placeholder(s) found (CLAUDE.md Part C.1).")
        return 1
    print("No banned copy found.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
