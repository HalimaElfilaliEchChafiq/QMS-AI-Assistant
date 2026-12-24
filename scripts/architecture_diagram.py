"""The QualityPilot architecture diagram, drawn from data.

One 1920x1080 page: every service with its logo, labelled arrows for the
request and data paths, and the boundaries that matter (the system, the
MakerKit starter it is built on, row-level security, the local GPU). The same
page renders the README image (docs/architecture.png) and, one step at a time,
the architecture chapter of the demo video (scripts/record_demo.py).

Logos: Simple Icons (CC0-1.0) for brands, Lucide (ISC) for generic nodes, both
pinned dev dependencies of apps/e2e.

Usage: python scripts/architecture_diagram.py   (writes docs/architecture.png)
"""

from __future__ import annotations

import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODULES = ROOT / "apps" / "e2e" / "node_modules"
BRANDS = MODULES / "simple-icons"
LUCIDE = MODULES / "lucide-static" / "icons"

# Colours of the diagram itself (brand logos keep their own colours).
INK = "#18181B"
MUTED = "#52525B"
LINE = "#3F3F46"
BLUE = "#1D6FE0"
GRID = "#ECEEF1"
PAPER = "#FAFAF9"
TEAL = "#0F766E"
ORANGE = "#C2410C"
GREEN = "#15803D"
#: Brands whose official colour is too light to read on white.
DARKER = {"huggingface": "#E0A800"}

TILE = 88
COLUMNS = {0: 130, 1: 400, 2: 660, 3: 920, 4: 1180, 5: 1440, 6: 1730}
ROWS = {1: 200, 2: 520, 3: 830}


@dataclass(frozen=True)
class Node:
    """A service: logo tile, title and a monospace subtitle."""

    key: str
    column: int
    row: int
    icon: str  # "brand:<slug>" or "lucide:<name>"
    title: str
    subtitle: str

    @property
    def x(self) -> int:
        return COLUMNS[self.column]

    @property
    def y(self) -> int:
        return ROWS[self.row]


@dataclass(frozen=True)
class Edge:
    """An arrow along the given points, with a label at (lx, ly)."""

    source: str
    target: str
    points: tuple[tuple[int, int], ...]
    label: str
    lx: int
    ly: int
    style: str = "data"  # "request" (blue), "data" (grey) or "optional" (dashed grey)
    both: bool = False
    anchor: str = "middle"


@dataclass(frozen=True)
class Boundary:
    """A labelled region around a group of nodes."""

    key: str
    x: int
    y: int
    w: int
    h: int
    label: str
    colour: str
    dashed: bool = False
    label_at: str = "bottom-left"


NODES = [
    Node("engineer", 0, 1, "lucide:user", "Quality engineer", "browser · https"),
    Node("web", 1, 1, "brand:nextdotjs", "Web app", "next.js 15 · react 19"),
    Node("packages", 2, 1, "brand:typescript", "Domain packages", "llm · search · quality"),
    Node("ollama", 3, 1, "brand:ollama", "Ollama", "gemma 4 · bge-m3"),
    Node("reranker", 4, 1, "brand:fastapi", "Reranker", "bge-reranker-v2-m3"),
    Node("hf", 6, 1, "brand:huggingface", "Hugging Face", "pinned model weights"),
    Node("supabase", 1, 2, "brand:supabase", "Supabase", "auth · api · storage"),
    Node("postgres", 2, 2, "brand:postgresql", "PostgreSQL 17", "pgvector · bm25 · rrf"),
    Node("validation", 3, 2, "brand:zod", "Validation", "zod · action priority"),
    Node("parser", 4, 2, "lucide:scan-text", "PDF parser", "docling · optional"),
    Node("sharepoint", 6, 2, "lucide:share-2", "SharePoint", "optional import"),
    Node("tests", 1, 3, "brand:vitest", "Tests", "vitest · pgtap · e2e"),
    Node("eval", 2, 3, "lucide:flask-conical", "Evaluation", "gold set · metrics"),
    Node("docker", 3, 3, "brand:docker", "Docker Compose", "one command · cpu/gpu"),
    Node("ci", 4, 3, "brand:githubactions", "GitHub Actions", "lint · tests · smoke"),
    Node("cloud", 6, 3, "lucide:cloud", "Cloud LLM", "optional · off by default"),
]

