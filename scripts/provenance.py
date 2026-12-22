"""Provenance for benchmark files written by the Python scripts (rule B.1.6).

Mirrors packages/eval/src/run-context.ts: the short commit, and whether the
working tree differs from it (modified tracked files or untracked files),
ignoring generated reports, local CLI state and the agent brief.
"""

from __future__ import annotations

import platform
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IGNORED_PATHSPECS = [".", ":(exclude)reports", ":(exclude)supabase/.temp", ":(exclude)CLAUDE.md"]


def _git(*args: str) -> str | None:
    try:
        return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None


def provenance() -> dict:
    """Command, commit, dirty flag, date and host of this run."""
    commit = (_git("rev-parse", "--short", "HEAD") or "unknown").strip()
    modified = _git("diff", "HEAD", "--name-only", "--", *IGNORED_PATHSPECS)
    untracked = _git("ls-files", "--others", "--exclude-standard", "--", *IGNORED_PATHSPECS)
    dirty = modified is None or untracked is None or bool(modified.strip() or untracked.strip())
    return {
        "command": " ".join(["python", *[a.replace("\\", "/") for a in sys.argv]]),
        "commit": commit,
        "dirty": dirty,
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
        "cpu": platform.processor() or platform.machine(),
    }
