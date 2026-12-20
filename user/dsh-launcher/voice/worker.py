"""Skydive opt-in desktop session using Freefall 0.3 and the DSH microphone source."""
import asyncio
import ctypes
import os
from pathlib import Path
import sys
import threading

ROOT = Path(__file__).resolve().parent / "dist"
sys.path[:0] = [str(ROOT), str(ROOT / "lib")]

from freefall.act.backend import make_input_backend
from freefall.act.executor import Executor
from freefall.act.interrupt import UserInputMonitor
from freefall.audio import VoicePipeline, make_stt
from freefall.audio.utterance import is_stop
from freefall.brain import Brain, BrainConfig
from freefall.capture import FrameRing, ChangeGate
from freefall.capture.backends import make_backend
from freefall.capture.capturer import Capturer
from freefall.capture.displays import cursor_position, pick_display
from freefall.clock import SessionClock
from freefall.config import Config
from freefall.decide import get_decider
from freefall.providers import get_provider
from freefall.providers._http import aclose_all
from freefall.safety import KillSwitch, SafetyGate
from freefall.tasks import TaskStore


def status(name):
    print(name, file=sys.__stdout__, flush=True)


def consent():
    message = ("开启本次 Freefall 桌面控制？\n\n持续采集麦克风和鼠标所在显示器。"
               "语音及必要画面会发送到 DeepSeek，可能计费。"
               "模型可通过鼠标键盘操作整个桌面，可能误操作或泄露信息。"
               "\n\n请先关闭敏感内容。连按两次 Esc 或点击 DSH 停止。")
    return ctypes.windll.user32.MessageBoxW(None, message, "Skydive · Freefall", 0x40134) == 6


def models(cfg):
    return (make_stt("deepseek:asr", cfg),
            get_decider("structured:deepseek:deepseek-flash", cfg),
            get_provider("deepseek:deepseek-flash", cfg))


class Session:
    def __init__(self):
        self.clock = SessionClock()
        self.kill = KillSwitch()
        self.end = asyncio.Event()
        self.loop = asyncio.get_running_loop()
        self.pending = asyncio.Queue(maxsize=1)
        self.busy = False
        self.executor = None
        self.brain = None

    def stop(self):
        self.kill.trigger("stop")
        self.loop.call_soon_threadsafe(self.end.set)

    def spoken(self, text):
        if is_stop(text):
            self.stop()
        elif not self.kill.stopped and text.strip() and not self.busy and self.pending.empty():
            self.pending.put_nowait(text)

    async def run_tasks(self, create_brain):
        while not self.kill.stopped:
            text = await self.pending.get()
            if self.kill.stopped:
                return
            self.busy = True
            status("working")
            tasks = TaskStore()
            try:
                self.brain = create_brain(tasks)
                self.brain.note_task_id = tasks.add(text, activate=True).id
                result = await self.brain.run(text)
                if result.error:
                    raise RuntimeError("planner failed")
            finally:
                self.brain = None
                tasks.close()
                self.busy = False
            if not self.kill.stopped:
                status("listening")

    async def listen(self, stt):
        from microphone import microphone_chunks, microphone_device
        chunks = microphone_chunks(16000, 100, microphone_device())
        async def stream():
            ready = False
            async for chunk in chunks:
                if self.kill.stopped:
                    return
                if pipeline.stt_failures:
                    raise RuntimeError('transcription failed')
                pipeline.events.clear()
                if not ready:
                    ready = True
                    status("listening")
                yield chunk
        pipeline = VoicePipeline(stt, None, early=True, on_final=self.spoken, partial_every_s=float("inf"))
        try:
            await pipeline.run(stream())
        finally:
            await chunks.aclose()

    async def run(self, cfg):
        stt, decider, provider = models(cfg)
        ring = FrameRing(cfg.ring_size)
        capture = Capturer(make_backend("auto", cfg.exclude_bundle_ids), pick_display(cfg.display),
                           self.clock, ring, fps=cfg.fps, max_edge=cfg.max_edge,
                           jpeg_quality=cfg.jpeg_quality, gate=ChangeGate(cfg.change_threshold, cfg.heartbeat_s),
                           on_capture_lost=self.stop)
        self.executor = Executor(make_input_backend(True), self.clock, self.kill, live=True)
        def create_brain(tasks):
            gate = SafetyGate(decider, live=True, platform="windows", mode="mutating",
                          confirmations=True, fast_path=False)
            return Brain(provider=provider, decider=decider, ring=ring, executor=self.executor,
                      gate=gate, clock=self.clock, tasks=tasks, killswitch=self.kill,
                      cursor=cursor_position, user_idle=monitor.idle_for, printer=lambda *_: None,
                      config=BrainConfig(dry_run=False, platform="windows", draw=False,
                                         max_turns=cfg.turns_for("drive"), max_seconds=cfg.max_seconds,
                                         max_tokens=cfg.max_tokens, frames_per_turn=cfg.frames_per_turn))
        def interrupt(kind, keycode, at):
            brain = self.brain
            if brain is not None:
                self.loop.call_soon_threadsafe(brain.interrupt, "user "+kind, keycode, at)
        monitor = UserInputMonitor(self.kill, on_user_input=interrupt, on_kill=self.stop)
        jobs = []
        try:
            monitor.start()
            if monitor.error or self.kill.stopped:
                raise RuntimeError("stop monitor unavailable")
            capture.start()
            if not await ring.wait_first(timeout=5) or self.kill.stopped:
                raise RuntimeError("screen unavailable")
            jobs = [asyncio.create_task(coro) for coro in
                    (self.end.wait(), self.listen(stt), self.run_tasks(create_brain))]
            done, _ = await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
            for job in done:
                job.result()
            if not self.kill.stopped:
                raise RuntimeError("unexpected shutdown")
        finally:
            self.stop()
            self.executor.release_all()
            for job in jobs:
                job.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)
            monitor.stop()
            capture.stop()
            await aclose_all()


async def main():
    cfg = Config()
    if cfg.base_url("deepseek") != "https://api.deepseek.com":
        raise RuntimeError("unexpected model endpoint")
    if not cfg.api_key("deepseek"):
        status("missingKey")
        return
    session = Session()
    def watch_host():
        try:
            os.read(0, 1)
        finally:
            session.stop()
    threading.Thread(target=watch_host, daemon=True).start()
    if not consent() or session.kill.stopped:
        return
    status("starting")
    await session.run(cfg)


if __name__ == "__main__":
    sys.stdout = sys.stderr
    asyncio.run(main())