EDGES = [
    Edge("engineer", "web", ((180, 244), (350, 244)), "asks", 265, 228, "request", both=True),
    Edge("web", "packages", ((450, 244), (610, 244)), "in process", 530, 228, "request"),
    Edge("packages", "ollama", ((710, 244), (870, 244)), "chat · embed", 790, 228, "request"),
    Edge(
        "packages",
        "reranker",
        ((660, 194), (660, 128), (1180, 128), (1180, 194)),
        "top 30 passages",
        920,
        116,
        "request",
    ),
    Edge("web", "supabase", ((400, 404), (400, 514)), "as the user", 388, 465, "request", anchor="end"),
    Edge("supabase", "postgres", ((450, 564), (610, 564)), "user role", 530, 548),
    Edge("packages", "postgres", ((660, 404), (660, 514)), "search", 672, 436, anchor="start"),
    Edge("ollama", "validation", ((920, 404), (920, 514)), "json drafts", 932, 440, anchor="start"),
    Edge("validation", "postgres", ((870, 564), (710, 564)), "saves", 752, 548),
    Edge("hf", "reranker", ((1680, 244), (1230, 244)), "weights", 1455, 228),
    Edge("sharepoint", "parser", ((1680, 564), (1230, 564)), "documents", 1455, 548),
    Edge(
        "parser",
        "packages",
        ((1180, 514), (1180, 460), (705, 460), (705, 404)),
        "markdown · tables",
        1090,
        482,
    ),
    Edge(
        "packages",
        "cloud",
        ((800, 244), (800, 772), (1730, 772), (1730, 824)),
        "or a cloud provider · off by default",
        1250,
        760,
        "optional",
    ),
    Edge("eval", "postgres", ((660, 824), (660, 730)), "separate eval db", 672, 790, "optional", anchor="start"),
]

BOUNDARIES = [
    Boundary("system", 270, 80, 1330, 966, "QualityPilot", BLUE, label_at="top-left"),
    Boundary("makerkit", 290, 166, 220, 560, "MakerKit starter", TEAL, dashed=True),
    Boundary("rls", 552, 488, 216, 238, "Row-level security", ORANGE),
    Boundary("gpu", 812, 166, 476, 232, "Local GPU · RTX 5060 8 GB", GREEN, label_at="bottom-right"),
]

#: The video's architecture chapter: one step per sentence, each adding nodes
#: and boundaries. An arrow appears once both of its ends are shown.
STEPS: list[tuple[list[str], list[str], str]] = [
    (
        ["engineer", "web", "supabase"],
        ["system", "makerkit"],
        "It is built on MakerKit's open-source Next.js and Supabase starter,"
        " with React 19, Tailwind and shadcn components.",
    ),
    (
        ["packages", "validation"],
        [],
        "TypeScript packages hold the logic: model providers, chunking and search,"
        " and the PFMEA, audit and 8D rules, checked with Zod.",
    ),
    (
        ["postgres"],
        ["rls"],
        "Supabase Postgres fuses pgvector and BM25 search, and row-level security filters every query by clearance.",
    ),
    (
        ["ollama", "reranker", "hf"],
        ["gpu"],
        "Ollama runs Gemma 4 and BGE-M3 on the local GPU, and a FastAPI cross-encoder reranks the passages.",
    ),
    (
        ["parser", "sharepoint", "cloud"],
        [],
        "Docling reads PDFs with their tables; SharePoint import and a cloud model are optional.",
    ),
    (
        ["tests", "eval", "docker", "ci"],
        [],
        "Docker Compose starts everything with one command, and GitHub Actions runs the tests on every push.",
    ),
]


def _require_icons() -> None:
    if not BRANDS.is_dir() or not LUCIDE.is_dir():
        sys.exit("Icon packages missing: run `pnpm install` at the repository root first.")


def _brand_colours() -> dict[str, str]:
    data = json.loads((BRANDS / "data" / "simple-icons.json").read_text(encoding="utf-8"))
    items = data if isinstance(data, list) else data["icons"]
    colours = {}
    for item in items:
        slug = item.get("slug") or re.sub(r"[^a-z0-9]", "", item["title"].lower().replace(".", "dot"))
        colours[slug] = "#" + item["hex"]
    return colours


