import type { ChildProcessByStdio } from 'node:child_process'
import type { Interface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'

export function shutdownProcess(child: ChildProcessByStdio<Writable, Readable, null>,
                                lines: Interface, signal: AbortSignal) {
  let closed = false
  let deadline: NodeJS.Timeout | undefined
  const shutdown = (immediate: boolean) => {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', cancel)
    lines.close()
    // EOF is safe after normal completion. Cancellation attempts a kill first,
    // then still sends EOF so an OS denial does not leave protocol work queued.
    child.stdin.end()
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
    if (immediate) {
      try { child.kill() } catch {}
    } else deadline = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill() } catch {}
      }
    }, 1000)
  }
  const cancel = () => shutdown(true)
  child.on('error', cancel)
  child.stdin.on('error', cancel)
  child.once('close', () => clearTimeout(deadline))
  signal.addEventListener('abort', cancel, { once:true })
  return { get closed() { return closed }, close() { shutdown(false) } }
}
