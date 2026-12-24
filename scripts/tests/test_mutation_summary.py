"""Unit tests for scripts/mutation_summary.py."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from mutation_summary import strip_root


class StripRootTest(unittest.TestCase):
    root = Path("C:/work/repo") if sys.platform == "win32" else Path("/work/repo")
    base = root.as_posix()

    def test_json_backslash_paths_become_relative(self) -> None:
        native = self.base.replace("/", "\\") + "\\packages\\eval"
        text = json.dumps({"projectRoot": native})
        self.assertEqual(json.loads(strip_root(text, self.root)), {"projectRoot": "packages\\eval"})

    def test_forward_slash_paths_become_relative(self) -> None:
        text = json.dumps({"statusReason": f"error at {self.base}/packages/llm/.stryker-tmp/x.ts:3"})
        self.assertEqual(
            json.loads(strip_root(text, self.root)),
            {"statusReason": "error at packages/llm/.stryker-tmp/x.ts:3"},
        )

    def test_the_root_alone_becomes_a_dot_but_a_sibling_does_not(self) -> None:
        text = json.dumps({"root": self.base, "other": f"{self.base}2/x"})
        self.assertEqual(json.loads(strip_root(text, self.root)), {"root": ".", "other": f"{self.base}2/x"})

    def test_other_text_is_unchanged(self) -> None:
        text = json.dumps({"file": "src/action-priority.ts", "status": "Killed"})
        self.assertEqual(strip_root(text, self.root), text)


if __name__ == "__main__":
    unittest.main()
