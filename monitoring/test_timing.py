import unittest
from report import breakdown
from timeline import receive, host


class TimelineTests(unittest.TestCase):
    def test_clocks_and_redaction(self):
        events = []
        receive(b"TIMING plugin 0.000 0\n", lambda: 2100, events)
        receive(b"TIMING private 1.000 0\n", lambda: 2600, events)
        receive(b"TIMING attempt 10.005 0\n", lambda: 2700, events)
        host(dict(type="session", cwd="private"), lambda: 2800, events)
        self.assertNotIn("private", str(events))
        result = breakdown(dict(events=events))
        self.assertEqual(result["plugin_to_attempt"], 600)
        self.assertIsNone(result["first_chunk_to_tool"])

    def test_bound(self):
        events = []
        for _ in range(300):
            receive(b"TIMING submit 2.000 0\n", lambda: 1, events)
        self.assertEqual(len(events), 192)
