import unittest

from form_pairs import application, summarize
from form_stop import summarize as stops


def event(kind, ticks, saves=0, valid=True):
    return dict(kind=kind, ticks=ticks, frequency=10**9, saves=saves, valid=valid)


class FormTests(unittest.TestCase):
    def test_stop_requires_complete_trace_and_no_late_dispatch(self):
        events = [dict(kind=kind, op=op, at=1) for kind, op in
                  [("uia", "bind"), ("scheduler", "read"), ("uia", "read"),
                   ("scheduler", "watch"), ("uia", "watch")]]
        trials = [dict(i=i, dispatch=events, kind="synthetic_button", confirmed=True,
                       stop=10, ack=10+i*10**6, empty=True) for i in range(1, 31)]
        self.assertEqual(stops(trials)["synthetic_p95_ms"], 29)
        trials[0]["confirmed"] = False
        trials[1]["dispatch"] = events[:-1]
        trials[2]["dispatch"] = events + [dict(kind="uia", op="commit", at=11)]
        self.assertEqual(stops(trials)["failed_or_unconfirmed"], [1, 2, 3])
        self.assertIsNone(stops(trials)["synthetic_p95_ms"])

    def test_form(self):
        events = [event("ready", 1), event("change", 3), event("save", 4, 1)]
        self.assertEqual(application(events, 2), ("ok", 3, 4))
        self.assertEqual(application(events, 4)[0], "invalid_clock")
        self.assertEqual(application(events[:2], 2), ("unexpected_or_missing_event", 3, None))
        self.assertEqual(application(events+[event("save", 5, 2)], 2)[0], "duplicate_save")
        self.assertNotEqual(application([events[0], event("change", 3, valid=False), events[2]], 2)[0], "ok")
        self.assertNotEqual(application([events[0], events[2]], 2)[0], "ok")

    def test_ratio_of_pairs_and_missing(self):
        data = [dict(key=k, status="ok", verified_ms=v, first_ms=v/2)
                for k, v in zip(["S1", "N1", "N2", "S2", "N3"], [10, 20, 90, 30, 50])]
        data.append(dict(key="S3", status="timeout", verified_ms=None, first_ms=None))
        report = summarize(data)
        self.assertEqual(report["speedup"], 2.5)
        self.assertEqual(report["paired"], 2)
        self.assertEqual(report["S"]["missing"], 1)
        self.assertEqual(report["S"]["attempts"], 3)
        self.assertEqual(report["S"]["success"], 2)
        self.assertIsNone(report["S"]["tokens"])
        with self.assertRaises(ValueError):
            summarize(data + data[:1])

    def test_empty(self):
        report = summarize([])
        self.assertIsNone(report["speedup"])
        self.assertIsNone(report["cost_per_success"])
        self.assertIsNone(report["N"]["first_p50_ms"])
