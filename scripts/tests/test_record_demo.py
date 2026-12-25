"""Tests of the pure timing helpers of scripts/record_demo.py."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import record_demo as demo


class WaitsTest(unittest.TestCase):
    def test_long_waits_are_compressed_in_time_order(self) -> None:
        marks = {
            "ready": 1.0,
            "wait-start-2": 30.0,
            "wait-end-2": 40.0,
            "wait-start": 5.0,
            "wait-end": 20.0,
            "end": 50.0,
        }
        self.assertEqual(demo.waits_from_marks(marks), [(5.0, 20.0), (30.0, 40.0)])

    def test_a_short_wait_plays_in_real_time(self) -> None:
        short = demo.WAIT_SHOWN_S * demo.MIN_SPEEDUP - 0.1
        marks = {"ready": 0.0, "wait-start": 2.0, "wait-end": 2.0 + short, "end": 9.0}
        self.assertEqual(demo.waits_from_marks(marks), [])

    def test_an_unclosed_wait_is_ignored(self) -> None:
        self.assertEqual(demo.waits_from_marks({"ready": 0.0, "wait-start": 2.0, "end": 9.0}), [])

    def test_length_removes_the_compressed_time(self) -> None:
        marks = {
            "ready": 1.0,
            "wait-start": 5.0,
            "wait-end": 20.0,
            "wait-start-3": 25.0,
            "wait-end-3": 35.0,
            "end": 41.0,
        }
        expected = 40.0 - (15.0 - demo.WAIT_SHOWN_S) - (10.0 - demo.WAIT_SHOWN_S)
        self.assertAlmostEqual(demo.length_from_marks(marks), expected)

    def test_pace_shortens_only_the_interaction(self) -> None:
        marks = {"ready": 0.0, "wait-start": 4.0, "wait-end": 24.0, "end": 30.0}
        interaction = 30.0 - 20.0
        self.assertAlmostEqual(demo.length_from_marks(marks, 2.0), interaction / 2.0 + demo.WAIT_SHOWN_S)


class HistoryTimeTest(unittest.TestCase):
    def test_messages_of_one_day_are_spaced_and_in_working_hours(self) -> None:
        first = datetime.fromisoformat(demo.history_time(12, 0))
        second = datetime.fromisoformat(demo.history_time(12, 1))
        self.assertEqual((second - first).total_seconds(), demo.HISTORY_MESSAGE_GAP_S)
        self.assertGreaterEqual(first.hour, demo.HISTORY_FIRST_HOUR)
        self.assertLess(first.hour, demo.HISTORY_FIRST_HOUR + 7)

    def test_older_days_come_first(self) -> None:
        self.assertLess(demo.history_time(30), demo.history_time(2))


class StoryboardTest(unittest.TestCase):
    def test_every_split_scene_names_two_recordings_and_has_a_card(self) -> None:
        for scene in demo.STORYBOARD:
            if scene.split:
                self.assertTrue(scene.live)
                self.assertEqual(len(scene.split), 2)
                self.assertIn(scene.name, demo.card_bodies(demo_metrics()))

    def test_the_author_is_named_at_the_start_and_the_end(self) -> None:
        self.assertIn(demo.AUTHOR, demo.STORYBOARD[0].sentences[0])
        self.assertIn(demo.AUTHOR, demo.STORYBOARD[-1].sentences[-1])


def demo_metrics() -> dict[str, str]:
    """Placeholder values for rendering cards in tests."""
    keys = ("recall_at_5", "questions", "abstention_accuracy", "leak_calls", "leaked_rows", "pgtap", "unit_tests")
    return dict.fromkeys(keys, "1")


if __name__ == "__main__":
    unittest.main()


class OnScreenTest(unittest.TestCase):
    def test_every_scene_has_a_storyboard_description(self) -> None:
        self.assertEqual(set(demo.ON_SCREEN), {scene.name for scene in demo.STORYBOARD})
