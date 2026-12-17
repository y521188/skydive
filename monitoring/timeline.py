"""Bounded, content-free receipt timeline on the Python driver's clock."""
import re

STAGES = frozenset("""
plugin attempt first_chunk first_output settled http_get http_post headers sent
tool page expand fill submit read released abort edge_start edge_ready context_ready
rust_start rust_reply
""".split())


def receive(line, clock, events):
    if len(events) >= 192 or len(line) > 160:
        return
    match = re.fullmatch(rb"TIMING ([a-z_]+) (\d{1,10}\.\d{3}) (\d{1,9})\r?\n", line)
    if match and (name := match[1].decode()) in STAGES:
        events.append([name, clock(), float(match[2]), int(match[3])])


def host(event, clock, events):
    if len(events) >= 192:
        return
    name = event.get("type")
    if name == "status":
        name = event.get("phase")
    if name in ("session", "turn_start", "step_start", "step_end", "tool_call", "tool_result", "final"):
        events.append([name, clock(), None, 0])
