import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { createInterface } from 'node:readline'
import { runFlow, type Command } from './flow'
import { permits, type Scope } from './edge-flow'

export type WindowsFlow = Scope & { kind: 'windows'; title: string } &
  ({pid: number; executable?: never} | {executable: string; pid?: never})

export async function windowsFlow(scope: WindowsFlow, chunks: AsyncIterable<string> | null, signal: AbortSignal, checkWrite?: () => void) {
  const session = openWindow(scope, signal, !chunks, checkWrite)
  try {
    if (!chunks) return JSON.parse(await session.receive())
    return await runFlow(chunks, command => session.send(command), signal)
  } finally {
    session.close()
  }
}

export function openWindow(scope: WindowsFlow, signal: AbortSignal, discover = false, checkWrite?: () => void) {
  if (discover && !scope.executable) throw Error('discovery_disabled')
  signal.throwIfAborted()
  const child = spawn(join(__dirname, 'skydive-uia.exe'), [], {
    stdio: ['pipe','pipe','ignore'], windowsHide: true, env: { SystemRoot: process.env.SystemRoot },
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const events = lines[Symbol.asyncIterator]()
  const state = lifecycle(child,lines,signal)
  const receive = async () => {
    const line = await events.next()
    signal.throwIfAborted()
    if (state.closed || line.done) throw Error('uia_unavailable')
    return line.value
  }
  const binding = scope.executable ? [scope.executable, scope.title, discover ? 'discover' : 'run'] :
    [String(scope.pid), scope.title]
  child.stdin.write(JSON.stringify(binding) + '\n')
  return {
    receive,
    close: state.close,
    async send(command: Command, beforeCommit?: () => Promise<void>): Promise<string> {
      signal.throwIfAborted()
      if (state.closed) throw Error('uia_unavailable')
      if (!permits(scope, command)) throw Error('not_allowed')
      const [op, key, text] = command
      const rule = op === 'click' ? scope.click.find(c => c.key === key) : undefined
      child.stdin.write(JSON.stringify([op, key, rule?.check ?? key, rule?.equals ?? text ?? '']) + '\n')
      if (op === 'click' || op === 'set') {
        if (await receive() !== 'ready') throw Error('uia_unavailable')
        if (beforeCommit) await beforeCommit()
        checkWrite?.()
        signal.throwIfAborted()
        if (state.closed) throw Error('uia_unavailable')
        child.stdin.write('commit\n')
      }
      const value = JSON.parse(await receive())
      if (typeof value !== 'string') throw Error('uia_unavailable')
      return value
    },
  }
}

function lifecycle(child: ChildProcessByStdio<Writable, Readable, null>,
                   lines: ReturnType<typeof createInterface>, signal: AbortSignal) {
  let closed = false
  let deadline: NodeJS.Timeout | undefined
  const shutdown = (immediate: boolean) => {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', cancel)
    lines.close()
    // EOF terminates the command loop and cannot authorize a pending write.
    // A failed kill emits 'error' synchronously on Windows. Never kill recursively.
    child.stdin.end()
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
    if (immediate) child.kill()
    else deadline = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }, 1000)
  }
  const cancel = () => shutdown(true)
  child.on('error', cancel)
  child.stdin.on('error', cancel)
  child.once('close', () => clearTimeout(deadline))
  signal.addEventListener('abort', cancel, { once: true })
  return { get closed() { return closed }, close() { shutdown(false) } }
}
