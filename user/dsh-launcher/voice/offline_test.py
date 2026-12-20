"""Offline only. No live device backend, model request, or user data."""
import asyncio
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location("worker", Path(__file__).with_name("worker.py"))
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)
from freefall import __version__
from freefall.types import Frame
from freefall.audio import FakeSTT
from freefall.providers.fake import FakeProvider
from freefall.capture.gate import encode_jpeg
from PIL import Image


class Offline(unittest.IsolatedAsyncioTestCase):
    async def test_no_endpoint_override(self):
        with patch.dict(os.environ, {"FREEFALL_DEEPSEEK_BASE_URL":"https://example.org"}):
            with patch.object(w, "consent") as prompt:
                with self.assertRaises((RuntimeError, ValueError)):
                    await w.main()
                prompt.assert_not_called()

    async def test_fresh_brain_and_task_for_each_utterance(self):
        s = w.Session()
        records = []
        def factory(tasks):
            class Brain:
                async def run(self, text):
                    records.append((self, tasks, tasks.active().id, text))
                    if len(records)==1:
                        asyncio.get_running_loop().call_soon(s.spoken, "second")
                    else:
                        s.stop()
                    return MagicMock(error=None)
            return Brain()
        s.spoken("first")
        with patch.object(w, "status"):
            await asyncio.wait_for(s.run_tasks(factory), 2)
        self.assertEqual([r[3] for r in records], ["first","second"])
        self.assertIsNot(records[0][0],records[1][0])
        self.assertIsNot(records[0][1],records[1][1])
        self.assertIsNone(s.brain)

    async def test_missing_key_never_opens_devices(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(w, "consent") as prompt:
            with patch.object(w, "status") as status:
                await w.main()
            prompt.assert_not_called()
            status.assert_called_once_with("missingKey")

    async def test_stop_phrase(self):
        s = w.Session()
        async def chunks():
            for strength in [9000]*8+[0]*8:
                yield strength.to_bytes(2, "little")*1600, 16000
        await w.VoicePipeline(FakeSTT("停止。"), None, on_final=s.spoken, early=True).run(chunks())
        self.assertTrue(s.kill.stopped)
        self.assertTrue(s.pending.empty())

    async def test_models_and_audio_loader(self):
        import microphone
        self.assertTrue(callable(microphone.microphone_chunks))
        self.assertEqual(__version__, "0.3.0")
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY":"fixture"}):
            self.assertEqual(len(w.models(w.Config())), 3)

    async def test_dry_run(self):
        session = w.Session()
        ring, gate = w.FrameRing(2), w.ChangeGate()
        for i, value in enumerate([20,20,200]):
            img = Image.new('RGB',(200,120),(value,)*3)
            keep, changed, score = gate.check(img, i/10)
            if keep:
                ring.push(Frame(encode_jpeg(img),200,120,session.clock.now(),changed=changed,diff=score))
        self.assertEqual(ring.changes, 2)
        backend = w.make_input_backend(False)
        brain = w.Brain(provider=FakeProvider(script='move 50 40\ndone "simulated"\n'),
                        decider=None, ring=ring, clock=session.clock,
                        executor=w.Executor(backend, session.clock, session.kill, live=False),
                        gate=w.SafetyGate(live=False), killswitch=session.kill,
                        config=w.BrainConfig(dry_run=True, platform='windows', verify_done=False),
                        printer=lambda *_: None)
        result = await brain.run("move to the square")
        self.assertFalse(result.error)
        self.assertGreaterEqual(result.commands, 1)

    async def test_busy_does_not_queue_a_second_action(self):
        s = w.Session()
        s.busy = True
        s.spoken("打开记事本")
        self.assertTrue(s.pending.empty())
        s.spoken("stop")
        self.assertTrue(s.kill.stopped)


    async def test_session_closes_all_devices_on_voice_stop(self):
        import microphone
        async def chunks(*_):
            for strength in [9000]*8+[0]*8:
                yield strength.to_bytes(2, "little")*1600, 16000
            await asyncio.sleep(30)
        class Capture:
            def __init__(self, backend, display, clock, ring, **kwargs):
                self.ring = ring
            def start(self):
                self.ring.push(Frame(b"fixture", 100, 100, 0))
            stop = MagicMock()
        monitor = MagicMock(error=None)
        backend = w.make_input_backend(False)
        session = w.Session()
        with (patch.object(w, "models", return_value=(FakeSTT("停止"),None,FakeProvider())),
              patch.object(w, "make_backend"), patch.object(w, "pick_display"),
              patch.object(w, "Capturer", Capture), patch.object(w, "status"),
              patch.object(w, "make_input_backend", return_value=backend),
              patch.object(w, "UserInputMonitor", return_value=monitor),
              patch.object(microphone, "microphone_chunks", chunks)):
            await asyncio.wait_for(session.run(w.Config()), 3)
        self.assertTrue(session.kill.stopped)
        Capture.stop.assert_called_once()
        monitor.stop.assert_called_once()


if __name__ == "__main__":
    unittest.main()
