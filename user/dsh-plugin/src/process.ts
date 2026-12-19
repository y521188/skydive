import type { ChildProcessByStdio } from 'node:child_process'
import type { Interface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'

// On resource exhaustion Node may return before setting up stdio, then emit
// an asynchronous error. Handle that notification only on the failed child.
export function requirePipes(child: ChildProcessByStdio<Writable, Readable, null>, reason:string) {
  if (child.pid && child.stdin && child.stdout) return
  child.on('error',()=>{})
  child.stdin?.on('error',()=>{})
  child.stdout?.on('error',()=>{})
  child.stdin?.end()
  if (child.pid) {
    try { child.kill() } catch { /* EOF also releases a cooperative child. */ }
  }
  throw Error(reason)
}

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
  // readline forwards input errors while open. A late stream error can also
  // arrive after it detaches, including while an abort closes the helper.
  lines.on('error', cancel)
  child.stdout.on('error', cancel)
  child.once('close', () => clearTimeout(deadline))
  signal.addEventListener('abort', cancel, { once:true })
  return {
    get closed() {
      // destroy(error) sets errored before Node emits error on the next tick.
      if (child.stdout.errored) cancel()
      return closed
    },
    close() { shutdown(false) },
  }
}
