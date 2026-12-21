"""Fail when a file tracked by git contains emoji (CLAUDE.md Part C.5).

Usage: python scripts/check_no_emoji.py [--commit-msg FILE]
Without arguments every tracked text file is checked. Binary files are skipped.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

# Pictographs, symbols and pictographs, emoticons, transport, flags,
# dingbats, miscellaneous symbols, supplemental symbols, variation selector-16,
# zero-width joiner sequences and keycap combining mark.
EMOJI = re.compile(
    "["
    "\U0001f000-\U0001faff"  # mahjong .. symbols and pictographs extended-A
    "\U0001f1e6-\U0001f1ff"  # regional indicators (flags)
    "\u2600-\u27bf"  # miscellaneous symbols, dingbats
    "\u2b00-\u2bff"  # arrows and symbols block containing stars and circles
    "\ufe0f"  # variation selector-16
    "\u20e3"  # combining enclosing keycap
    "\u2300-\u23ff"  # technical symbols used as emoji (watch, hourglass)
    "]"
)

# Files whose content is not ours to change or not text we publish.
EXCLUDED = re.compile(r"(^|/)(pnpm-lock\.yaml|CLAUDE\.md)$|\.(png|jpe?g|webp|ico|gif|woff2?|ttf|pdf|mp4|webm)$")


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z"], check=True, capture_output=True).stdout
    return [p for p in out.decode("utf-8").split("\0") if p and not EXCLUDED.search(p)]


def scan(path: Path) -> list[tuple[int, str]]:
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
        return []
    return [(n, line.strip()) for n, line in enumerate(text.splitlines(), 1) if EMOJI.search(line)]


def main(argv: list[str]) -> int:
    targets = [argv[1]] if len(argv) == 2 and argv[0] == "--commit-msg" else tracked_files()
    failures = 0
    for name in targets:
        for line_no, line in scan(Path(name)):
            failures += 1
            sys.stdout.buffer.write(f"{name}:{line_no}: {line[:120]}\n".encode("utf-8", "replace"))
    if failures:
        print(f"{failures} line(s) contain emoji. Remove them (CLAUDE.md Part C.1).")
        return 1
    print("No emoji found.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
