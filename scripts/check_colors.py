"""Fail when a colour is hard-coded outside the design tokens (CLAUDE.md C.2, C.5).

Checked in every git-tracked .ts, .tsx, .css and .scss file under apps/ and
packages/:
- hex literals (#abc, #aabbcc, #aabbccdd) in string or CSS context;
- rgb(), rgba(), hsl(), hsla(), oklch() colour functions;
- Tailwind palette utilities (text-red-500, bg-violet-600/20, from-indigo-500, ...),
  which bypass the tokens just as a hex value does.

Allowed: apps/web/styles/tokens.css (the only place raw colours live) and the
entries of ALLOWED below, each with its reason.

Usage: python scripts/check_colors.py
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOKEN_FILE = "apps/web/styles/tokens.css"  # noqa: S105 - a file name, not a password
EXTENSIONS = (".ts", ".tsx", ".css", ".scss")
SCOPES = ("apps/", "packages/")

# (path, substring of the offending line, reason)
ALLOWED: list[tuple[str, str, str]] = [
    (
        "packages/quality/src/pfmea-export.ts",
        "",
        "Excel cell fills: the workbook format needs literal ARGB colours, not CSS variables",
    ),
    (
        "packages/quality/src/__tests__/pfmea-export.test.ts",
        "",
        "asserts the Excel fills above",
    ),
    (
        "packages/ui/src/shadcn/chart.tsx",
        "[stroke='#",
        "attribute selectors that match Recharts' built-in default strokes in order to replace them with tokens",
    ),
]

HEX = re.compile(r"""(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b""")
FUNCTION = re.compile(r"\b(?:rgba?|hsla?|oklch)\(")
PALETTE = re.compile(
    r"\b(?:text|bg|border|border-[trblxy]|fill|stroke|ring|ring-offset|outline|from|to|via|"
    r"decoration|divide|shadow|accent|caret|placeholder)-"
    r"(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|"
    r"blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)\b"
)
COMMENT = re.compile(r"^\s*(?://|/?\*)")


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", *SCOPES], cwd=ROOT, capture_output=True, text=True, check=True)
    return [f for f in out.stdout.splitlines() if f.endswith(EXTENSIONS) and f != TOKEN_FILE]


def allowed(path: str, line: str) -> bool:
    return any(path == p and fragment in line for p, fragment, _ in ALLOWED)


def violations(path: str, text: str) -> list[str]:
    found = []
    for number, line in enumerate(text.splitlines(), start=1):
        if COMMENT.match(line) or allowed(path, line):
            continue
        hits = HEX.findall(line) + FUNCTION.findall(line) + PALETTE.findall(line)
        if hits:
            found.append(f"{path}:{number}: {', '.join(sorted(set(hits)))}")
    return found


def main() -> int:
    problems: list[str] = []
    for path in tracked_files():
        file = ROOT / path
        if file.exists():
            problems.extend(violations(path, file.read_text(encoding="utf-8")))
    if problems:
        print("Hard-coded colours outside the design tokens (use the --qp-* tokens or their Tailwind names):")
        print("\n".join(problems))
        print(f"{len(problems)} line(s).")
        return 1
    print("No hard-coded colours.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
