import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { requirePipes } from './process'

export async function acquireStopKey(controller: AbortController, signal: AbortSignal) {
  signal.throwIfAborted()
  const child = spawn(join(__dirname, 'skydive-stop.exe'), [], {
    windowsHide:true, stdio:['pipe','pipe','ignore'], env:{SystemRoot:process.env.SystemRoot},
  })
  requirePipes(child,'stop_key_unavailable')
  let closing = false
  const events = createInterface({ input:child.stdout })
  const closed = new Promise<void>(resolve => child.once('close', () => {
    if (!closing) controller.abort()
    resolve()
  }))
  const release = async () => {
    closing = true
    child.stdin.end()
    const kill = setTimeout(() => child.kill(), 1000)
    try { await closed } finally { clearTimeout(kill); events.close() }
  }
  let cancel!: () => void
  try {
    await new Promise<void>((resolve, reject) => {
      const failed = () => {
        if (!closing) controller.abort()
        reject(Error('stop_key_unavailable'))
      }
      cancel = () => reject(Error('cancelled'))
      signal.addEventListener('abort', cancel, {once:true})
      child.once('error', failed)
      child.stdin.once('error', failed)
      // A broken output pipe may have lost a stop even during release.
      const outputFailed = () => {
        controller.abort()
        reject(Error('stop_key_unavailable'))
      }
      events.on('error', outputFailed)
      child.stdout.on('error', outputFailed)
      events.once('close', failed)
      let ready = false
      events.on('line', line => {
        // Closing stdin does not discard a stop already queued on stdout.
        if (ready && line === 'stop') return controller.abort()
        if (ready || line !== 'ready') return failed()
        ready = true
        resolve()
      })
    })
    if (child.stdout.errored) {
      controller.abort()
      throw Error('stop_key_unavailable')
    }
    signal.throwIfAborted()
    return release
  } catch {
    await release()
    if (signal.aborted && !controller.signal.aborted) signal.throwIfAborted()
    throw Error('stop_key_unavailable')
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
