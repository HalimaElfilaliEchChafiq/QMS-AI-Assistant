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


# Escaped emoji hide from a plain scan: a JSON or JavaScript surrogate pair
# (backslash-u high surrogate, backslash-u low surrogate) or a JavaScript code
# point escape (backslash-u with the code point in braces).
SURROGATE_PAIR = re.compile(r"\\u(d[89ab][0-9a-f]{2})\\u(d[c-f][0-9a-f]{2})", re.IGNORECASE)
CODE_POINT = re.compile(r"\\u\{([0-9a-f]{4,6})\}", re.IGNORECASE)


def decode_escapes(line: str) -> str:
    """Return the characters that escaped emoji in `line` stand for."""
    decoded = [
        chr(0x10000 + ((int(high, 16) - 0xD800) << 10) + (int(low, 16) - 0xDC00))
        for high, low in SURROGATE_PAIR.findall(line)
    ]
    decoded += [chr(int(code, 16)) for code in CODE_POINT.findall(line) if int(code, 16) <= 0x10FFFF]
    return "".join(decoded)


def has_emoji(line: str) -> bool:
    return bool(EMOJI.search(line) or EMOJI.search(decode_escapes(line)))


def scan(path: Path) -> list[tuple[int, str]]:
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
        return []
    return [(n, line.strip()) for n, line in enumerate(text.splitlines(), 1) if has_emoji(line)]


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
