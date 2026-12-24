"""Record and assemble the demo video in one command.

    python scripts/record_demo.py                 # every stage
    python scripts/record_demo.py --stage assemble  # one stage: models, warm, record,
                                                    # cards, tts, assemble, verify

Needs the local Supabase stack with the demo seed, the production web server
(RECORD_BASE_URL, default http://localhost:3101), Ollama with the application
models, the reranker (RERANK_URL, default http://127.0.0.1:8090), ffmpeg, uv
and the Playwright browser of apps/e2e. Everything is written outside the
repository: working files (scene videos, cards, narration) to DEMO_OUT, and
the deliverables (video, captions, thumbnail, previews, storyboard and the
verification summary) to DEMO_FINAL, by default DEMO_OUT/final.

The storyboard below is the single source of the narration and captions;
script.md is generated from it with the real timestamps. Numbers on
the proof and end cards are read from reports/ when the cards are rendered.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import itertools
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
import zipfile
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

import architecture_diagram as diagram
from provenance import provenance

ROOT = Path(__file__).resolve().parent.parent
LOCAL = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".cache")) / "qualitypilot"
OUT = Path(os.environ.get("DEMO_OUT", LOCAL / "demo"))
DOCS = Path(os.environ.get("DEMO_FINAL", OUT / "final"))
FONTS = LOCAL / "fonts"
KOKORO = LOCAL / "kokoro"
BASE_URL = os.environ.get("RECORD_BASE_URL", "http://localhost:3101")
RERANK_URL = os.environ.get("RERANK_URL", "http://127.0.0.1:8090")
OLLAMA = "http://127.0.0.1:11434"
CHAT_MODEL = "qualitypilot/gemma4-e4b-text"
EMBED_MODEL = "bge-m3"
REPO_URL = "github.com/HalimaElfilaliEchChafiq/QMS-AI-Assistant"
AUTHOR = "Halima Elfilali Ech-Chafiq"

KOKORO_RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1"
KOKORO_FILES = {
    "kokoro-v1.0.onnx": "beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}
INTER_RELEASE = "https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip"
#: The three weights used, with their SHA-256 (extracted from the v4.1 release).
INTER_FILES = {
    "Inter-Regular.ttf": "40d692fce188e4471e2b3cba937be967878f631ad3ebbbdcd587687c7ebe0c82",
    "Inter-Medium.ttf": "97ad806f526e41546d46365bb3a393145f75b7b1568913db74549ad8b8dba872",
    "Inter-SemiBold.ttf": "78a843fade9d4612a5567302fb595b56976eb5fcebf4fea5a5912d638bafcde3",
}
MONO_RELEASE = "https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip"
#: Monospace labels of the architecture diagram (SIL Open Font License), with their SHA-256.
MONO_FILES = {
    "JetBrainsMono-Regular.ttf": "a0bf60ef0f83c5ed4d7a75d45838548b1f6873372dfac88f71804491898d138f",
    "JetBrainsMono-Medium.ttf": "31c92d01a8a08528b718a43addf0ad3df0af2ca4b7b3290a452f70f358e14d3d",
}

FPS = 30
#: A model wait is shown for this long, sped up, with a label giving the real time.
WAIT_SHOWN_S = 3.0
# Smallest speed-up worth labelling; shorter waits play in real time.
MIN_SPEEDUP = 1.25
#: Silence before the first sentence of a scene and between sentences.
LEAD_S = 0.5
GAP_S = 0.35
#: Hold after the last sentence before the cut.
TAIL_S = 0.8
MAX_CAPTION_WORDS = 12
MAX_DURATION_S = 180
MAX_SIZE_MB = 60
PREVIEW_S = 8


@dataclass
class Scene:
    """One chapter of the video: a card (or a sequence of cards) or a live recording."""

    name: str
    sentences: list[str]
    cards: list[str] = field(default_factory=list)
    live: bool = False
    #: Minimum on-screen time for card scenes.
    min_s: float = 0.0


STORYBOARD = [
    Scene(
        "title",
        ["QualityPilot is a quality-engineering copilot for automotive suppliers."],
        cards=["title"],
        min_s=4.0,
    ),
    Scene(
        "problem",
        [
            "Quality engineers spend days on PFMEAs and audit preparation.",
            "Generic chatbots answer confidently and invent clause numbers.",
        ],
        cards=["problem"],
    ),
    Scene(
        "architecture",
        [sentence for _, _, sentence in diagram.STEPS],
        cards=[f"arch-{step}" for step in range(1, len(diagram.STEPS) + 1)],
    ),
    Scene(
        "cockpit",
        [
            "The quality cockpit opens on what needs attention.",
            "Open actions by Action Priority, audit coverage by clause and process, and documents due for review.",
        ],
        live=True,
    ),
    Scene(
        "chat",
        [
            "Ask a question in plain words.",
            "Retrieval finds the clauses in the plant's own procedures, and the answer streams in.",
            "Every statement cites its source, and hovering a citation shows the exact passage.",
            "When the documents do not hold the answer, it says so instead of guessing.",
        ],
        live=True,
    ),
    Scene(
        "pfmea",
        [
            "For a PFMEA, describe the process steps and the concerns.",
            "The local model drafts failure modes, causes, controls and ratings, and every row is validated.",
            "The Action Priority is never left to the model.",
            "Code computes it from severity, occurrence and detection, following the AIAG-VDA 2019 logic.",
            "Change a rating, and the priority follows. Export gives the PFMEA layout in Excel.",
        ],
        live=True,
    ),
    Scene(
        "audit",
        [
            "The audit planner builds a twelve-month programme.",
            "Every clause is covered, and no auditor audits their own department.",
        ],
        live=True,
    ),
    Scene(
        "proof",
        [
            "Every number here comes from a script in the repository.",
            "Retrieval, abstention, leakage attacks, and Action Priority checked on all one thousand rating combinations.",
        ],
        cards=["proof"],
    ),
    Scene(
        "end",
        ["QualityPilot. Grounded answers, validated deliverables."],
        cards=["end"],
        min_s=4.0,
    ),
]


def run(command: list[str], cwd: Path | None = None, env: dict[str, str] | None = None) -> None:
    """Run a command and stop the script with its output if it fails."""
    result = subprocess.run(command, cwd=cwd, env=env, check=False)
    if result.returncode != 0:
        sys.exit(f"Command failed ({result.returncode}): {' '.join(command)}")


def pnpm() -> str:
    """The pnpm executable (pnpm.cmd on Windows)."""
    found = shutil.which("pnpm")
    if not found:
        sys.exit("pnpm is not on PATH.")
    return found


def post_json(url: str, body: dict) -> dict:
    """POST JSON and return the decoded answer."""
    request = urllib.request.Request(  # noqa: S310 - fixed local or pinned release URL
        url,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=600) as response:  # noqa: S310 - fixed local or pinned release URL
        return json.loads(response.read() or b"{}")


def sha256(path: Path) -> str:
    """Hex SHA-256 of a file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


