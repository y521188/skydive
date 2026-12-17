"""Summarize a single batch search on the Python receipt clock."""
import json
from pathlib import Path
import sys


def breakdown(record):
    points = {"submit_task": 0}
    for name, received, _, _ in record.get("events", []):
        points.setdefault(name, received)
    points.update(action=record.get("first_ms"), verified=record.get("verified_ms"),
                  answer=record.get("answer_ms"))
    stages = "submit_task plugin attempt first_chunk tool page action verified released answer".split()
    result = {}
    for start, end in zip(stages, stages[1:]):
        a, b = points.get(start), points.get(end)
        result[f"{start}_to_{end}"] = round(b-a, 2) if None not in (a, b) and b >= a else None
    return result


if __name__ == "__main__":
    for path in sys.argv[1:]:
        print(json.dumps(breakdown(json.loads(Path(path).read_text(encoding="utf8")))))
