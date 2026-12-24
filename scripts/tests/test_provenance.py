"""Unit tests for scripts/provenance.py."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path, PurePosixPath, PureWindowsPath

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from provenance import portable_command, portable_line

POSIX_ROOT = PurePosixPath("/work/repo")
WINDOWS_ROOT = PureWindowsPath("C:/work/repo")


def posix(argv: list[str]) -> str:
    return portable_command(argv, POSIX_ROOT, windows=False)


def windows(argv: list[str]) -> str:
    return portable_command(argv, WINDOWS_ROOT, windows=True)


class PortableCommandTest(unittest.TestCase):
    def test_repository_paths_become_relative(self) -> None:
        argv = ["/work/repo/scripts/vram_record.py", "--out", "/work/repo/reports/vram/recording.json"]
        self.assertEqual(posix(argv), "python scripts/vram_record.py --out reports/vram/recording.json")

    def test_windows_backslashes_and_case_are_normalised(self) -> None:
        self.assertEqual(windows(["c:\\WORK\\repo\\scripts\\bench.py"]), "python scripts/bench.py")

    def test_posix_paths_keep_their_case(self) -> None:
        self.assertEqual(posix(["/WORK/repo/scripts/bench.py"]), "python bench.py")

    def test_the_root_itself_becomes_a_dot(self) -> None:
        self.assertEqual(posix(["x.py", "--root", "/work/repo"]), "python x.py --root .")

    def test_a_sibling_folder_is_not_the_repository(self) -> None:
        self.assertEqual(posix(["/work/repo2/x.py"]), "python x.py")

    def test_option_values_are_rewritten(self) -> None:
        argv = ["x.py", "--out=/work/repo/reports/a.json", "--model=/home/someone/models/m.gguf"]
        self.assertEqual(posix(argv), "python x.py --out=reports/a.json --model=m.gguf")

    def test_other_absolute_paths_keep_only_the_tool_name(self) -> None:
        tool = "C:/Users/someone/AppData/Roaming/npm/pnpm.CMD"
        self.assertEqual(
            windows(["C:/work/repo/scripts/x.py", "--", tool, "exec", "playwright"]),
            "python scripts/x.py -- pnpm exec playwright",
        )
        self.assertEqual(posix(["x.py", "/usr/local/bin/pnpm"]), "python x.py pnpm")

    def test_arguments_with_spaces_are_quoted(self) -> None:
        self.assertEqual(posix(["x.py", "--title", "Torque check"]), "python x.py --title 'Torque check'")
        self.assertEqual(windows(["x.py", "--title", "Torque check"]), 'python x.py --title "Torque check"')

    def test_a_wrapped_command_keeps_its_own_program(self) -> None:
        argv = ["C:\\Users\\someone\\AppData\\Roaming\\npm\\pnpm.CMD", "--filter", "web-e2e", "exec", "playwright"]
        self.assertEqual(
            portable_line(argv, WINDOWS_ROOT, windows=True),
            "pnpm --filter web-e2e exec playwright",
        )

    def test_urls_and_options_are_unchanged(self) -> None:
        argv = ["scripts/rerank_latency.py", "--url", "http://127.0.0.1:8090", "-n", "30"]
        self.assertEqual(posix(argv), "python scripts/rerank_latency.py --url http://127.0.0.1:8090 -n 30")


if __name__ == "__main__":
    unittest.main()