# --- stage: models ---------------------------------------------------------


def stage_models() -> None:
    """Download the narration model and the fonts once, outside the repository."""
    KOKORO.mkdir(parents=True, exist_ok=True)
    for name, expected in KOKORO_FILES.items():
        target = KOKORO / name
        if not target.exists():
            print(f"Downloading {name}")
            urllib.request.urlretrieve(f"{KOKORO_RELEASE}/{name}", target)  # noqa: S310 - fixed local or pinned release URL
        if sha256(target) != expected:
            sys.exit(f"{target} does not match its pinned SHA-256; delete it and run again.")
    stage_fonts()


def _fetch_fonts(release: str, files: dict[str, str], folder: str, licence: tuple[str, str]) -> None:
    """Extract the pinned font files of one release archive into FONTS and check their SHA-256."""
    if not all((FONTS / f).exists() for f in files):
        archive = FONTS / "fonts.zip"
        urllib.request.urlretrieve(release, archive)  # noqa: S310 - pinned release URL
        with zipfile.ZipFile(archive) as zf:
            for name in files:
                (FONTS / name).write_bytes(zf.read(f"{folder}/{name}"))
            (FONTS / licence[1]).write_bytes(zf.read(licence[0]))
        archive.unlink()
    for name, expected in files.items():
        if sha256(FONTS / name) != expected:
            sys.exit(f"{FONTS / name} does not match its pinned SHA-256; delete it and run again.")


def stage_fonts() -> None:
    """Download Inter (text) and JetBrains Mono (diagram labels) once, outside the repository."""
    FONTS.mkdir(parents=True, exist_ok=True)
    _fetch_fonts(INTER_RELEASE, INTER_FILES, "extras/ttf", ("LICENSE.txt", "LICENSE.txt"))
    _fetch_fonts(MONO_RELEASE, MONO_FILES, "fonts/ttf", ("OFL.txt", "JetBrainsMono-OFL.txt"))


# --- stage: warm -----------------------------------------------------------


def stage_warm() -> None:
    """Load every model before recording, so the video shows no cold start."""
    print("Warming up the chat model, the embedder and the reranker")
    post_json(
        f"{OLLAMA}/api/generate",
        {
            "model": CHAT_MODEL,
            "prompt": "Ready?",
            "stream": False,
            "think": False,
            "options": {"num_predict": 4},
        },
    )
    post_json(
        f"{OLLAMA}/api/embed",
        {"model": EMBED_MODEL, "input": ["warm up"], "options": {"num_gpu": 0}},
    )
    post_json(
        f"{RERANK_URL}/rerank",
        {"query": "warm up", "documents": ["one passage", "another passage"]},
    )


# --- stage: record ---------------------------------------------------------


def stage_record() -> None:
    """Drive the app through the live scenes, sampling GPU memory for the VRAM budget check."""
    OUT.mkdir(parents=True, exist_ok=True)
    started = datetime.now(UTC).isoformat()
    env = {**os.environ, "DEMO_OUT": str(OUT), "RECORD_BASE_URL": BASE_URL}
    try:
        run(
            [
                sys.executable,
                str(ROOT / "scripts" / "vram_record.py"),
                "--out",
                str(ROOT / "reports" / "vram" / "recording.json"),
                "--",
                pnpm(),
                "--filter",
                "web-e2e",
                "exec",
                "playwright",
                "test",
                "-c",
                "recording",
                "demo.record.ts",
            ],
            env=env,
        )
    finally:
        # A failed attempt must not leave its PFMEA or conversation in the
        # seed, or the next recording shows them. A cleanup failure is
        # reported but must not hide the recording's own error.
        try:
            remove_recorded_records(started)
        except (OSError, SystemExit) as error:
            print(f"Could not remove the recorded records: {error}", file=sys.stderr)


