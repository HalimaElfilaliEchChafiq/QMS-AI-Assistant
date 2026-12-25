"""Fail on banned marketing words, placeholder text and project-version wording.

Marketing words and placeholders are checked in tracked documentation and UI
source files. Version wording ("v2", "rewrite", "legacy" and the like) is
checked in every tracked text file: the repository presents one project, not
a new version of an earlier one. Official third-party names that contain v2
(bge-reranker-v2-m3, image tags, action versions, URL paths) are not matched.

Usage: python scripts/check_copy.py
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
VERSIONING = re.compile(
    r"(?<![-@:/.\w])v2(?![.\w-])|\bversion 2\b|\brevamp\w*|\brewrit\w*|\brebuilt\b|\bredesign\w*"
    r"|\bnew version\b|\bold version\b|\blegacy\b",
    re.IGNORECASE,
)
CHECKED = re.compile(r"\.(md|mdx|tsx|ts|json|html)$")
TEXT = re.compile(r"\.(md|mdx|tsx|ts|mts|mjs|js|json|html|py|sh|ps1|sql|toml|ya?ml|css|txt)$|(^|/)Dockerfile$")
# The brief quotes the banned words; this script lists them; locale files of
# other languages and lockfiles are not our copy.
EXCLUDED = re.compile(r"^(CLAUDE\.md|scripts/check_copy\.py)$|pnpm-lock|/locales/(?!en/)|\.d\.ts$")


def tracked_files(pattern: re.Pattern[str] = CHECKED) -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True).stdout
    return [p for p in out.decode("utf-8").split("\0") if p and pattern.search(p) and not EXCLUDED.search(p)]


def findings(name: str, banned: re.Pattern[str]) -> list[str]:
    """Each line of a file that matches `banned`, as "path:line: 'word' in: text"."""
    try:
        lines = Path(name).read_text(encoding="utf-8").splitlines()
    except (UnicodeDecodeError, FileNotFoundError):
        return []
    out = []
    for n, line in enumerate(lines, 1):
        match = banned.search(line)
        if match:
            out.append(f"{name}:{n}: '{match.group(0)}' in: {line.strip()[:120]}")
    return out


def main() -> int:
    found = [f for name in tracked_files() for f in findings(name, BANNED)]
    found += [f for name in tracked_files(TEXT) for f in findings(name, VERSIONING)]
    for line in found:
        sys.stdout.buffer.write(f"{line}\n".encode("utf-8", "replace"))
    if found:
        print(f"{len(found)} banned word(s) or placeholder(s) found.")
        return 1
    print("No banned copy found.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
