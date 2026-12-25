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
from datetime import UTC, datetime, timedelta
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
#: The four weights used, with their SHA-256 (extracted from the v4.1 release).
INTER_FILES = {
    "Inter-Regular.ttf": "40d692fce188e4471e2b3cba937be967878f631ad3ebbbdcd587687c7ebe0c82",
    "Inter-Medium.ttf": "97ad806f526e41546d46365bb3a393145f75b7b1568913db74549ad8b8dba872",
    "Inter-SemiBold.ttf": "78a843fade9d4612a5567302fb595b56976eb5fcebf4fea5a5912d638bafcde3",
    "Inter-Bold.ttf": "288316099b1e0a47a4716d159098005eef7c0066921f34e3200393dbdb01947f",
}
MONO_RELEASE = "https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip"
#: Monospace labels of the architecture diagram (SIL Open Font License), with their SHA-256.
MONO_FILES = {
    "JetBrainsMono-Regular.ttf": "a0bf60ef0f83c5ed4d7a75d45838548b1f6873372dfac88f71804491898d138f",
    "JetBrainsMono-Medium.ttf": "31c92d01a8a08528b718a43addf0ad3df0af2ca4b7b3290a452f70f358e14d3d",
}

FPS = 30
#: A model wait is shown for this long, sped up, with a label giving the real time.
WAIT_SHOWN_S = 2.0
#: Smallest speed-up worth labelling; a shorter wait plays with the rest of the interaction.
MIN_SPEEDUP = 3.0
#: Silence before the first sentence of a scene and between sentences.
LEAD_S = 0.5
GAP_S = 0.35
#: Hold after the last sentence before the cut.
TAIL_S = 0.5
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
    #: What the model does during each sped-up wait of a live scene, in order.
    wait_labels: tuple[str, ...] = ()
    #: Two live recordings shown side by side over the card of the same name.
    split: tuple[str, str] | None = None
    #: Playback speed of the interaction between model waits (typing, pointing, reading).
    pace: float = 1.0


#: What each scene shows, for the storyboard in script.md.
ON_SCREEN = {
    "title": "Title card: product name, value proposition, author, stack",
    "problem": "Problem statement card",
    "architecture": "Architecture diagram built up in six steps, one per layer of the stack",
    "cockpit": "Quality cockpit; the command palette opens the chat",
    "chat-voice": "Dated conversation history; a question asked by voice is transcribed and answered with citations",
    "chat-followup": "A follow-up in an earlier conversation; the pointer opens a citation card",
    "chat-image": "A supplier certificate image is attached, read by the vision model and checked against PR-QA-08",
    "access-rule": "Card: clearance of the person against criticality of the document",
    "access-admin": "Admin pages: changing a user's clearance and choosing a document's criticality on upload",
    "access-split": "The same price question from a high-clearance and a low-clearance user, side by side",
    "pfmea": "New PFMEA for a four-step process; generation sped up with a label; occurrence raised, AP updates; Excel export",
    "eightd": "8D report: containment, 5-Why and Ishikawa root cause",
    "verify": "Document check of a draft work instruction against three clauses, with gaps and evidence",
    "audit": "Audit programme: clause coverage and procedure checklists",
    "admin": "Model settings: local or cloud provider; audit trail",
    "proof": "Proof card: measured metrics with how each was measured",
    "end": "End card: thank you, author, repository",
}

#: The question spoken into the fake microphone in the chat-voice scene.
VOICE_QUESTION = "What is the reaction plan when a bore on my housing line is out of tolerance?"
#: A different Kokoro voice from the narrator: the engineer asking.
VOICE_ASKER = "bf_emma"

ANSWERING = "Local model answering"
#: Asked by a high- and a low-clearance user in the split scene (same text in demo.record.ts).
PRICE_QUESTION = "What price per piece did we agree for the HSG-100 castings in 2026?"