def remove_recorded_records(since: str) -> None:
    """Delete the PFMEA and chat session the recording created (local stack, service role)."""
    env = read_env(ROOT / "apps" / "web" / ".env.local")
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321")
    if not re.match(r"^http://(127\.0\.0\.1|localhost):\d+$", url):
        sys.exit(f"Refusing to delete records on a non-local Supabase ({url}).")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    since_q = urllib.parse.quote(since)
    targets = [
        f"pfmea_reports?process=eq.{urllib.parse.quote('Bracket machining: saw, drill, deburr, inspect')}",
        f"chat_sessions?title=like.{urllib.parse.quote('What does our procedure require*')}",
    ]
    for target in targets:
        request = urllib.request.Request(  # noqa: S310 - fixed local or pinned release URL
            f"{url}/rest/v1/{target}&created_at=gte.{since_q}",
            method="DELETE",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
        )
        with urllib.request.urlopen(request, timeout=30):  # noqa: S310 - fixed local or pinned release URL
            pass


def read_env(path: Path) -> dict[str, str]:
    """KEY=value pairs of an env file; the last occurrence wins."""
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"')
    return values


# --- stage: cards ----------------------------------------------------------


def report(path: str) -> dict:
    """A JSON report under reports/."""
    return json.loads((ROOT / "reports" / path).read_text(encoding="utf-8"))


def metrics() -> dict[str, str]:
    """The numbers shown on the proof and end cards, from the committed reports."""
    final = report("eval/retrieval-final.json")["run"]["modes"]
    baseline = report("eval/retrieval-baseline.json")["run"]["modes"]["legacy"]["summary"]
    abstention = report("eval/abstention-final.json")
    leakage = report("eval/leakage.json")["run"]
    tests = report("tests.json")
    pgtap = tests["suites"]["pgtap"]
    return {
        "recall_before": f"{baseline['recall']['@5']['mean']:.3f}",
        "recall_after": f"{final['rerank']['summary']['recall']['@5']['mean']:.3f}",
        "questions": str(final["rerank"]["summary"]["questions"]),
        "abstention_before": f"{abstention['legacy']['accuracy']['mean']:.3f}",
        "abstention_after": f"{abstention['calibrated']['accuracy']['mean']:.3f}",
        "leak_calls": f"{leakage['totalCalls']:,}",
        "leaked_rows": str(leakage["totalLeakedRows"]),
        "pgtap": str(pgtap["passed"]),
        "unit_tests": f"{tests['unitTests']:,}",
    }


#: Product mark (the app's logo): a blue tile with a magnifier-like Q.
LOGO = (
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#1D6FE0"/>'
    '<circle cx="12" cy="12" r="6" fill="none" stroke-width="2" stroke="#FFFFFF"/>'
    '<path d="M12 12 L17.5 17.5" stroke-width="2" stroke-linecap="round" stroke="#FFFFFF"/></svg>'
)

#: The stack shown as a logo strip on the title, end and thumbnail cards.
STACK = [
    ("brand:nextdotjs", "Next.js"),
    ("brand:react", "React"),
    ("brand:supabase", "Supabase"),
    ("brand:postgresql", "PostgreSQL"),
    ("brand:ollama", "Ollama"),
    ("brand:huggingface", "Hugging Face"),
    ("brand:fastapi", "FastAPI"),
    ("brand:pytorch", "PyTorch"),
    ("brand:typescript", "TypeScript"),
    ("brand:tailwindcss", "Tailwind"),
    ("brand:zod", "Zod"),
    ("brand:docker", "Docker"),
]