def icon_svg(spec: str, colour: str | None = None) -> str:
    """Inline SVG for "brand:<slug>" (official colour) or "lucide:<name>" (stroke in `colour`)."""
    _require_icons()
    kind, name = spec.split(":", 1)
    if kind == "brand":
        source = (BRANDS / "icons" / f"{name}.svg").read_text(encoding="utf-8")
        path = re.search(r'<path d="([^"]+)"', source)
        if path is None:
            sys.exit(f"Unexpected Simple Icons file for {name}.")
        fill = colour or DARKER.get(name) or _brand_colours().get(name, INK)
        return f'<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="{fill}" d="{path.group(1)}"/></svg>'
    source = (LUCIDE / f"{name}.svg").read_text(encoding="utf-8")
    body = source[source.index("<svg") :]
    return body.replace('stroke="currentColor"', f'stroke="{colour or MUTED}"', 1)


DIAGRAM_CSS = f"""
.diagram {{ position: relative; width: 1920px; height: 1080px; background-color: {PAPER};
  background-image: linear-gradient({GRID} 1px, transparent 1px), linear-gradient(90deg, {GRID} 1px, transparent 1px);
  background-size: 40px 40px; font-family: Inter, sans-serif; color: {INK}; overflow: hidden; }}
.diagram svg.wires {{ position: absolute; inset: 0; }}
.diagram .node {{ position: absolute; width: 260px; margin-left: -130px; text-align: center; transition: none; }}
.diagram .tile {{ width: {TILE}px; height: {TILE}px; margin: 0 auto; border-radius: 18px; background: #FFFFFF;
  border: 1px solid #D4D4D8; box-shadow: 0 1px 2px rgba(24,24,27,0.06), 0 4px 12px rgba(24,24,27,0.05);
  display: flex; align-items: center; justify-content: center; }}
.diagram .tile svg {{ width: 46px; height: 46px; }}
.diagram .node.current .tile {{ border-color: {BLUE}; box-shadow: 0 0 0 4px rgba(29,111,224,0.16); }}
.diagram .title {{ margin-top: 14px; font-size: 22px; font-weight: 600; letter-spacing: -0.01em; }}
.diagram .sub {{ margin-top: 6px; font-family: 'JetBrains Mono', Consolas, monospace; font-size: 14px;
  color: {MUTED}; }}
.diagram .ghost {{ opacity: 0.09; }}
.diagram .boundary {{ position: absolute; border-radius: 22px; border: 2px solid; }}
.diagram .boundary.dashed {{ border-style: dashed; }}
.diagram .boundary span {{ position: absolute; font-size: 16px; white-space: nowrap; font-weight: 600;
  display: flex; gap: 8px; align-items: center; }}
.diagram .edge-label {{ font-family: 'JetBrains Mono', Consolas, monospace; font-size: 16px; }}
"""


def _boundary(b: Boundary, shown: bool) -> str:
    fill = {"system": "rgba(29,111,224,0.035)", "rls": "rgba(194,65,12,0.05)", "gpu": "rgba(21,128,61,0.05)"}.get(
        b.key, "rgba(15,118,110,0.04)"
    )
    place = {
        "top-left": "top: 16px; left: 22px; font-size: 20px;",
        "bottom-left": "bottom: 10px; left: 16px;",
        "bottom-right": "bottom: 10px; right: 16px;",
    }[b.label_at]
    icon = {"rls": "lucide:shield", "gpu": "lucide:cpu", "makerkit": "lucide:layers"}.get(b.key)
    mark = icon_svg(icon, b.colour).replace("<svg", '<svg width="18" height="18"', 1) if icon else ""
    return (
        f"<div class='boundary{' dashed' if b.dashed else ''}{'' if shown else ' ghost'}' "
        f"style='left:{b.x}px;top:{b.y}px;width:{b.w}px;height:{b.h}px;border-color:{b.colour};background:{fill}'>"
        f"<span style='{place}color:{b.colour}'>{mark}{html.escape(b.label)}</span></div>"
    )


