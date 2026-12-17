import io
import json
import unittest
from unittest.mock import Mock

from paired import collect
from summarize import summarize


def trial(mode, seed, ms, status="ok"):
    return dict(mode=mode, scene="visible", query="王菲", seed=seed, verified_ms=ms,
                first_ms=None, status=status)


class DiagnosticTests(unittest.TestCase):
    def test_pair_before_median_and_count_failures(self):
        result = summarize([
            trial("step", 1, 20), trial("batch", 1, 5),
            trial("step", 2, 100), trial("batch", 2, 100),
            trial("step", 3, 10), trial("batch", 3, None, "timeout"),
            trial("step", 4, 10),
            trial("step", 5, 0), trial("batch", 5, 1),
        ])
        self.assertEqual(result["speedup"], 2.5)
        self.assertEqual(result["paired"], 2)
        self.assertEqual(result["batch"]["success"], 3)
        self.assertEqual(result["batch"]["attempts"], 4)
        self.assertEqual(sum(result["excluded"].values()), 3)
        self.assertIsNone(result["batch"]["first_p50_ms"])

    def test_missing_and_duplicate(self):
        row = trial("step", 1, 100)
        self.assertIsNone(summarize([row])["speedup"])
        with self.assertRaises(ValueError):
            summarize([row, row])

    def test_correct_answer_does_not_override_duplicate_submission(self):
        snap = dict(count=2, inputs=[], expanded=None, titles=["红豆", "如愿"], query="王菲")
        answer = dict(type="final", text="红豆 如愿")
        proc = Mock(stdin=io.BytesIO(), stdout=[b"TRIAL " + json.dumps(snap).encode(),
                                               json.dumps(answer).encode()])
        proc.wait.return_value = 0
        record = collect(proc, dict(query="王菲"))
        self.assertEqual(record["status"], "duplicate")
        self.assertIsNone(record["verified_ms"])