CARD_CSS = f"""
.card {{ position: relative; width: 1920px; height: 1080px; padding: 0 150px 150px; display: flex;
  flex-direction: column; justify-content: center; align-items: flex-start; background-color: {diagram.PAPER};
  background-image: linear-gradient({diagram.GRID} 1px, transparent 1px), linear-gradient(90deg, {diagram.GRID} 1px, transparent 1px);
  background-size: 40px 40px; font-family: Inter, sans-serif; color: {diagram.INK}; overflow: hidden; }}
.card td, .card .num {{ font-variant-numeric: tabular-nums; }}
.mark {{ display: flex; align-items: center; gap: 20px; font-size: 46px; font-weight: 600; letter-spacing: -0.01em; }}
.mark svg {{ width: 68px; height: 68px; }}
.eyebrow {{ display: inline-block; font-family: 'JetBrains Mono', monospace; font-size: 24px; font-weight: 500; color: {diagram.BLUE};
  background: rgba(29,111,224,0.08); border: 1px solid rgba(29,111,224,0.25); border-radius: 999px; padding: 8px 20px; }}
h1 {{ font-size: 88px; font-weight: 600; letter-spacing: -0.025em; line-height: 1.06; max-width: 1450px; margin-top: 30px; }}
h1 em {{ font-style: normal; color: {diagram.BLUE}; }}
.lede {{ margin-top: 30px; font-size: 36px; line-height: 1.45; color: {diagram.MUTED}; max-width: 1300px; }}
.strip {{ display: flex; flex-wrap: wrap; gap: 20px; margin-top: 70px; max-width: 1620px; }}
.chip {{ display: flex; align-items: center; gap: 12px; background: #FFFFFF; border: 1px solid #D4D4D8; border-radius: 14px;
  padding: 14px 22px 14px 16px; font-size: 27px; font-weight: 500; box-shadow: 0 1px 2px rgba(24,24,27,0.06); }}
.chip svg {{ width: 36px; height: 36px; }}
.panels {{ display: grid; grid-template-columns: 1fr 1fr; gap: 44px; margin-top: 60px; width: 100%; }}
.panel {{ background: #FFFFFF; border: 1px solid #D4D4D8; border-radius: 20px; overflow: hidden;
  box-shadow: 0 1px 2px rgba(24,24,27,0.06), 0 8px 24px rgba(24,24,27,0.05); }}
.panel h2 {{ font-size: 32px; font-weight: 600; padding: 26px 36px; display: flex; gap: 12px; align-items: center; }}
.panel.before h2 {{ background: #FEF2F2; color: #B91C1C; }}
.panel.after h2 {{ background: #EFF6FF; color: {diagram.BLUE}; }}
.panel ul {{ list-style: none; padding: 12px 36px 26px; margin: 0; }}
.panel li {{ display: flex; gap: 16px; align-items: flex-start; font-size: 33px; line-height: 1.35; padding: 22px 0;
  border-bottom: 1px solid #F1F1F3; }}
.panel li:last-child {{ border-bottom: 0; }}
.panel li svg, .panel h2 svg {{ width: 36px; height: 36px; flex: none; margin-top: 3px; }}
.metrics {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 32px; margin-top: 50px; width: 100%; }}
.metric {{ background: #FFFFFF; border: 1px solid #D4D4D8; border-radius: 20px; padding: 30px 36px 28px; border-top-width: 7px;
  box-shadow: 0 1px 2px rgba(24,24,27,0.06), 0 8px 24px rgba(24,24,27,0.04); }}
.metric .what {{ font-size: 27px; font-weight: 600; }}
.metric .num {{ font-size: 80px; font-weight: 600; letter-spacing: -0.02em; margin-top: 12px; line-height: 1; }}
.metric .was {{ margin-top: 14px; font-size: 24px; color: {diagram.MUTED}; }}
.metric .was s {{ color: #A1A1AA; }}
.metric .how {{ margin-top: 14px; font-family: 'JetBrains Mono', monospace; font-size: 18px; color: {diagram.MUTED}; line-height: 1.45; }}
.foot {{ margin-top: 30px; font-family: 'JetBrains Mono', monospace; font-size: 21px; color: {diagram.MUTED}; }}
.ap {{ display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 10px;
  font-size: 24px; font-weight: 600; margin-right: 10px; }}
.ap.h {{ background: #FEE2E2; color: #B91C1C; }} .ap.m {{ background: #FEF3C7; color: #B45309; }} .ap.l {{ background: #DCFCE7; color: #15803D; }}
.repo {{ font-family: 'JetBrains Mono', monospace; font-size: 34px; margin-top: 60px; }}
.author {{ font-size: 30px; color: {diagram.MUTED}; margin-top: 12px; }}
"""


def _chip(spec: str, name: str) -> str:
    return f"<div class='chip'>{diagram.icon_svg(spec)}{html.escape(name)}</div>"


def _li(icon: str, colour: str, text: str) -> str:
    return f"<li>{diagram.icon_svg(icon, colour)}<span>{html.escape(text)}</span></li>"


def _tile(colour: str, what: str, value: str, before: str, how: str) -> str:
    return (
        f"<div class='metric' style='border-top-color:{colour}'><div class='what'>{html.escape(what)}</div>"
        f"<div class='num' style='color:{colour}'>{html.escape(value)}</div>"
        f"<div class='was'>before: <s>{html.escape(before)}</s></div><div class='how'>{html.escape(how)}</div></div>"
    )


def card_bodies(m: dict[str, str]) -> dict[str, str]:
    """HTML body of every card, keyed by card name."""
    strip = "".join(_chip(spec, name) for spec, name in STACK)
    red, green = "#DC2626", "#16A34A"
    bodies = {
        "title": (
            f"<div class='card'><div class='mark'>{LOGO}QualityPilot</div>"
            "<h1 style='margin-top:60px'>Cited answers from your QMS documents, and PFMEAs with "
            "<em>Action Priority computed by code</em>.</h1>"
            "<p class='lede'>A quality-engineering copilot for ISO 9001 and IATF 16949 plants, running on one laptop.</p>"
            f"<div class='strip'>{strip}</div></div>"
        ),
        "problem": (
            "<div class='card'><span class='eyebrow'>the problem</span>"
            "<h1>Days of work per PFMEA, and chatbots that invent clauses.</h1>"
            "<div class='panels'>"
            f"<div class='panel before'><h2>{diagram.icon_svg('lucide:clock', '#B91C1C')}Today</h2><ul>"
            + _li("lucide:circle-x", red, "A PFMEA takes days of workshop time")
            + _li("lucide:circle-x", red, "Audit programmes live in spreadsheets")
            + _li("lucide:circle-x", red, "Generic chatbots answer with invented clause numbers")
            + f"</ul></div><div class='panel after'><h2>{diagram.icon_svg('lucide:shield-check', diagram.BLUE)}"
            "With QualityPilot</h2><ul>"
            + _li("lucide:circle-check", green, "PFMEA rows drafted, validated, Action Priority by code")
            + _li("lucide:circle-check", green, "Audit programme with clause coverage and independence")
            + _li("lucide:circle-check", green, "Answers cite the clause and passage, or say they cannot")
            + "</ul></div></div></div>"
        ),
        "proof": (
            "<div class='card'><span class='eyebrow'>measured, not claimed</span>"
            "<h1 style='font-size:68px'>Before and after, from saved reports</h1><div class='metrics'>"
            + _tile(
                diagram.BLUE,
                "Retrieval recall at 5",
                m["recall_after"],
                m["recall_before"],
                f"{m['questions']} gold questions, hybrid search + reranker",
            )
            + _tile(
                diagram.TEAL,
                "Abstention accuracy",
                m["abstention_after"],
                m["abstention_before"],
                "calibrated answer-or-abstain decision",
            )
            + _tile(
                diagram.GREEN,
                "Restricted rows leaked",
                m["leaked_rows"],
                "not measured",
                f"{m['leak_calls']} adversarial search calls",
            )
            + _tile(
                diagram.ORANGE,
                "Privilege escalation",
                "blocked",
                "possible",
                f"{m['pgtap']} pgTAP database tests",
            )
            + _tile(
                "#7C3AED",
                "Action Priority",
                "1,000/1,000",
                "written by the model",
                "every S, O, D combination tested",
            )
            + _tile(
                diagram.INK,
                "Unit tests",
                m["unit_tests"],
                "18",
                "Vitest, node:test, unittest; 0 failing",
            )
            + "</div><p class='foot'>sources: reports/ in the repository, each with its commit and command</p></div>"
        ),
        "end": (
            f"<div class='card'><div class='mark' style='font-size:64px'>{LOGO}QualityPilot</div>"
            "<p class='lede' style='font-size:34px;color:#18181B'>Grounded answers, validated deliverables.</p>"
            "<div class='metrics' style='grid-template-columns:repeat(3, 540px)'>"
            + _tile(diagram.BLUE, "Recall at 5", m["recall_after"], m["recall_before"], "gold set, with reranker")
            + _tile(diagram.GREEN, "Leaked rows", m["leaked_rows"], "not measured", f"{m['leak_calls']} attacks")
            + _tile("#7C3AED", "Action Priority", "1,000/1,000", "by the model", "all combinations tested")
            + f"</div><p class='repo'>{REPO_URL}</p><p class='author'>{AUTHOR}</p></div>"
        ),
        "thumbnail": (
            f"<div class='card' style='padding-bottom:0'><div class='mark'>{LOGO}QualityPilot</div>"
            "<h1 style='font-size:92px;max-width:1550px'>Cited QMS answers and PFMEAs with "
            "<em>Action Priority by code</em></h1>"
            "<div style='margin-top:56px;display:flex;align-items:center'>"
            "<span class='ap h'>H</span><span class='ap m'>M</span><span class='ap l'>L</span>"
            f"<div class='strip' style='margin:0 0 0 30px'>{''.join(_chip(s, n) for s, n in STACK[:6])}</div></div></div>"
        ),
    }
    for step in range(1, len(diagram.STEPS) + 1):
        bodies[f"arch-{step}"] = diagram.diagram_body(step)
    return bodies