def _edge(e: Edge, shown: bool) -> str:
    colour = BLUE if e.style == "request" else LINE
    dash = " stroke-dasharray='7 7'" if e.style == "optional" else ""
    marker = "blue" if e.style == "request" else "grey"
    start = f" marker-start='url(#{marker})'" if e.both else ""
    points = " ".join(f"{x},{y}" for x, y in e.points)
    opacity = "1" if shown else "0.08"
    label_colour = BLUE if e.style == "request" else MUTED
    # A paper-coloured outline keeps the label readable where it sits on a line.
    return (
        f"<g opacity='{opacity}'><polyline points='{points}' fill='none' stroke='{colour}' stroke-width='2.5'"
        f" stroke-linejoin='round'{dash} marker-end='url(#{marker})'{start}/>"
        f"<text x='{e.lx}' y='{e.ly}' text-anchor='{e.anchor}' class='edge-label' fill='{label_colour}'"
        f" stroke='{PAPER}' stroke-width='6' paint-order='stroke'>{html.escape(e.label)}</text></g>"
    )


def diagram_body(step: int | None = None) -> str:
    """The diagram as HTML. `step` (1-based) shows the build-up; None shows everything."""
    if step is None:
        nodes = {n.key for n in NODES}
        boundaries = {b.key for b in BOUNDARIES}
        current: set[str] = set()
    else:
        nodes, boundaries = set(), set()
        for keys, regions, _ in STEPS[:step]:
            nodes.update(keys)
            boundaries.update(regions)
        current = set(STEPS[step - 1][0])
    markers = "".join(
        f"<marker id='{name}' viewBox='0 0 10 10' refX='8' refY='5' markerWidth='7' markerHeight='7'"
        f" orient='auto-start-reverse'><path d='M0,0 L10,5 L0,10 z' fill='{colour}'/></marker>"
        for name, colour in (("blue", BLUE), ("grey", LINE))
    )
    wires = "".join(_edge(e, e.source in nodes and e.target in nodes) for e in EDGES)
    regions = "".join(_boundary(b, b.key in boundaries) for b in BOUNDARIES)
    tiles = "".join(
        f"<div class='node{' current' if n.key in current else ''}{'' if n.key in nodes else ' ghost'}'"
        f" style='left:{n.x}px;top:{n.y}px'><div class='tile'>{icon_svg(n.icon)}</div>"
        f"<div class='title'>{html.escape(n.title)}</div><div class='sub'>{html.escape(n.subtitle)}</div></div>"
        for n in NODES
    )
    return (
        f"<div class='diagram'>{regions}<svg class='wires' width='1920' height='1080'><defs>{markers}</defs>"
        f"{wires}</svg>{tiles}</div>"
    )


def font_faces(fonts: Path) -> str:
    """@font-face rules for Inter and JetBrains Mono from the downloaded font folder."""
    faces = [
        ("Inter", 400, "Inter-Regular.ttf"),
        ("Inter", 500, "Inter-Medium.ttf"),
        ("Inter", 600, "Inter-SemiBold.ttf"),
        ("JetBrains Mono", 400, "JetBrainsMono-Regular.ttf"),
        ("JetBrains Mono", 500, "JetBrainsMono-Medium.ttf"),
    ]
    return "".join(
        f"@font-face {{ font-family: '{family}'; font-weight: {weight}; src: url('{(fonts / file).as_uri()}'); }}"
        for family, weight, file in faces
    )


def page(body: str, fonts: Path, extra_css: str = "") -> str:
    """A full HTML document holding the diagram (or any card that uses its styles)."""
    return (
        "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><style>"
        f"{font_faces(fonts)}* {{ box-sizing: border-box; margin: 0; }} html, body {{ width: 1920px; height: 1080px; }}"
        f"{DIAGRAM_CSS}{extra_css}</style></head><body>{body}</body></html>"
    )


def main() -> None:
    """Render docs/architecture.png at 1.5x through the Playwright card renderer."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from record_demo import FONTS, pnpm, stage_fonts  # noqa: PLC0415

    stage_fonts()
    with tempfile.TemporaryDirectory() as tmp:
        cards = Path(tmp) / "cards"
        cards.mkdir()
        (cards / "architecture@1.5x.html").write_text(page(diagram_body(), FONTS), encoding="utf-8")
        env = {**os.environ, "DEMO_OUT": tmp}
        command = [pnpm(), "--filter", "web-e2e", "exec", "playwright", "test", "-c", "recording", "cards.record.ts"]
        subprocess.run(command, cwd=ROOT, env=env, check=True)
        target = ROOT / "docs" / "architecture.png"
        shutil.copyfile(cards / "architecture@1.5x.png", target)
    print(f"Wrote {target.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    main()
