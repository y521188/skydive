import unittest
from oracle import first_input, verdict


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

    def test_expansion_and_irrelevant_input_are_not_the_requested_text(self):
        state = {"expanded": 3, "inputs": [["错误", 15]]}
        self.assertIsNone(first_input("王菲", state))
        state["inputs"].append(["王菲", 20])
        self.assertEqual(first_input("王菲", state), 20)
