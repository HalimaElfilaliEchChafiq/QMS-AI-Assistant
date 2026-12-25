"""Tests of the smoke comparison in scripts/compare_smoke.py."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from compare_smoke import compare


def record(qid: str, asker: str = "low", **fields: object) -> dict:
    base = {"id": qid, "asker": asker, "gatePassed": True, "abstained": False, "evidenceInContext": True, "cited": 1}
    return {**base, **fields}


class CompareTest(unittest.TestCase):
    def test_identical_runs_are_equivalent(self) -> None:
        result = compare([record("Q1"), record("Q2", "high")], [record("Q2", "high"), record("Q1"), record("Q3")])
        self.assertEqual(result["compared"], 2)
        self.assertTrue(result["equivalent"])

    def test_a_changed_decision_is_a_difference(self) -> None:
        result = compare([record("Q1", abstained=True)], [record("Q1")])
        self.assertFalse(result["equivalent"])
        self.assertEqual(result["differences"][0]["field"], "abstained")

    def test_a_question_missing_from_the_saved_run_fails(self) -> None:
        result = compare([record("Q9")], [record("Q1")])
        self.assertEqual(result["missing"], ["Q9/low"])
        self.assertFalse(result["equivalent"])

    def test_the_asker_is_part_of_the_key(self) -> None:
        result = compare([record("Q1", "high")], [record("Q1", "low")])
        self.assertFalse(result["equivalent"])


if __name__ == "__main__":
    unittest.main()