def card_page(name: str, body: str) -> str:
    """A full card document: fonts, diagram and card styles; the thumbnail is the 1920x1080 card scaled to 1280x720."""
    extra = CARD_CSS
    if name.startswith("arch-"):
        # Scaled and anchored at the top so the burned-in captions never cover the bottom row.
        extra += "body { background: #FAFAF9; } .diagram { transform: scale(0.86); transform-origin: 50% 0; }"
    if name == "thumbnail":
        extra += "html, body { width: 1280px; height: 720px; } .card { zoom: 0.6667; }"
    return diagram.page(body, FONTS, extra)


def stage_cards() -> None:
    """Write the card pages and render them to PNG with Playwright."""
    cards = OUT / "cards"
    cards.mkdir(parents=True, exist_ok=True)
    stage_fonts()
    for name, body in card_bodies(metrics()).items():
        (cards / f"{name}.html").write_text(card_page(name, body), encoding="utf-8")
    env = {**os.environ, "DEMO_OUT": str(OUT)}
    run(
        [
            pnpm(),
            "--filter",
            "web-e2e",
            "exec",
            "playwright",
            "test",
            "-c",
            "recording",
            "cards.record.ts",
        ],
        env=env,
    )


# --- stage: tts ------------------------------------------------------------


def stage_tts() -> None:
    """Synthesise the narration, one WAV per sentence."""
    voice = OUT / "voice"
    voice.mkdir(parents=True, exist_ok=True)
    scenes = [{"scene": s.name, "sentences": s.sentences} for s in STORYBOARD]
    (voice / "scenes.json").write_text(json.dumps(scenes, indent=2), encoding="utf-8")
    run(
        [
            "uv",
            "run",
            "--no-project",
            "--python",
            "3.12",
            "--with",
            "kokoro-onnx==0.6.1",
            "--with",
            "soundfile==0.13.1",
            "python",
            "-I",
            str(ROOT / "scripts" / "demo" / "tts.py"),
            str(voice / "scenes.json"),
            str(voice),
            str(KOKORO),
        ]
    )


# --- stage: assemble -------------------------------------------------------


@dataclass
class Timed:
    """A scene with its place in the final video."""

    scene: Scene
    start: float
    duration: float
    sentence_starts: list[float]
    durations: list[float]
    wait: tuple[float, float] | None = None


def ffmpeg(*args: str, cwd: Path) -> None:
    """Run ffmpeg quietly in the working folder (fonts and captions are referenced by bare name there)."""
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], cwd=cwd)


def marks(name: str) -> dict[str, float]:
    """Timeline marks of a live scene, in seconds."""
    data = json.loads((OUT / f"{name}.json").read_text(encoding="utf-8"))
    return {m["name"]: m["ms"] / 1000 for m in data["marks"]}


def live_length(name: str) -> tuple[float, tuple[float, float] | None]:
    """On-screen length of a live scene after the model wait is compressed, and the wait itself."""
    m = marks(name)
    length = m["end"] - m["ready"]
    wait = None
    # The wait is compressed only when it is clearly longer than the time
    # shown; a shorter wait plays in real time and is not returned.
    if "wait-start" in m and "wait-end" in m and m["wait-end"] - m["wait-start"] > WAIT_SHOWN_S * MIN_SPEEDUP:
        wait = (m["wait-start"], m["wait-end"])
        length -= (wait[1] - wait[0]) - WAIT_SHOWN_S
    return length, wait


