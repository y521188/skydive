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
    // End input first so cooperative helpers can finish. Cancellation attempts
    // termination immediately, while normal completion allows a one-second grace period.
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
