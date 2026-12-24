"""Unit tests for scripts/provenance.py."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from provenance import portable_command


class PortableCommandTest(unittest.TestCase):
    root = Path("C:/work/repo") if sys.platform == "win32" else Path("/work/repo")
    base = root.as_posix()

    def test_repository_paths_become_relative(self) -> None:
        argv = [f"{self.base}/scripts/vram_record.py", "--out", f"{self.base}/reports/vram/recording.json"]
        self.assertEqual(
            portable_command(argv, self.root),
            "python scripts/vram_record.py --out reports/vram/recording.json",
        )

    def test_backslashes_and_case_are_normalised(self) -> None:
        if sys.platform != "win32":
            self.skipTest("Windows paths")
        argv = ["c:\\WORK\\repo\\scripts\\bench.py"]
        self.assertEqual(portable_command(argv, self.root), "python scripts/bench.py")

    def test_other_absolute_paths_keep_only_the_tool_name(self) -> None:
        tool = "C:/Users/someone/AppData/Roaming/npm/pnpm.CMD" if sys.platform == "win32" else "/usr/local/bin/pnpm"
        self.assertEqual(
            portable_command([f"{self.base}/scripts/x.py", "--", tool, "exec", "playwright"], self.root),
            "python scripts/x.py -- pnpm exec playwright",
        )

    def test_urls_and_options_are_unchanged(self) -> None:
        argv = ["scripts/rerank_latency.py", "--url", "http://127.0.0.1:8090", "-n", "30"]
        self.assertEqual(
            portable_command(argv, self.root),
            "python scripts/rerank_latency.py --url http://127.0.0.1:8090 -n 30",
        )


if __name__ == "__main__":
    unittest.main()
