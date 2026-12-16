"""Independent terminal-state check for the resettable local search page."""

CATALOG = {
    "周杰伦": ["晴天", "七里香"],
    "陈奕迅": ["十年", "孤勇者"],
    "王菲": ["红豆", "如愿"],
}


def verdict(expected, snapshot, *, timed_out=False):
    if timed_out:
        return "timeout"
    if not snapshot.get("count"):
        return "missing"
    if snapshot["count"] != 1:
        return "duplicate"
    if not expected or expected not in CATALOG or snapshot.get("query") != expected:
        return "wrong_query"
    if snapshot.get("titles") != CATALOG[expected]:
        return "wrong_result"
    return "ok"


def first_input(expected, snapshot):
    """Ignore unrelated text. Completion and expansion have separate clocks."""
    return next((at for value, at in snapshot["inputs"] if value == expected), None)
