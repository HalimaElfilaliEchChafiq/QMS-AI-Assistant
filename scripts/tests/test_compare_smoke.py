"""Tests of the smoke comparison in scripts/compare_smoke.py."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from compare_smoke import compare, model_noise, records, verdict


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

    def test_retrieval_runs_compare_ranks_per_question_and_mode(self) -> None:
        saved = {"run": {"modes": {"dense": {"outcomes": [{"id": "Q1", "mode": "dense", "rank": 2, "docRank": 1}]}}}}
        same = records(saved, "retrieval")
        self.assertTrue(compare(same, same, "retrieval")["equivalent"])
        moved = [{"id": "Q1", "mode": "dense", "rank": 3, "docRank": 1}]
        result = compare(moved, same, "retrieval")
        self.assertFalse(result["equivalent"])
        self.assertEqual(
            result["differences"][0], {"id": "Q1", "mode": "dense", "field": "rank", "smoke": 3, "saved": 2}
        )

    def test_model_differences_within_the_repeat_noise_are_equivalent(self) -> None:
        smoke = [record("Q1", cited=2), record("Q2", cited=1)]
        repeats = [[record("Q1", cited=3), record("Q2", cited=2)], [record("Q1", cited=1), record("Q2", cited=1)]]
        noise = model_noise(smoke, repeats)
        self.assertEqual(noise, 1)
        self.assertTrue(verdict(compare(smoke, [record("Q1", cited=3), record("Q2", cited=1)]), noise))
        self.assertFalse(verdict(compare(smoke, [record("Q1", cited=3), record("Q2", cited=2)]), noise))

    def test_a_deterministic_difference_fails_whatever_the_noise(self) -> None:
        result = compare([record("Q1", abstained=True)], [record("Q1")])
        self.assertFalse(verdict(result, 10))

    def test_without_repeats_any_model_difference_fails(self) -> None:
        result = compare([record("Q1", cited=2)], [record("Q1", cited=3)])
        self.assertIsNone(model_noise([record("Q1")], []))
        self.assertFalse(verdict(result, None))


if __name__ == "__main__":
    unittest.main()
