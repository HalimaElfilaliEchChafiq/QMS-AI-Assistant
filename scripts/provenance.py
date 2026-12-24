"""Provenance for benchmark files written by the Python scripts.

Mirrors packages/eval/src/run-context.ts: the short commit, and whether the
working tree differs from it (modified tracked files or untracked files),
ignoring generated reports and local CLI state. Commands are recorded with
paths relative to the repository, so reports hold no local folder names.
"""

from __future__ import annotations

import os
import platform
import shlex
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path, PurePath, PurePosixPath, PureWindowsPath

ROOT = Path(__file__).resolve().parent.parent
IGNORED_PATHSPECS = [".", ":(exclude)reports", ":(exclude)supabase/.temp"]


def _git(*args: str) -> str | None:
    try:
        return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None


def _gpus() -> list[str]:
    """NVIDIA GPUs as "name, driver, memory" from nvidia-smi; empty without one."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,driver_version,memory.total", "--format=csv,noheader"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        return []
    return [line.strip() for line in out.splitlines() if line.strip()]


def _ram_gb() -> float | None:
    """Physical memory in GB, from the OS (Windows, Linux, macOS)."""
    if sys.platform == "win32":
        import ctypes  # noqa: PLC0415

        class _MemoryStatus(ctypes.Structure):
            _fields_ = [
                ("length", ctypes.c_ulong),
                ("load", ctypes.c_ulong),
                ("total_phys", ctypes.c_ulonglong),
                ("avail_phys", ctypes.c_ulonglong),
                ("total_page", ctypes.c_ulonglong),
                ("avail_page", ctypes.c_ulonglong),
                ("total_virtual", ctypes.c_ulonglong),
                ("avail_virtual", ctypes.c_ulonglong),
                ("avail_extended", ctypes.c_ulonglong),
            ]

        status = _MemoryStatus()
        status.length = ctypes.sizeof(status)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return None
        total = status.total_phys
    else:
        try:
            total = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
        except (ValueError, OSError, AttributeError):
            return None
    return round(total / 1024**3, 1)


def _cpu_name() -> str:
    """The processor's marketing name where the OS gives it, else platform.processor()."""
    if sys.platform == "win32":
        import winreg  # noqa: PLC0415

        try:
            key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
            return str(winreg.QueryValueEx(key, "ProcessorNameString")[0]).strip()
        except OSError:
            pass
    elif Path("/proc/cpuinfo").exists():
        for line in Path("/proc/cpuinfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("model name"):
                return line.split(":", 1)[1].strip()
    return platform.processor() or platform.machine()


TOOL_SUFFIXES = (".cmd", ".exe", ".bat")


def _portable_path(arg: str, base: str, windows: bool) -> str:
    """One argument with the repository root removed, or an outside absolute path cut to its tool name."""
    path = arg.replace("\\", "/") if windows else arg
    fold = str.lower if windows else str
    if fold(path) == fold(base):
        return "."
    if fold(path).startswith(fold(base + "/")):
        return path[len(base) + 1 :]
    absolute = PureWindowsPath(path).is_absolute() if windows else PurePosixPath(path).is_absolute()
    if not absolute:
        return arg
    name = path.rsplit("/", 1)[-1]
    return name.rsplit(".", 1)[0] if name.lower().endswith(TOOL_SUFFIXES) else name


def portable_command(argv: list[str], root: PurePath = ROOT, windows: bool | None = None) -> str:
    """This Python script's command line (`sys.argv`), made portable by `portable_line`."""
    return portable_line(["python", *argv], root, windows)


def portable_line(argv: list[str], root: PurePath = ROOT, windows: bool | None = None) -> str:
    """A command line with repository paths made relative and other absolute paths cut to their name.

    `--option=value` arguments are rewritten on their value; the result is quoted so it can be pasted
    back into a shell. Paths compare case-insensitively on Windows only.
    """
    windows = sys.platform == "win32" if windows is None else windows
    # A concrete Path is resolved; tests pass a pure path of either OS as it is.
    base = (root.resolve() if isinstance(root, Path) else root).as_posix().rstrip("/")
    parts = []
    for arg in argv:
        option, sep, value = arg.partition("=")
        if sep and option.startswith("-"):
            parts.append(f"{option}={_portable_path(value, base, windows)}")
        else:
            parts.append(_portable_path(arg, base, windows))
    return subprocess.list2cmdline(parts) if windows else shlex.join(parts)


def provenance() -> dict:
    """Command, commit, dirty flag, date and hardware of this run."""
    commit = (_git("rev-parse", "--short", "HEAD") or "unknown").strip()
    modified = _git("diff", "HEAD", "--name-only", "--", *IGNORED_PATHSPECS)
    untracked = _git("ls-files", "--others", "--exclude-standard", "--", *IGNORED_PATHSPECS)
    dirty = modified is None or untracked is None or bool(modified.strip() or untracked.strip())
    return {
        "command": portable_command(sys.argv),
        "commit": commit,
        "dirty": dirty,
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
        "cpu": _cpu_name(),
        "cpuCount": os.cpu_count(),
        "ramGb": _ram_gb(),
        "gpus": _gpus(),
        "os": platform.platform(),
        "python": platform.python_version(),
    }
