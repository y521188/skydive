"""Read the Windows restricted-planning comparison. No model requests."""
import json
import re
import sys
from pathlib import Path
from statistics import median


def rows(file):
    return [json.loads(line) for line in file.read_text(encoding="utf-8-sig").splitlines() if line]


def point(event):
    return event["ticks"] * 10**9 // event["frequency"]


def application(events, submit):
    """Only the independent form can prove the first edit and the one valid save."""
    if not events or events[0].get("kind") != "ready":
        return "missing_ready", None, None
    pattern = [(e["kind"], e["valid"], e["saves"]) for e in events]
    if pattern[0] != ("ready", True, 0):
        return "initial_state", None, None
    if any(type(e.get("ticks")) is not int or type(e.get("frequency")) is not int
           or e["frequency"] <= 0 or e["frequency"] != events[0]["frequency"] for e in events):
        return "invalid_clock", None, None
    changes = [e for e in events if e["kind"] == "change" and e["valid"]]
    first = point(changes[0]) if changes else None
    if sum(e["kind"] == "save" for e in events) > 1:
        return "duplicate_save", first, None
    if pattern[1:] != [("change", True, 0), ("save", True, 1)]:
        return "unexpected_or_missing_event", first, None
    end = point(events[-1])
    if not point(events[0]) < submit < first <= end:
        return "invalid_clock", None, None
    return "ok", first, end


def trial(root, key, trace, supervisor, meter):
    events = [e for e in trace if e.get("round") == key]
    task = [e for e in events if e.get("probe") is False]
    starts = [int(e["submit"]) for e in task if "submit" in e]
    record = {"key": key, "status": "incomplete", "first_ms": None, "verified_ms": None}
    if len(starts) != 1:
        return record
    start, = starts
    form = root / (key + "-form.jsonl")
    if not form.exists():
        return record
    state, first, end = application(rows(form), start)
    record["status"] = state
    if first is not None and first > start:
        record["first_ms"] = (first - start) / 1e6
    if state != "ok":
        return record
    pair = [e for e in meter if e["round"] == key]
    if len(pair) != 2 or [e["event"] for e in pair] != ["attempt", "response"]:
        return dict(record, status="meter_missing")
    if (pair[0]["provider"], pair[0]["model"], pair[0]["effort"]) != ("deepseek-account", "deepseek-flash", "low"):
        raise ValueError("wrong model")
    response = pair[1]
    record.update(usage=response.get("usage"), planner_ms=response.get("ms"))
    for probe in (True, False):
        phase = [e for e in events if e.get("probe") is probe]
        flow = [e["event"] for e in phase if "event" in e and e["event"] != "user/message"]
        if flow != ["turn/start", "tool/call", "tool/result", "turn/end"]:
            return dict(record, status="unexpected_dispatch")
        done = [e for e in phase if e.get("finished")]
        if (len(done) != 1 or not done[0]["ok"] or done[0]["calls"] != 1
                or any(e.get("error") for e in phase) or [e["result"] for e in phase if "result" in e] != [True]):
            return dict(record, status="unconfirmed")
    marks = {e["event"]: int(e["ns"]) for e in task if "event" in e}
    if not start <= marks["turn/start"] <= marks["tool/call"] <= first <= end <= marks["tool/result"] <= marks["turn/end"]:
        return dict(record, status="unaligned", first_ms=None)
    checks = [e for e in supervisor if e.get("round") == key]
    if (len(checks) != 2 or not checks[0].get("ready") or not checks[1].get("checked")
            or not checks[0]["before"] <= point(rows(form)[0]) <= checks[0]["ns"]
            or not checks[0]["ns"] < start < end <= checks[1]["ns"] or not response["ok"]):
        return dict(record, status="missing_check")
    return dict(record, verified_ms=(end - start) / 1e6, tool_ms=(marks["tool/result"] - marks["tool/call"]) / 1e6)


def summarize(records):
    groups = {}
    for r in records:
        if not re.fullmatch(r"[NS](?:[1-9]|[12]\d|30)", r["key"]) or r["key"] in groups:
            raise ValueError("unknown or duplicate attempt")
        groups[r["key"]] = r
    result = {}
    for side in "NS":
        group = [v for k, v in groups.items() if k.startswith(side)]
        success = [v for v in group if v["status"] == "ok"]
        first = [v["first_ms"] for v in group if v["first_ms"] is not None]
        usage = [(v.get("usage") or {}).get("totalTokens") for v in group]
        result[side] = dict(attempts=len(group), success=len(success), first_samples=len(first),
                            missing=len(group)-len(first), first_p50_ms=median(first) if first else None,
                            verified_p50_ms=median(v["verified_ms"] for v in success) if success else None,
                            tokens=sum(usage) if usage and None not in usage else None)
    ratios = []
    for i in range(1, 31):
        pair = [groups.get(side+str(i)) for side in "NS"]
        if all(v and v["status"] == "ok" and (v["verified_ms"] or 0) > 0 for v in pair):
            ratios.append(pair[0]["verified_ms"] / pair[1]["verified_ms"])
    return dict(result, paired=len(ratios), missing_or_failed_pairs=30-len(ratios),
                speedup=median(ratios) if ratios else None, cost_per_success=None, stop_p95_ms=None)


def load(root):
    supervisor = rows(root/"supervisor.jsonl")
    meter = rows(root/"meter.jsonl")
    traces = {s: rows(root/(s+".jsonl")) for s in "NS"}
    keys = [e["round"] for e in meter if e["event"] == "attempt"]
    if sorted(keys) != sorted(p.stem for p in root.glob("*.attempt")):
        raise ValueError("ledger mismatch")
    order = [s+str(i) for i in range(1, 31) for s in ("NS" if i % 2 else "SN")]
    if keys != order[:len(keys)]:
        raise ValueError("unexpected trial order")
    records = [trial(root, k, traces[k[0]], supervisor, meter) for k in keys]
    summary = summarize(records)
    summary["sample_complete"] = len(keys) == 60
    return dict(summary=summary, trials=records)


if __name__ == "__main__":
    print(json.dumps(load(Path(sys.argv[1])), indent=2))
