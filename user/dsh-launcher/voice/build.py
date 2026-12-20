"""Build the optional offline source bundle from pinned, unmodified upstream archives."""
from hashlib import sha256
from pathlib import Path
import argparse
import shutil
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
CORE = 'ca488b2ea20a59b98bfa967640b71a05be62c1db9664fefc1bfb7f037b93cbf0'
BRIDGE = 'e085fae54307f75c3793771c4b05fc29715028ad2cf04ca7007cc92b30acdc56'


def archive(path, digest):
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Unexpected upstream archive: {path.name}')
    return ZipFile(path)


def build(refs, destination):
    with archive(refs/'freefall.zip', CORE) as core, archive(refs/'dsh-freefall-voice.zip', BRIDGE) as bridge:
        source = bridge.read('dsh-freefall-voice-main/runtime/voice_worker.py').decode('utf-8')
        mic = source[source.index('def microphone_device()'):source.index('async def desktop_worker()')]
        destination.mkdir(parents=True, exist_ok=False)
        for item in core.namelist():
            if not item.startswith('freefall-main/src/freefall/') or item.endswith('/'):
                continue
            target = destination / item.removeprefix('freefall-main/src/')
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(core.read(item))
        (destination/'LICENSE.freefall').write_bytes(core.read('freefall-main/LICENSE'))
        # Keep the DSH PortAudio implementation. Bound buffering and fail on
        # overload rather than acting on stale speech after a slow provider.
        mic = mic.replace('asyncio.Queue()', 'asyncio.Queue(maxsize=40)')
        mic = mic.replace('loop.call_soon_threadsafe(queue.put_nowait,', 'loop.call_soon_threadsafe(put,')
        mic = mic.replace('    def callback(', '''    def put(value):
        if queue.full():
            queue.get_nowait()
            queue.put_nowait(None)
        else:
            queue.put_nowait(value)

    def callback(''')
        mic = mic.replace('            if isinstance(value, sd.CallbackAbort):', '''            if value is None:
                raise RuntimeError("audio backlog")
            if isinstance(value, sd.CallbackAbort):''')
        header = """# Adapted from Carlsir/dsh-freefall-voice. See LICENSE.dsh-freefall-voice.
import asyncio
import os
import sounddevice as sd

def emit(*args, **kwargs):
    raise RuntimeError("microphone discontinuity")

"""
        (destination/'microphone.py').write_text(header+mic, encoding='utf-8')
        shutil.copyfile(HERE/'LICENSE.dsh-freefall-voice', destination/'LICENSE.dsh-freefall-voice')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('archives', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    build(args.archives, args.destination)