STORYBOARD = [
    Scene(
        "title",
        [f"QualityPilot, a quality copilot for automotive suppliers, built by {AUTHOR}."],
        cards=["title"],
        min_s=4.0,
    ),
    Scene(
        "problem",
        ["PFMEAs take days of workshops, and generic chatbots invent clause numbers."],
        cards=["problem"],
        min_s=4.0,
    ),
    Scene(
        "architecture",
        [sentence for _, _, sentence in diagram.STEPS],
        cards=[f"arch-{step}" for step in range(1, len(diagram.STEPS) + 1)],
    ),
    Scene(
        "cockpit",
        [
            "The day starts in the cockpit: actions by Action Priority, audit coverage, reviews due. Control K jumps anywhere."
        ],
        live=True,
    ),
    Scene(
        "chat-voice",
        [
            "The assistant keeps weeks of history, and remembers what it learned about each engineer.",
            "She asks by voice, transcribed locally by Whisper.",
            "My housing line? It already knows that means the HSG-100.",
        ],
        live=True,
        wait_labels=(ANSWERING,),
        pace=1.6,
    ),
    Scene(
        "chat-followup",
        ["Follow-ups keep the thread, and every citation opens the exact passage."],
        live=True,
        wait_labels=(ANSWERING,),
        pace=1.3,
    ),
    Scene(
        "chat-image",
        ["A screenshot of a supplier certificate: a local vision model reads it and checks it against the procedure."],
        live=True,
        wait_labels=("Local vision model reading the image", ANSWERING),
        pace=1.5,
    ),
    Scene(
        "access-rule",
        [
            "Every document has a criticality, every person a clearance.",
            "You read a document only if your clearance is at least its criticality.",
        ],
        cards=["access-rule"],
    ),
    Scene(
        "access-admin",
        ["Accounts start at low clearance; only an admin raises it, and sets each document's level on upload."],
        live=True,
        pace=1.2,
    ),
    Scene(
        "access-split",
        [
            "Same question. Maya, high clearance, gets the confidential price and its source.",
            "Lena, low clearance, gets nothing. The database never returns those passages: zero leaks in sixteen thousand attacks.",
        ],
        live=True,
        split=("access-high", "access-low"),
        wait_labels=(ANSWERING,),
    ),
    Scene(
        "pfmea",
        [
            "For a PFMEA, list the process steps and concerns; the local model drafts validated rows.",
            "Action Priority is computed by code, following AIAG-VDA 2019, never by the model.",
            "Change a rating and the priority follows, then export to Excel.",
        ],
        live=True,
        wait_labels=("Local model drafting the rows",),
    ),
    Scene(
        "eightd",
        ["8D reports carry two 5-Why chains, why it happened and why it escaped, and an Ishikawa diagram."],
        live=True,
    ),
    Scene(
        "verify",
        ["The document check grades a draft against chosen clauses: met, partial or missing, with evidence quoted."],
        live=True,
        wait_labels=("Local model checking the requirements",),
        pace=1.4,
    ),
    Scene(
        "audit",
        ["The audit planner builds an independent twelve-month programme and drafts checklists from the procedures."],
        live=True,
    ),
    Scene(
        "admin",
        ["Admins switch local or cloud models, and every action lands in the audit trail."],
        live=True,
    ),
    Scene(
        "proof",
        ["Every number here comes from a script in the repository."],
        cards=["proof"],
        min_s=5.0,
    ),
    Scene(
        "end",
        [f"Thank you for watching. QualityPilot, by {AUTHOR}."],
        cards=["end"],
        min_s=5.0,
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


# --- stage: history --------------------------------------------------------

#: Earlier use is spread over working hours: day d ago starts at this hour plus d mod 7.
HISTORY_FIRST_HOUR = 8
#: Seconds between two messages of one earlier conversation.
HISTORY_MESSAGE_GAP_S = 95


def stage_history() -> None:
    """Fresh demo seed, then weeks of earlier use made by the real API and moved back to past days."""
    run([pnpm(), "--filter", "@kit/eval", "seed:demo"], cwd=ROOT)
    OUT.mkdir(parents=True, exist_ok=True)
    started = datetime.now(UTC).isoformat()
    env = {**os.environ, "DEMO_OUT": str(OUT), "RECORD_BASE_URL": BASE_URL}
    run(
        [pnpm(), "--filter", "web-e2e", "exec", "playwright", "test", "-c", "recording", "demo-history.record.ts"],
        env=env,
    )
    backdate_history(json.loads((OUT / "history.json").read_text(encoding="utf-8")), started)


def history_time(days_ago: int, step: int = 0) -> str:
    """A working-hours timestamp `days_ago` days back, `step` messages into the conversation."""
    now = datetime.now(UTC).astimezone()
    day = now - timedelta(days=days_ago)
    start = day.replace(hour=HISTORY_FIRST_HOUR + days_ago % 7, minute=12 + 7 * (days_ago % 5), second=0, microsecond=0)
    return (start + timedelta(seconds=HISTORY_MESSAGE_GAP_S * step)).isoformat()


def local_rest(method: str, path: str, body: object | None = None) -> list[dict]:
    """A PostgREST call on the local stack with the service role; refuses any other host."""
    env = read_env(ROOT / "apps" / "web" / ".env.local")
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321")
    if not re.match(r"^http://(127\.0\.0\.1|localhost):\d+$", url):
        sys.exit(f"Refusing to change records on a non-local Supabase ({url}).")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    request = urllib.request.Request(  # noqa: S310 - local Supabase only, checked above
        f"{url}/rest/v1/{path}",
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        },
    )
    with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310 - local Supabase only
        text = response.read().decode()
    return json.loads(text) if text else []


def local_sql(sql: str, params: dict[str, str]) -> None:
    """Run SQL as postgres in this project's local database container (demo tooling only).

    Values are passed as psql variables and quoted by psql (`:'name'` in the SQL).
    """
    project = re.search(
        r'^project_id\s*=\s*"([^"]+)"', (ROOT / "supabase" / "config.toml").read_text(encoding="utf-8"), re.M
    )
    if not project:
        sys.exit("supabase/config.toml has no project_id.")
    variables = [arg for name, value in params.items() for arg in ("-v", f"{name}={value}")]
    # psql substitutes -v variables in commands read from stdin, not in -c.
    result = subprocess.run(
        [
            *("docker", "exec", "-i", f"supabase_db_{project.group(1)}"),
            *("psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-q"),
            *variables,
        ],
        input=sql,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        sys.exit(f"SQL on the local database failed ({result.returncode}).")


def backdate_history(history: dict, since: str) -> None:
    """Move the records the history run made to the days it lists."""
    since_q = urllib.parse.quote(since)
    first_day = max(s["daysAgo"] for s in history["sessions"])
    for session in history["sessions"]:
        messages = local_rest("GET", f"chat_messages?session_id=eq.{session['id']}&select=id&order=created_at")
        for step, message in enumerate(messages):
            local_rest(
                "PATCH", f"chat_messages?id=eq.{message['id']}", {"created_at": history_time(session["daysAgo"], step)}
            )
        last = history_time(session["daysAgo"], max(len(messages) - 1, 0))
        local_rest(
            "PATCH",
            f"chat_sessions?id=eq.{session['id']}",
            {"created_at": history_time(session["daysAgo"]), "updated_at": last},
        )
    by_question = {q["question"][:500]: q["daysAgo"] for q in history["questions"]}
    by_scope = {c["processScope"]: c["daysAgo"] for c in history["checklists"]}
    for row in local_rest("GET", f"audit_trail?created_at=gte.{since_q}&select=id,action,query"):
        query = row.get("query") or ""
        days = by_question.get(query)
        if days is None and row["action"] == "checklist_generation":
            days = next((d for scope, d in by_scope.items() if scope in query), None)
        if days is None and row["action"] == "insights_generation":
            days = history["insightsDaysAgo"]
        if days is not None:
            local_rest("PATCH", f"audit_trail?id=eq.{row['id']}", {"created_at": history_time(days, 2)})
    # Checklists and insights are not updatable through the API (deliberately),
    # so their dates move in the local database container directly.
    params = {"since": since, "insights_at": history_time(history["insightsDaysAgo"], 3)}
    statements = [
        "update public.continuous_improvement_insights set created_at = :'insights_at' where created_at >= :'since';"
    ]
    for i, (scope, days) in enumerate(by_scope.items()):
        params[f"scope{i}"], params[f"at{i}"] = scope, history_time(days, 3)
        statements.append(
            # Only the loop index is formatted in; every value is a psql variable.
            f"update public.audit_checklists set created_at = :'at{i}' "  # noqa: S608
            f"where created_at >= :'since' and process_scope = :'scope{i}';"
        )
    local_sql(" ".join(statements), params)
    facts = local_rest("GET", f"memory_semantic?created_at=gte.{since_q}&select=id,fact")
    for row in facts:
        local_rest("PATCH", f"memory_semantic?id=eq.{row['id']}", {"created_at": history_time(first_day, 1)})
    print(
        f"Moved {len(history['sessions'])} conversations, the checklists and insights back; {len(facts)} memory facts:"
    )
    for row in facts:
        print(f"  - {row['fact']}")


# --- stage: record ---------------------------------------------------------


MIC_WAV = OUT / "mic" / "question-00.wav"


def stage_mic() -> None:
    """The spoken question for the fake microphone, in a different voice from the narrator."""
    mic = MIC_WAV.parent
    mic.mkdir(parents=True, exist_ok=True)
    (mic / "scenes.json").write_text(
        json.dumps([{"scene": "question", "sentences": [VOICE_QUESTION], "voice": VOICE_ASKER}]), encoding="utf-8"
    )
    run(
        [
            *("uv", "run", "--no-project", "--python", "3.12"),
            *("--with", "kokoro-onnx==0.6.1", "--with", "soundfile==0.13.1"),
            *("python", "-I", str(ROOT / "scripts" / "demo" / "tts.py")),
            *(str(mic / "scenes.json"), str(mic), str(KOKORO)),
        ]
    )


def stage_record() -> None:
    """Drive the app through the live scenes, sampling GPU memory for the VRAM budget check."""
    OUT.mkdir(parents=True, exist_ok=True)
    started = datetime.now(UTC).isoformat()
    env = {**os.environ, "DEMO_OUT": str(OUT), "RECORD_BASE_URL": BASE_URL, "DEMO_MIC_WAV": str(MIC_WAV)}
    if not MIC_WAV.exists():
        sys.exit(f"{MIC_WAV} is missing; run the mic stage first.")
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
        # Every conversation since the start of the recording: the history stage ran before it.
        "chat_sessions?id=not.is.null",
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
    abstention = report("eval/abstention-final.json")
    leakage = report("eval/leakage.json")["run"]
    tests = report("tests.json")
    pgtap = tests["suites"]["pgtap"]
    return {
        "recall_at_5": f"{final['rerank']['summary']['recall']['@5']['mean']:.3f}",
        "questions": str(final["rerank"]["summary"]["questions"]),
        "abstention_accuracy": f"{abstention['calibrated']['accuracy']['mean']:.3f}",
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
.panel.today h2 {{ background: #FEF2F2; color: #B91C1C; }}
.panel.ours h2 {{ background: #EFF6FF; color: {diagram.BLUE}; }}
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
.metric .how {{ margin-top: 14px; font-family: 'JetBrains Mono', monospace; font-size: 18px; color: {diagram.MUTED}; line-height: 1.45; }}
.foot {{ margin-top: 30px; font-family: 'JetBrains Mono', monospace; font-size: 21px; color: {diagram.MUTED}; }}
.ap {{ display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 10px;
  font-size: 24px; font-weight: 600; margin-right: 10px; }}
.ap.h {{ background: #FEE2E2; color: #B91C1C; }} .ap.m {{ background: #FEF3C7; color: #B45309; }} .ap.l {{ background: #DCFCE7; color: #15803D; }}
.repo {{ font-family: 'JetBrains Mono', monospace; font-size: 34px; margin-top: 60px; }}
.author {{ font-size: 30px; color: {diagram.MUTED}; margin-top: 12px; }}
.byline {{ display: flex; align-items: center; gap: 16px; margin-top: 34px; font-size: 30px; color: {diagram.MUTED}; }}
.byline b {{ color: {diagram.INK}; font-weight: 600; }}
.byline .bar {{ width: 6px; height: 40px; border-radius: 3px; background: {diagram.BLUE}; }}
.matrix {{ border-collapse: separate; border-spacing: 14px; margin-top: 30px; margin-left: -14px; }}
.matrix th {{ font-size: 26px; font-weight: 600; text-align: left; padding: 0 10px; }}
.matrix th small {{ display: block; font-size: 19px; font-weight: 500; color: {diagram.MUTED}; margin-top: 4px; }}
.matrix td {{ width: 250px; height: 96px; border-radius: 16px; font-size: 27px; font-weight: 600; text-align: center; }}
.matrix td svg {{ width: 30px; height: 30px; vertical-align: -6px; margin-right: 10px; }}
.matrix td.yes {{ background: #DCFCE7; color: #15803D; border: 1px solid #BBF7D0; }}
.matrix td.no {{ background: #F4F4F5; color: #71717A; border: 1px dashed #D4D4D8; }}
.lvl {{ display: inline-block; border-radius: 8px; padding: 4px 12px; font-size: 22px; font-weight: 600; }}
.lvl.low {{ background: #DCFCE7; color: #15803D; }} .lvl.medium {{ background: #FEF3C7; color: #B45309; }}
.lvl.high {{ background: #FEE2E2; color: #B91C1C; }}
.rule {{ display: grid; grid-template-columns: auto 1fr; gap: 70px; align-items: center; width: 100%; margin-top: 10px; }}
.notes {{ display: grid; gap: 22px; }}
.note {{ background: #FFFFFF; border: 1px solid #D4D4D8; border-radius: 18px; padding: 24px 28px; font-size: 25px; line-height: 1.4;
  display: flex; gap: 16px; box-shadow: 0 1px 2px rgba(24,24,27,0.06); }}
.note svg {{ width: 32px; height: 32px; flex: none; margin-top: 2px; }}
.note b {{ font-weight: 600; }}
.split {{ position: absolute; inset: 0; padding: 70px 32px 0; }}
.split h1 {{ font-size: 46px; margin-top: 18px; max-width: none; }}
.who {{ position: absolute; top: 236px; display: flex; align-items: center; gap: 14px; font-size: 26px; font-weight: 600; }}
.frame {{ position: absolute; top: 294px; width: 924px; height: 525px; border-radius: 14px; background: #FFFFFF;
  border: 1px solid #D4D4D8; box-shadow: 0 8px 30px rgba(24,24,27,0.10); }}
"""


def _chip(spec: str, name: str) -> str:
    return f"<div class='chip'>{diagram.icon_svg(spec)}{html.escape(name)}</div>"


def _li(icon: str, colour: str, text: str) -> str:
    return f"<li>{diagram.icon_svg(icon, colour)}<span>{html.escape(text)}</span></li>"


def _tile(colour: str, what: str, value: str, how: str) -> str:
    return (
        f"<div class='metric' style='border-top-color:{colour}'><div class='what'>{html.escape(what)}</div>"
        f"<div class='num' style='color:{colour}'>{html.escape(value)}</div>"
        f"<div class='how'>{html.escape(how)}</div></div>"
    )


LEVELS = ("low", "medium", "high")


def access_rule_card(m: dict[str, str]) -> str:
    """Who reads what: clearance against criticality, and where the rule is enforced."""
    yes = f"{diagram.icon_svg('lucide:circle-check', '#15803D')}Reads"
    no = f"{diagram.icon_svg('lucide:lock', '#71717A')}Hidden"
    head = "".join(
        f"<th><span class='lvl {lvl}'>{lvl.title()}</span><small>document criticality</small></th>" for lvl in LEVELS
    )
    rows = "".join(
        f"<tr><th><span class='lvl {person}'>{person.title()}</span><small>person clearance</small></th>"
        + "".join(
            f"<td class='{'yes' if LEVELS.index(doc) <= LEVELS.index(person) else 'no'}'>"
            f"{yes if LEVELS.index(doc) <= LEVELS.index(person) else no}</td>"
            for doc in LEVELS
        )
        + "</tr>"
        for person in LEVELS
    )
    note = "<div class='note'>{icon}<span>{text}</span></div>"
    notes = "".join(
        note.format(icon=diagram.icon_svg(icon, diagram.BLUE), text=text)
        for icon, text in (
            (
                "lucide:database",
                "<b>Enforced in PostgreSQL</b> by row-level security on documents and on every passage.",
            ),
            (
                "lucide:message-square",
                "<b>The assistant searches as the user</b>, so a hidden passage never reaches the model.",
            ),
            ("lucide:user-lock", "<b>No self-promotion:</b> only an audited admin function changes a clearance."),
            (
                "lucide:shield-check",
                f"<b>{m['leaked_rows']} rows leaked</b> in {m['leak_calls']} attack calls; {m['pgtap']} pgTAP tests.",
            ),
        )
    )
    return (
        "<div class='card'><span class='eyebrow'>access control</span>"
        "<h1 style='font-size:64px'>You read a document only if your clearance is at least its criticality.</h1>"
        f"<div class='rule'><table class='matrix'><tr><th></th>{head}</tr>{rows}</table>"
        f"<div class='notes'>{notes}</div></div></div>"
    )


def access_split_card() -> str:
    """Background of the split scene: the question, who asks it, and the frames the recordings sit in.

    The facts behind it are on the access-rule card just before; the bottom stays free for the captions.
    """
    who = "<div class='who' style='left:{x}px'>{icon}{name} <span class='lvl {lvl}'>{lvl_name} clearance</span></div>"
    frames = "".join(f"<div class='frame' style='left:{x - 6}px'></div>" for x in SPLIT_X)
    return (
        "<div class='card'><div class='split'><span class='eyebrow'>same question, two clearances</span>"
        f"<h1>&ldquo;{html.escape(PRICE_QUESTION)}&rdquo;</h1>"
        + who.format(
            x=SPLIT_X[0],
            icon=diagram.icon_svg("lucide:user", diagram.INK),
            name="Maya Okafor",
            lvl="high",
            lvl_name="High",
        )
        + who.format(
            x=SPLIT_X[1],
            icon=diagram.icon_svg("lucide:user", diagram.INK),
            name="Lena Brandt",
            lvl="low",
            lvl_name="Low",
        )
        + f"{frames}</div></div>"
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
            "<p class='lede'>A quality-engineering copilot for ISO 9001 and IATF 16949 plants.</p>"
            f"<div class='byline'><span class='bar'></span>Designed and built by <b>{AUTHOR}</b></div>"
            f"<div class='strip' style='margin-top:56px'>{strip}</div></div>"
        ),
        "problem": (
            "<div class='card'><span class='eyebrow'>the problem</span>"
            "<h1>Days of work per PFMEA, and chatbots that invent clauses.</h1>"
            "<div class='panels'>"
            f"<div class='panel today'><h2>{diagram.icon_svg('lucide:clock', '#B91C1C')}Today</h2><ul>"
            + _li("lucide:circle-x", red, "A PFMEA takes days of workshop time")
            + _li("lucide:circle-x", red, "Audit programmes live in spreadsheets")
            + _li("lucide:circle-x", red, "Generic chatbots answer with invented clause numbers")
            + f"</ul></div><div class='panel ours'><h2>{diagram.icon_svg('lucide:shield-check', diagram.BLUE)}"
            "With QualityPilot</h2><ul>"
            + _li("lucide:circle-check", green, "PFMEA rows drafted, validated, Action Priority by code")
            + _li("lucide:circle-check", green, "Audit programme with clause coverage and independence")
            + _li("lucide:circle-check", green, "Answers cite the clause and passage, or say they cannot")
            + "</ul></div></div></div>"
        ),
        "proof": (
            "<div class='card'><span class='eyebrow'>measured, not claimed</span>"
            "<h1 style='font-size:68px'>Measured on the demo corpus, from saved reports</h1><div class='metrics'>"
            + _tile(
                diagram.BLUE,
                "Retrieval recall at 5",
                m["recall_at_5"],
                f"{m['questions']} gold questions, hybrid search + reranker",
            )
            + _tile(
                diagram.TEAL,
                "Abstention accuracy",
                m["abstention_accuracy"],
                "calibrated answer-or-abstain decision",
            )
            + _tile(
                diagram.GREEN,
                "Restricted rows leaked",
                m["leaked_rows"],
                f"{m['leak_calls']} adversarial search calls",
            )
            + _tile(
                diagram.ORANGE,
                "Privilege escalation",
                "blocked",
                f"{m['pgtap']} pgTAP database tests",
            )
            + _tile(
                "#7C3AED",
                "Action Priority",
                "1,000/1,000",
                "every S, O, D combination tested",
            )
            + _tile(
                diagram.INK,
                "Unit tests",
                m["unit_tests"],
                "Vitest, node:test, unittest; 0 failing",
            )
            + "</div><p class='foot'>sources: reports/ in the repository, each with its commit and command</p></div>"
        ),
        "end": (
            f"<div class='card'><div class='mark'>{LOGO}QualityPilot</div>"
            "<h1 style='margin-top:40px'>Thank you for watching.</h1>"
            f"<div class='byline'><span class='bar'></span>Designed and built by <b>{AUTHOR}</b></div>"
            "<div class='metrics' style='grid-template-columns:repeat(3, 540px)'>"
            + _tile(diagram.BLUE, "Recall at 5", m["recall_at_5"], "gold set, with reranker")
            + _tile(diagram.GREEN, "Leaked rows", m["leaked_rows"], f"{m['leak_calls']} attacks")
            + _tile("#7C3AED", "Action Priority", "1,000/1,000", "all combinations tested")
            + f"</div><p class='repo'>{REPO_URL}</p></div>"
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
    bodies["access-rule"] = access_rule_card(m)
    bodies["access-split"] = access_split_card()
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


def ffmpeg(*args: str, cwd: Path) -> None:
    """Run ffmpeg quietly in the working folder (fonts and captions are referenced by bare name there)."""
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], cwd=cwd)


def marks(name: str) -> dict[str, float]:
    """Timeline marks of a live scene, in seconds."""
    data = json.loads((OUT / f"{name}.json").read_text(encoding="utf-8"))
    return {m["name"]: m["ms"] / 1000 for m in data["marks"]}


WAIT_SUFFIXES = ("", "-2", "-3")


def compressed_waits(name: str) -> list[tuple[float, float]]:
    """The model waits of a live scene that are sped up in the edit, in order."""
    return waits_from_marks(marks(name))


def waits_from_marks(m: dict[str, float]) -> list[tuple[float, float]]:
    """The wait-start/wait-end pairs (suffixes "", "-2", "-3") worth speeding up, in time order.

    A wait is compressed only when it is clearly longer than the time shown; a
    shorter one plays in real time.
    """
    waits = []
    for suffix in WAIT_SUFFIXES:
        w0, w1 = m.get(f"wait-start{suffix}"), m.get(f"wait-end{suffix}")
        if w0 is not None and w1 is not None and w1 - w0 > WAIT_SHOWN_S * MIN_SPEEDUP:
            waits.append((w0, w1))
    return sorted(waits)


def live_length(name: str, pace: float = 1.0) -> float:
    """On-screen length of a live recording after its model waits are compressed."""
    return length_from_marks(marks(name), pace)


def length_from_marks(m: dict[str, float], pace: float = 1.0) -> float:
    """From "ready" to "end", the interaction played at `pace` and every compressed wait shown for WAIT_SHOWN_S."""
    waits = waits_from_marks(m)
    interaction = m["end"] - m["ready"] - sum(w1 - w0 for w0, w1 in waits)
    return interaction / pace + WAIT_SHOWN_S * len(waits)


def scene_visual_length(scene: Scene) -> float:
    """How long the pictures of a scene last before any hold for the narration."""
    if scene.split:
        return max(live_length(n, scene.pace) for n in scene.split)
    if scene.live:
        return live_length(scene.name, scene.pace)
    return scene.min_s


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
        duration = round(max(voice_length, scene_visual_length(scene)), 3)
        timed.append(Timed(scene, clock, duration, starts, spoken))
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
    if t.scene.split:
        left, right = t.scene.split
        chain = clip_chain(left, 0, t.scene, "l", label_size=44)
        chain += clip_chain(right, 1, t.scene, "r", label_size=44)
        longest = scene_visual_length(t.scene)
        for tag, name in (("l", left), ("r", right)):
            pad = longest - live_length(name, t.scene.pace) + max(0.0, t.duration - longest)
            chain += f"[{tag}]tpad=stop_mode=clone:stop_duration={pad:.3f},scale={SPLIT_W}:{SPLIT_H}[{tag}s];"
        chain += (
            f"[2:v]scale=1920:1080,fps={FPS},setsar=1[bg];"
            f"[bg][ls]overlay={SPLIT_X[0]}:{SPLIT_Y}[b1];[b1][rs]overlay={SPLIT_X[1]}:{SPLIT_Y}[out]"
        )
        ffmpeg(
            "-i", str(OUT / f"{left}.webm"), "-i", str(OUT / f"{right}.webm"),
            "-loop", "1", "-t", f"{t.duration:.3f}", "-i", str(OUT / "cards" / f"{t.scene.name}.png"),
            "-filter_complex", chain, "-map", "[out]", "-t", f"{t.duration:.3f}", *common, out.name, cwd=work,
        )  # fmt: skip
        return out
    chain = clip_chain(t.scene.name, 0, t.scene, "j")
    hold = max(0.0, t.duration - live_length(t.scene.name, t.scene.pace))
    chain += f"[j]tpad=stop_mode=clone:stop_duration={hold:.3f}[out]"
    ffmpeg(
        "-i",
        str(OUT / f"{t.scene.name}.webm"),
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


#: Size and placement of the two recordings of a split scene, over its card.
SPLIT_W, SPLIT_H = 912, 513
SPLIT_X = (32, 976)
SPLIT_Y = 300


def clip_chain(name: str, index: int, scene: Scene, out: str, label_size: int = 32) -> str:
    """Filter chain cutting one recording from "ready" to "end", each model wait sped up and labelled.

    The label states the real duration and the speed-up. No colon in the text:
    ffmpeg would read it as an option separator.
    """
    m = marks(name)
    waits = compressed_waits(name)
    parts, cursor, chain = [], m["ready"], ""
    for i, (w0, w1) in enumerate(waits):
        what = scene.wait_labels[min(i, len(scene.wait_labels) - 1)] if scene.wait_labels else "Local model working"
        factor = (w1 - w0) / WAIT_SHOWN_S
        label = f"{what}, {w1 - w0:.0f} s shown {factor:.1f}x faster"
        chain += f"[{index}:v]trim={cursor}:{w0},setpts=(PTS-STARTPTS)/{scene.pace}[{out}{len(parts)}];"
        parts.append(f"[{out}{len(parts)}]")
        chain += (
            f"[{index}:v]trim={w0}:{w1},setpts=(PTS-STARTPTS)/{factor:.4f},"
            f"drawtext=fontfile=Inter-Bold.ttf:text='{label}':fontsize={label_size}:fontcolor=white:"
            f"borderw=3:bordercolor=black:x=(w-text_w)/2:y=48[{out}{len(parts)}];"
        )
        parts.append(f"[{out}{len(parts)}]")
        cursor = w1
    chain += f"[{index}:v]trim={cursor}:{m['end']},setpts=(PTS-STARTPTS)/{scene.pace}[{out}{len(parts)}];"
    parts.append(f"[{out}{len(parts)}]")
    chain += f"{''.join(parts)}concat=n={len(parts)}:v=1:a=0,fps={FPS},scale=1920:1080,setsar=1[{out}];"
    return chain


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
    """Burned-in captions (ASS, bold white text with a black outline, no band) and the WebVTT file."""
    text, outline = ass_colour(token("qp-n0")), ass_colour(token("qp-n950"))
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
        f"Style: Caption,Inter,44,{text},{text},{outline},{outline},-1,0,0,0,100,100,1.5,0,1,2.5,0,2,200,200,115,1",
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
    edited = m["edited"] - m["ready"] - sum((w1 - w0) - WAIT_SHOWN_S for w0, w1 in compressed_waits("pfmea"))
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
    for t in timed:
        lines.append(
            f"| {timestamp(t.start)[3:8]}-{timestamp(t.start + t.duration)[3:8]} | {t.scene.name} | "
            f"{ON_SCREEN[t.scene.name]} | {' '.join(t.scene.sentences)} |"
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
    "history": stage_history,
    "mic": stage_mic,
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
