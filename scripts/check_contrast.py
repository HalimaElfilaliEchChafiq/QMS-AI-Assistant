"""Check WCAG 2.2 contrast of the QualityPilot colour tokens.

Reads apps/web/styles/tokens.css, resolves the light (:root) and dark (.dark)
values, and checks every pair below in both themes. Text pairs need 4.5:1
(AA, normal text); non-text pairs (borders of inputs, focus rings) need 3:1.
Exits with status 1 when a pair fails. Usage: python scripts/check_contrast.py
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

TOKENS = Path(__file__).resolve().parent.parent / "apps" / "web" / "styles" / "tokens.css"
TEXT_MIN = 4.5
NON_TEXT_MIN = 3.0
HEX_DIGITS = 6
# sRGB transfer function constants (WCAG 2.2 relative luminance).
SRGB_LINEAR_LIMIT = 0.04045

TEXT_PAIRS = [
    ("text", "bg"),
    ("text", "surface"),
    ("text", "surface-sunken"),
    ("text-muted", "bg"),
    ("text-muted", "surface"),
    ("text-muted", "surface-sunken"),
    ("on-accent", "accent"),
    ("accent", "surface"),
    ("accent", "accent-subtle"),
    ("success", "success-subtle"),
    ("warning", "warning-subtle"),
    ("danger", "danger-subtle"),
    ("info", "info-subtle"),
    ("success", "surface"),
    ("warning", "surface"),
    ("danger", "surface"),
    ("ap-high", "ap-high-bg"),
    ("ap-medium", "ap-medium-bg"),
    ("ap-low", "ap-low-bg"),
    ("on-accent", "accent-hover"),
    ("text-muted", "accent-subtle"),
    ("text-muted", "ap-high-bg"),
    ("text-muted", "ap-medium-bg"),
    ("text-muted", "ap-low-bg"),
    ("text", "seq-0"),
    ("text", "seq-1"),
    ("text", "seq-2"),
    ("on-accent", "seq-3"),
    ("on-accent", "seq-4"),
    # Destructive buttons (shadcn --destructive-foreground on --destructive).
    ("on-accent", "danger"),
]
NON_TEXT_PAIRS = [
    ("border-strong", "surface"),
    ("focus", "surface"),
    ("focus", "bg"),
    # Chart marks are graphical objects (WCAG 1.4.11): 3:1 against the surface.
    ("viz-1", "surface"),
    ("viz-2", "surface"),
    ("viz-3", "surface"),
    ("viz-4", "surface"),
    ("viz-5", "surface"),
    ("viz-6", "surface"),
    # Heat-map: the darkest step in use (seq-3, cockpit-sections.tsx) and the
    # darkest token against the empty cell; cells also carry their value as text.
    ("seq-3", "seq-0"),
    ("seq-4", "seq-0"),
]

BLOCK = re.compile(r"(:root|\.dark)\s*\{([^}]*)\}", re.S)
DECL = re.compile(r"--qp-([a-z0-9-]+):\s*([^;]+);")


def parse(css: str) -> dict[str, dict[str, str]]:
    """Return the --qp-* declarations of the light and dark blocks."""
    themes: dict[str, dict[str, str]] = {":root": {}, ".dark": {}}
    for selector, body in BLOCK.findall(css):
        themes[selector].update(dict(DECL.findall(body)))
    return themes


def resolve(name: str, values: dict[str, str], fallback: dict[str, str]) -> str:
    """Resolve a token to a literal colour, following var() references."""
    value = values.get(name, fallback.get(name))
    if value is None:
        raise KeyError(f"token --qp-{name} is not defined")
    ref = re.fullmatch(r"var\(--qp-([a-z0-9-]+)\)", value.strip())
    return resolve(ref.group(1), values, fallback) if ref else value.strip()


def luminance(hex_colour: str) -> float:
    """Relative luminance of a #rrggbb colour."""
    h = hex_colour.lstrip("#")
    if len(h) != HEX_DIGITS:
        raise ValueError(f"expected #rrggbb, got {hex_colour}")
    channels = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    linear = [c / 12.92 if c <= SRGB_LINEAR_LIMIT else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def ratio(a: str, b: str) -> float:
    """WCAG contrast ratio of two colours."""
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def main() -> int:
    """Check every pair in both themes and return the exit status."""
    themes = parse(TOKENS.read_text(encoding="utf-8"))
    light = themes[":root"]
    failures = 0
    for theme, values in (("light", light), ("dark", {**light, **themes[".dark"]})):
        for pairs, minimum in ((TEXT_PAIRS, TEXT_MIN), (NON_TEXT_PAIRS, NON_TEXT_MIN)):
            for fg, bg in pairs:
                r = ratio(resolve(fg, values, light), resolve(bg, values, light))
                ok = r >= minimum
                failures += not ok
                print(f"{theme:5} {fg:>14} on {bg:<15} {r:5.2f}:1  {'ok' if ok else f'FAIL (needs {minimum}:1)'}")
    print(f"{failures} failing pair(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
