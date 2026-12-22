"""Render the QualityPilot favicons from the logo mark.

The mark is the one drawn in apps/web/components/app-logo.tsx: a rounded
square in the accent colour with a gauge ring and a needle. Colours are read
from apps/web/styles/tokens.css so the icons follow the design tokens.

Usage: python scripts/make_favicons.py
"""

from __future__ import annotations

import re
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
TOKENS = ROOT / "apps/web/styles/tokens.css"
OUT = ROOT / "apps/web/public/images/favicon"
SUPERSAMPLE = 8
PNG_SIZES = {
    "favicon-16x16.png": 16,
    "favicon-32x32.png": 32,
    "apple-touch-icon.png": 180,
    "android-chrome-192x192.png": 192,
    "android-chrome-512x512.png": 512,
}
ICO_SIZES = [(16, 16), (32, 32), (48, 48)]


def light_token(name: str) -> str:
    """Return the light-theme value of a --qp-* colour token."""
    light_block = TOKENS.read_text(encoding="utf-8").split(".dark")[0]
    match = re.search(rf"--qp-{name}:\s*(#[0-9a-fA-F]{{6}})", light_block)
    if match is None:
        raise SystemExit(f"Token --qp-{name} not found as a hex value in {TOKENS}")
    return match.group(1)


def render(size: int, accent: str, on_accent: str) -> Image.Image:
    """Draw the 24-unit mark at `size` pixels, supersampled for clean edges."""
    big = size * SUPERSAMPLE
    unit = big / 24
    image = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle([0, 0, big - 1, big - 1], radius=6 * unit, fill=accent)
    stroke = round(2 * unit)
    draw.ellipse([6 * unit, 6 * unit, 18 * unit, 18 * unit], outline=on_accent, width=stroke)
    draw.line([12 * unit, 12 * unit, 17.5 * unit, 17.5 * unit], fill=on_accent, width=stroke)
    cap = stroke / 2
    draw.ellipse([17.5 * unit - cap, 17.5 * unit - cap, 17.5 * unit + cap, 17.5 * unit + cap], fill=on_accent)
    return image.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    accent, on_accent = light_token("accent"), light_token("on-accent")
    for name, size in PNG_SIZES.items():
        render(size, accent, on_accent).save(OUT / name)
    render(256, accent, on_accent).save(OUT / "favicon.ico", sizes=ICO_SIZES)
    print(f"Wrote {len(PNG_SIZES) + 1} icons to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