def schedule() -> list[Timed]:
    """Place every scene and sentence on the final timeline."""
    durations = json.loads((OUT / "voice" / "durations.json").read_text(encoding="utf-8"))
    timed: list[Timed] = []
    clock = 0.0
    for scene in STORYBOARD:
        spoken = durations[scene.name]
        starts, t = [], LEAD_S
        for d in spoken:
            starts.append(t)
            t += d + GAP_S
        voice_length = t - GAP_S + TAIL_S
        wait = None
        visual = scene.min_s
        if scene.live:
            visual, wait = live_length(scene.name)
        duration = round(max(voice_length, visual), 3)
        timed.append(Timed(scene, clock, duration, starts, spoken, wait))
        clock += duration
    return timed


def card_lengths(t: Timed) -> list[float]:
    """On-screen time of each card of a card scene.

    With one card per sentence, each card changes as its sentence starts (the
    first from the scene start, the last to the scene end); otherwise the scene
    is shared equally.
    """
    count = len(t.scene.cards)
    if count > 1 and count == len(t.sentence_starts):
        cuts = [0.0, *t.sentence_starts[1:], t.duration]
        return [round(b - a, 3) for a, b in itertools.pairwise(cuts)]
    return [round(t.duration / count, 3)] * count


def encode_scene(t: Timed, work: Path) -> Path:
    """One scene as a silent 1080p30 clip."""
    out = work / f"scene-{t.scene.name}.mp4"
    common = [
        "-r",
        str(FPS),
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-an",
    ]
    if not t.scene.live:
        cards = t.scene.cards
        inputs: list[str] = []
        for card, length in zip(cards, card_lengths(t), strict=True):
            inputs += [
                "-loop",
                "1",
                "-t",
                f"{length:.3f}",
                "-i",
                str(OUT / "cards" / f"{card}.png"),
            ]
        chain = "".join(f"[{i}:v]scale=1920:1080,fps={FPS},setsar=1[v{i}];" for i in range(len(cards)))
        chain += "".join(f"[v{i}]" for i in range(len(cards))) + f"concat=n={len(cards)}:v=1:a=0[out]"
        ffmpeg(
            *inputs,
            "-filter_complex",
            chain,
            "-map",
            "[out]",
            *common,
            out.name,
            cwd=work,
        )
        return out
    m = marks(t.scene.name)
    source = str(OUT / f"{t.scene.name}.webm")
    ready, end = m["ready"], m["end"]
    label = ""
    # The label states the real duration and speed-up. No colon in the text:
    # ffmpeg would read it as an option separator.
    if t.wait:
        w0, w1 = t.wait
        factor = (w1 - w0) / WAIT_SHOWN_S
        label = f"Local model generating rows, {w1 - w0:.0f} s shown {factor:.1f}x faster"
        chain = (
            f"[0:v]trim={ready}:{w0},setpts=PTS-STARTPTS[a];"
            f"[0:v]trim={w0}:{w1},setpts=(PTS-STARTPTS)/{factor:.4f},"
            f"drawtext=fontfile=Inter-Medium.ttf:text='{label}':fontsize=30:fontcolor=white:"
            f"box=1:boxcolor=black@0.72:boxborderw=18:x=(w-text_w)/2:y=48[b];"
            f"[0:v]trim={w1}:{end},setpts=PTS-STARTPTS[c];[a][b][c]concat=n=3:v=1:a=0[j];"
        )
    else:
        chain = f"[0:v]trim={ready}:{end},setpts=PTS-STARTPTS[j];"
    length, _ = live_length(t.scene.name)
    hold = max(0.0, t.duration - length)
    chain += f"[j]fps={FPS},scale=1920:1080,setsar=1,tpad=stop_mode=clone:stop_duration={hold:.3f}[out]"
    ffmpeg(
        "-i",
        source,
        "-filter_complex",
        chain,
        "-map",
        "[out]",
        "-t",
        f"{t.duration:.3f}",
        *common,
        out.name,
        cwd=work,
    )
    return out


