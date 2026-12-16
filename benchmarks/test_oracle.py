import unittest
from oracle import verdict


class SearchTest(unittest.TestCase):
    def test_terminal_states(self):
        valid = dict(query="王菲", count=1, titles=["红豆", "如愿"])
        for outcome, change in [
            ("ok", {}), ("missing", {"count": 0}), ("duplicate", {"count": 2}),
            ("wrong_query", {"query": "陈奕迅"}), ("wrong_result", {"titles": ["如愿"]}),
        ]:
            with self.subTest(outcome=outcome):
                self.assertEqual(verdict("王菲", valid | change), outcome)
        self.assertEqual(verdict("王菲", valid, timed_out=True), "timeout")
