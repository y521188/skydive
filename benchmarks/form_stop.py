"""Offline cancellation diagnostics, never GUI button or voice acceptance."""
import json
import math
from pathlib import Path
import sys


def summarize(rows):
    if [r["i"] for r in rows] != list(range(1, 31)):
        raise ValueError("need all thirty probes in order")
    delays = []
    failed = []
    for r in rows:
        if r["kind"] != "synthetic_button":
            raise ValueError("unexpected source")
        events = r["dispatch"]
        ops = [(e["kind"], e["op"]) for e in events]
        expected = [("uia", "bind"), ("scheduler", "read"), ("uia", "read"),
                    ("scheduler", "watch"), ("uia", "watch")]
        if (not r["confirmed"] or not r.get("empty") or ops != expected
                or int(r["ack"]) < int(r["stop"])
                or any(int(e["at"]) >= int(r["stop"]) for e in events)):
            failed.append(r["i"])
            continue
        delays.append((int(r["ack"]) - int(r["stop"])) / 1e6)
    return dict(synthetic_confirmed=len(delays), failed_or_unconfirmed=failed,
                synthetic_p95_ms=None if failed else sorted(delays)[math.ceil(.95 * len(delays))-1],
                gui_stop_p95_ms=None, voice_stop_p95_ms=None)


if __name__ == "__main__":
    root = Path(sys.argv[1])
    print(json.dumps(summarize([json.loads((root / f"{i}.json").read_text()) for i in range(1, 31)])))