def caption_chunks(sentence: str, start: float, duration: float) -> list[tuple[float, float, str]]:
    """Split a sentence into captions of at most MAX_CAPTION_WORDS words, timed by length."""
    words = sentence.split()
    count = -(-len(words) // MAX_CAPTION_WORDS)
    size = -(-len(words) // count)
    pieces = [" ".join(words[i : i + size]) for i in range(0, len(words), size)]
    total = sum(len(p) for p in pieces)
    out, t = [], start
    for piece in pieces:
        d = duration * len(piece) / total
        out.append((t, t + d, piece))
        t += d
    return out


def timestamp(seconds: float, sep: str = ".") -> str:
    """HH:MM:SS.mmm (VTT) or H:MM:SS.cc (ASS, with sep=',')."""
    h, rest = divmod(seconds, 3600)
    m, s = divmod(rest, 60)
    if sep == ",":
        return f"{int(h)}:{int(m):02d}:{s:05.2f}"
    return f"{int(h):02d}:{int(m):02d}:{s:06.3f}"


def captions(timed: list[Timed]) -> list[tuple[float, float, str]]:
    """Every caption of the video on the final timeline."""
    out = []
    for t in timed:
        for sentence, rel, d in zip(t.scene.sentences, t.sentence_starts, t.durations, strict=True):
            out += caption_chunks(sentence, t.start + rel, d)
    return out


def ass_colour(hex_colour: str, alpha: int = 0) -> str:
    """CSS #rrggbb to an ASS &HAABBGGRR colour."""
    r, g, b = hex_colour[1:3], hex_colour[3:5], hex_colour[5:7]
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def token(name: str) -> str:
    """A colour token from apps/web/styles/tokens.css."""
    text = (ROOT / "apps" / "web" / "styles" / "tokens.css").read_text(encoding="utf-8")
    match = re.search(rf"--{name}:\s*(#[0-9a-fA-F]{{6}})", text)
    if not match:
        sys.exit(f"Token --{name} not found")
    return match.group(1)


def write_captions(cues: list[tuple[float, float, str]], work: Path) -> None:
    """Burned-in captions (ASS, dark band in the bottom third) and the WebVTT file."""
    text, band = ass_colour(token("qp-n0")), ass_colour(token("qp-n950"), 0x50)
    ass = [
        "[Script Info]",
        "ScriptType: v4.00+",
        "PlayResX: 1920",
        "PlayResY: 1080",
        "",
        "[V4+ Styles]",
        (
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
            "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, "
            "MarginR, MarginV, Encoding"
        ),
        f"Style: Caption,Inter Medium,40,{text},{text},{band},{band},0,0,0,0,100,100,0,0,3,14,0,2,200,200,86,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    vtt = ["WEBVTT", ""]
    for i, (start, end, line) in enumerate(cues, 1):
        ass.append(f"Dialogue: 0,{timestamp(start, ',')},{timestamp(end, ',')},Caption,,0,0,0,,{line}")
        vtt += [str(i), f"{timestamp(start)} --> {timestamp(end)}", line, ""]
    (work / "captions.ass").write_text("\n".join(ass) + "\n", encoding="utf-8")
    DOCS.mkdir(parents=True, exist_ok=True)
    (DOCS / "demo.en.vtt").write_text("\n".join(vtt), encoding="utf-8", newline="\n")


def narration(timed: list[Timed], work: Path, total: float) -> Path:
    """The voice track, every sentence at its place, normalised to -16 LUFS (two passes)."""
    inputs, chain, labels = [], "", []
    index = 0
    for t in timed:
        for i, rel in enumerate(t.sentence_starts):
            inputs += ["-i", str(OUT / "voice" / f"{t.scene.name}-{i:02d}.wav")]
            delay = round((t.start + rel) * 1000)
            chain += f"[{index}:a]adelay={delay}:all=1[s{index}];"
            labels.append(f"[s{index}]")
            index += 1
    chain += "".join(labels) + f"amix=inputs={index}:normalize=0:duration=longest,apad=whole_dur={total:.3f}[mix]"
    raw = work / "voice-raw.wav"
    ffmpeg(
        *inputs,
        "-filter_complex",
        chain,
        "-map",
        "[mix]",
        "-ar",
        "48000",
        "-ac",
        "2",
        raw.name,
        cwd=work,
    )
    probe = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            raw.name,
            "-af",
            "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
            "-f",
            "null",
            "-",
        ],
        cwd=work,
        capture_output=True,
        text=True,
        check=True,
    ).stderr
    # loudnorm prints one flat JSON object; ffmpeg may log more lines after it.
    start = probe.rindex("{")
    measured = json.loads(probe[start : probe.index("}", start) + 1])
    normalised = work / "voice.wav"
    ffmpeg(
        "-i",
        raw.name,
        "-af",
        "loudnorm=I=-16:TP=-1.5:LRA=11:linear=true:"
        f"measured_I={measured['input_i']}:measured_TP={measured['input_tp']}:"
        f"measured_LRA={measured['input_lra']}:measured_thresh={measured['input_thresh']}:offset={measured['target_offset']}",
        "-ar",
        "48000",
        normalised.name,
        cwd=work,
    )
    return normalised


def stage_assemble() -> None:
    """Cut the scenes, add the voice and the captions, and write every deliverable to DOCS."""
    work = OUT / "work"
    work.mkdir(parents=True, exist_ok=True)
    for font in INTER_FILES:
        shutil.copy2(FONTS / font, work / font)
    timed = schedule()
    total = sum(t.duration for t in timed)
    if total > MAX_DURATION_S:
        sys.exit(f"The video would last {total:.1f} s, over the {MAX_DURATION_S} s limit.")
    clips = [encode_scene(t, work) for t in timed]
    (work / "clips.txt").write_text("".join(f"file '{c.name}'\n" for c in clips), encoding="utf-8")
    ffmpeg(
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        "clips.txt",
        "-c",
        "copy",
        "video.mp4",
        cwd=work,
    )
    cues = captions(timed)
    write_captions(cues, work)
    voice = narration(timed, work, total)
    final = DOCS / "demo.mp4"
    ffmpeg(
        "-i",
        "video.mp4",
        "-i",
        voice.name,
        "-vf",
        "subtitles=captions.ass:fontsdir=.",
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-preset",
        "slow",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-r",
        str(FPS),
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-movflags",
        "+faststart",
        "-shortest",
        str(final),
        cwd=work,
    )
    shutil.copy2(OUT / "cards" / "thumbnail.png", DOCS / "demo-thumbnail.png")
    pfmea = next(t for t in timed if t.scene.name == "pfmea")
    m = marks("pfmea")
    edited = m["edited"] - m["ready"] - ((pfmea.wait[1] - pfmea.wait[0]) - WAIT_SHOWN_S if pfmea.wait else 0)
    preview_start = max(pfmea.start, pfmea.start + edited - 3)
    ffmpeg(
        "-ss", f"{preview_start:.2f}", "-t", str(PREVIEW_S), "-i", str(final), "-an",
        "-vf", "scale=960:-2", "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "36", str(DOCS / "demo-preview.webm"), cwd=work,
    )  # fmt: skip
    ffmpeg(
        "-ss", f"{preview_start:.2f}", "-t", str(PREVIEW_S), "-i", str(final),
        "-vf", "fps=12,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer",
        str(DOCS / "demo-preview.gif"), cwd=work,
    )  # fmt: skip
    write_script(timed, cues)


def write_script(timed: list[Timed], cues: list[tuple[float, float, str]]) -> None:
    """script.md: the storyboard with the timestamps of this cut."""
    ctx = provenance()
    lines = [
        "# Demo video script",
        "",
        "Generated by `python scripts/record_demo.py` from its storyboard; do not edit by hand.",
        "",
        f"- Commit: `{ctx['commit']}`; date {ctx['date']}",
        f"- Length: {sum(t.duration for t in timed):.1f} s, 1920x1080 at {FPS} fps, H.264 High and AAC",
        "- Voice: Kokoro-82M (Apache-2.0) through kokoro-onnx 0.6.1 (MIT), voice af_heart, normalised to -16 LUFS",
        "- Captions: `demo.en.vtt` (also burned in)",
        "",
        "| Time | Scene | On screen | Narration |",
        "|---|---|---|---|",
    ]
    on_screen = {
        "title": "Title card: product name, value proposition, stack",
        "problem": "Problem statement card",
        "architecture": "Architecture: browser, Next.js API, Supabase Postgres, local models, built up box by box",
        "cockpit": "Quality cockpit; pointer on audit coverage, then open actions",
        "chat": "Chat: the question is typed, the answer streams with citations, the pointer opens a citation card",
        "pfmea": "New PFMEA for a four-step process; a long generation is sped up with a label giving the real time; occurrence of row 1 raised to 9, AP updates; saved; Excel export",
        "audit": "Audit programme: calendar, auditors, clause coverage",
        "proof": "Proof card: before and after metrics with how each was measured",
        "end": "End card: key metrics, repository URL, author",
    }
    for t in timed:
        lines.append(
            f"| {timestamp(t.start)[3:8]}-{timestamp(t.start + t.duration)[3:8]} | {t.scene.name} | "
            f"{on_screen[t.scene.name]} | {' '.join(t.scene.sentences)} |"
        )
    lines += ["", f"{len(cues)} captions, each at most {MAX_CAPTION_WORDS} words.", ""]
    (DOCS / "script.md").write_text("\n".join(lines), encoding="utf-8", newline="\n")


# --- stage: verify ---------------------------------------------------------


def stage_verify() -> None:
    """Check the video against its requirements and extract one frame every 5 s for inspection."""
    final = DOCS / "demo.mp4"
    probe = json.loads(
        subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_format",
                "-show_streams",
                "-of",
                "json",
                str(final),
            ],
            capture_output=True,
            text=True,
            check=True,
        ).stdout
    )
    video = next(s for s in probe["streams"] if s["codec_type"] == "video")
    audio = next(s for s in probe["streams"] if s["codec_type"] == "audio")
    duration = float(probe["format"]["duration"])
    size_mb = int(probe["format"]["size"]) / 1e6
    checks = {
        "duration <= 180 s": duration <= MAX_DURATION_S,
        "1920x1080": (video["width"], video["height"]) == (1920, 1080),
        "H.264 High": video["codec_name"] == "h264" and video.get("profile") == "High",
        f"{FPS} fps": video["r_frame_rate"] == f"{FPS}/1",
        "AAC audio": audio["codec_name"] == "aac",
        "<= 60 MB": size_mb <= MAX_SIZE_MB,
    }
    frames = OUT / "frames"
    shutil.rmtree(frames, ignore_errors=True)
    frames.mkdir(parents=True)
    run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(final),
            "-vf",
            "fps=1/5",
            str(frames / "frame-%03d.png"),
        ]
    )
    summary = {
        "context": provenance(),
        "file": "demo.mp4",
        "durationS": round(duration, 2),
        "sizeMb": round(size_mb, 1),
        "video": {
            k: video.get(k)
            for k in (
                "codec_name",
                "profile",
                "width",
                "height",
                "r_frame_rate",
                "bit_rate",
            )
        },
        "audio": {k: audio.get(k) for k in ("codec_name", "sample_rate", "channels", "bit_rate")},
        "checks": checks,
        "framesExtracted": len(list(frames.glob("*.png"))),
    }
    (DOCS / "demo.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8", newline="\n")
    for name, ok in checks.items():
        print(f"{'ok  ' if ok else 'FAIL'} {name}")
    print(f"Frames for inspection: {frames}")
    if not all(checks.values()):
        sys.exit(1)


STAGES = {
    "models": stage_models,
    "warm": stage_warm,
    "record": stage_record,
    "cards": stage_cards,
    "tts": stage_tts,
    "assemble": stage_assemble,
    "verify": stage_verify,
}


def main() -> None:
    """Run one stage or all of them in order."""
    parser = argparse.ArgumentParser(description="Record and assemble the demo video.")
    parser.add_argument("--stage", choices=[*STAGES, "all"], default="all")
    args = parser.parse_args()
    for name, stage in STAGES.items():
        if args.stage in (name, "all"):
            print(f"== {name}")
            stage()


if __name__ == "__main__":
    main()
