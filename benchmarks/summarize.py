"""Summarize one Windows diagnostic run. Never pool scenes or infer a price."""
from collections import Counter
import json
from statistics import median

from paired import HOME


def summarize(rows):
    if len({(row["scene"], row["query"]) for row in rows}) != 1:
        raise ValueError("one scene and query required")
    groups = {mode: {} for mode in ("step", "batch")}
    for row in rows:
        group = groups[row["mode"]]
        if row["seed"] in group:
            raise ValueError("duplicate trial")
        group[row["seed"]] = row

    sides = {}
    for mode, group in groups.items():
        attempts = list(group.values())
        first = [r["first_ms"] for r in attempts if r["first_ms"] is not None]
        sides[mode] = dict(success=sum(r["status"] == "ok" for r in attempts),
                           attempts=len(attempts), first_p50_ms=median(first) if first else None,
                           first_samples=len(first), first_missing=len(attempts) - len(first),
                           outcomes=dict(Counter(r["status"] for r in attempts)))
    ratios, excluded = [], Counter()
    for seed in groups["step"].keys() | groups["batch"].keys():
        pair = [group.get(seed) for group in groups.values()]
        if not all(pair):
            excluded["missing_side"] += 1
        elif any(r["status"] != "ok" for r in pair):
            excluded["failed"] += 1
        elif any(r["verified_ms"] is None or r["verified_ms"] <= 0 for r in pair):
            excluded["missing_or_nonpositive_clock"] += 1
        else:
            ratios.append(pair[0]["verified_ms"] / pair[1]["verified_ms"])
    return dict(**sides, paired=len(ratios), excluded=dict(excluded),
                speedup=median(ratios) if ratios else None,
                cost_per_success="不可计算，账号计费未知",
                stop_p95_ms="不可计算，未接入按钮或语音停止专项")


if __name__ == "__main__":
    for scene in ("visible", "delayed"):
        trials = [json.loads(p.read_text(encoding="utf8")) for p in HOME.glob(f"{scene}-*.json")]
        if trials:
            print(scene, json.dumps(summarize(trials), ensure_ascii=False))
