"""One diagnostic trial, with explicit opt-in for real DSH usage."""
import json
import os
from pathlib import Path
import subprocess
import threading
import sys
import time

from oracle import CATALOG, verdict, first_input

ROOT = Path(__file__).resolve().parent
HOME = ROOT / "runs" / "paired"
sys.path.insert(0, str(ROOT.parent))
from monitoring.timeline import host, receive


def directory_for(config):
    if "edge" in config:
        return ROOT / "runs" / "flash-low" / config["edge"]
    return ROOT / "runs" / "timing" if config.get("timing") else HOME


def launch(exe, config):
    loader = exe.parent / "resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js"
    directory = directory_for(config)
    model = dict(provider="deepseek-account", model="deepseek-flash")
    if "edge" in config:
        model["reasoningEffort"] = "low"
    patch = directory / f"{config['scene']}-{config['seed']}-{config['mode']}.yml"
    patch.write_text(json.dumps([
        *[dict(id=name, disabled=False) for name in ("credentials", "authorization", "deepseek-account")],
        dict(id="agent-default-model", name="@deepseek-ai/dsh-agent-default-model",
             config=model),
        dict(insert=[dict(id="search-trial", name=(ROOT / "trial.cjs").as_posix(), config=config)]),
    ]), encoding="utf8")
    return subprocess.Popen(
        [exe, "--expose-internals", loader, "headless", "--patch", patch, "--json",
         "--permission-mode", "read-only", "-"], cwd=HOME, stdin=subprocess.PIPE,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=dict(os.environ, ELECTRON_RUN_AS_NODE="1"))


def collect(proc, config):
    query = config["query"]
    prompt = (f"只使用 skydive_search，query 参数为{query}。每收到 CONTINUE 就用相同参数再调用一次。"
              "收到标题后按顺序仅返回前两首曲名。出错就停止。禁止猜测、打开文件、执行命令或使用其他工具。")
    start = time.monotonic()
    proc.stdin.write(prompt.encode())
    proc.stdin.close()
    elapsed = lambda: round((time.monotonic() - start) * 1000, 2)
    record = dict(**config, calls=0, steps=0, snapshots=[], first_ms=None, verified_ms=None,
                  answer_ms=None, error=False, answer_ok=False)
    if config.get("timing"):
        record["events"] = []
    for line in proc.stdout:
        if line.startswith(b"TIMING "):
            if "events" in record:
                receive(line, elapsed, record["events"])
            continue
        if line.startswith(b"TRIAL "):
            snap = json.loads(line[6:])
            record["snapshots"].append([elapsed(), snap])
            if record["first_ms"] is None and (snap["expanded"] is not None or first_input(query, snap) is not None):
                record["first_ms"] = elapsed()
            if verdict(query, snap) == "ok":
                record["verified_ms"] = elapsed()
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if "events" in record:
            host(event, elapsed, record["events"])
        if event.get("type") == "tool_call":
            record["calls"] += 1
            record["error"] |= event["tool"] != "skydive_search"
        if event.get("status") == "error":
            record["error"] = True
        if event.get("phase") == "step_start":
            record["steps"] += 1
        if event.get("type") == "final":
            record["answer_ms"] = elapsed()
            a, b = CATALOG[query]
            text = event.get("text", "")
            record["answer_ok"] = 0 <= text.find(a) < text.find(b)
    code = proc.wait()
    last = record["snapshots"][-1][1] if record["snapshots"] else {}
    status = verdict(query, last, timed_out=elapsed() >= 75000)
    if status == "ok" and (code or record["error"] or not record["answer_ok"]):
        status = "host_or_answer_error"
    return dict(**record, status=status, exit=code)


def run(exe, scene, mode, seed, timing=False, edge=None):
    config = dict(scene=scene, mode=mode, seed=seed, query="王菲")
    if edge is not None:
        if edge not in ("cold", "warm") or mode != "batch":
            raise ValueError("Edge diagnostics require batch and cold or warm")
        config.update(edge=edge, prewarm=edge == "warm", effort="low")
        timing = True
    HOME.mkdir(exist_ok=True, parents=True)
    if timing:
        config["timing"] = True
    directory = directory_for(config)
    directory.mkdir(exist_ok=True, parents=True)
    path = directory / f"{scene}-{seed}-{mode}.json"
    with path.open("x", encoding="utf8") as output:
        failure = dict(**config, status="host_failure", first_ms=None, verified_ms=None)
        json.dump(failure, output)
    proc = launch(exe, config)
    timer = threading.Timer(75, proc.kill)
    timer.start()
    try:
        record = collect(proc, config)
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf8")
        temp.replace(path)
        print({k: v for k, v in record.items() if k not in ("snapshots", "query")}, flush=True)
    finally:
        timer.cancel()
        if proc.poll() is None:
            proc.kill()
            proc.wait()


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", type=Path, required=True, help="DeepSeek Harness.exe (uses account quota)")
    parser.add_argument("--timing", action="store_true", help="record diagnostic stage clocks separately")
    parser.add_argument("--edge", choices=["cold", "warm"], help="separate Flash Low batch timing run")
    parser.add_argument("scene", choices=["visible", "delayed"])
    parser.add_argument("mode", choices=["step", "batch"])
    parser.add_argument("seed", type=int)
    args = parser.parse_args()
    run(args.live.resolve(strict=True), args.scene, args.mode, args.seed, args.timing, args.edge)
