import { spawn } from 'node:child_process'
import { join } from 'node:path'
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
  const stop = () => { lines.close(); child.kill() }
  child.once('error', stop)
  child.stdin.once('error', stop)
  signal.addEventListener('abort', stop, { once: true })
  const receive = async () => {
    const line = await events.next()
    signal.throwIfAborted()
    if (line.done) throw Error('uia_unavailable')
    return line.value
  }
  const binding = scope.executable ? [scope.executable, scope.title, discover ? 'discover' : 'run'] :
    [String(scope.pid), scope.title]
  child.stdin.write(JSON.stringify(binding) + '\n')
  return {
    receive,
    close() {
      signal.removeEventListener('abort', stop)
      stop()
    },
    async send(command: Command, beforeCommit?: () => Promise<void>): Promise<string> {
      signal.throwIfAborted()
      if (!permits(scope, command)) throw Error('not_allowed')
      const [op, key, text] = command
      const rule = op === 'click' ? scope.click.find(c => c.key === key) : undefined
      child.stdin.write(JSON.stringify([op, key, rule?.check ?? key, rule?.equals ?? text ?? '']) + '\n')
      if (op === 'click' || op === 'set') {
        if (await receive() !== 'ready') throw Error('uia_unavailable')
        if (beforeCommit) await beforeCommit()
        checkWrite?.()
        signal.throwIfAborted()
        child.stdin.write('commit\n')
      }
      const value = JSON.parse(await receive())
      if (typeof value !== 'string') throw Error('uia_unavailable')
      return value
    },
  }
}
