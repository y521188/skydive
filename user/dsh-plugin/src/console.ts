import type { Interface } from 'node:readline'

type Run = (text: string, signal: AbortSignal) => Promise<string>
type Output = (event: { type: string; text?: string }) => void

export function consoleLoop(lines: Interface, lifetime: AbortSignal, run: Run, write: Output,
                            idleMs = 300000, turnMs = 75000) {
  return new Promise<number>(resolve => {
    let active: AbortController | undefined
    let closed = false
    let timer: NodeJS.Timeout
    const stop = () => active?.abort()
    function close() {
      if (closed) return
      closed = true
      clearTimeout(timer)
      lifetime.removeEventListener('abort', close)
      process.off('SIGINT', close)
      lines.close()
      if (active) stop()
      else resolve(0)
    }
    function idle() { timer = setTimeout(close, idleMs) }
    async function accept(input: string) {
      const text = input.trim()
      if (closed || !text) return
      if (text === '/quit') return close()
      if (text === '/stop') return stop()
      if (active) return write({ type: 'busy' })
      if (text.length > 2048 || text.startsWith('/')) return write({ type: 'invalid' })
      clearTimeout(timer)
      active = new AbortController()
      timer = setTimeout(stop, turnMs)
      let code = 0
      try {
        const answer = await run(text, active.signal)
        active.signal.throwIfAborted()
        write({ type: 'answer', text: answer })
      } catch (e) {
        code = 1
        write({ type: e instanceof Error && e.message === 'submission_outcome_unknown'
          ? e.message : active.signal.aborted ? 'cancelled' : 'turn_failed' })
      } finally {
        clearTimeout(timer)
        active = undefined
        if (closed) resolve(code)
        else idle()
      }
    }
    lines.on('line', accept)
    lines.once('close', close)
    lines.once('SIGINT', close)
    process.once('SIGINT', close)
    lifetime.addEventListener('abort', close, { once: true })
    if (lifetime.aborted) return close()
    idle()
    write({ type: 'ready' })
  })
}
