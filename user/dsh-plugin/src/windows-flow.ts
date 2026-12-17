import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { runFlow } from './flow'
import { permits, type Scope } from './edge-flow'

export type WindowsFlow = Scope & { kind: 'windows'; title: string } &
  ({pid: number; executable?: never} | {executable: string; pid?: never})

export async function windowsFlow(scope: WindowsFlow, chunks: AsyncIterable<string> | null, signal: AbortSignal) {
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
  try {
    const binding = scope.executable ? [scope.executable, scope.title, chunks ? 'run' : 'discover'] :
      [String(scope.pid), scope.title]
    child.stdin.write(JSON.stringify(binding) + '\n')
    if (!chunks) {
      if (!scope.executable) throw Error('discovery_disabled')
      return JSON.parse(await receive())
    }
    return await runFlow(chunks, async command => {
      if (!permits(scope, command)) throw Error('not_allowed')
      const [op, key, text] = command
      const rule = op === 'click' ? scope.click.find(c => c.key === key) : undefined
      child.stdin.write(JSON.stringify([op, key, rule?.check ?? key, rule?.equals ?? text ?? '']) + '\n')
      if (op === 'click' || op === 'set') {
        if (await receive() !== 'ready') throw Error('uia_unavailable')
        signal.throwIfAborted()
        child.stdin.write('commit\n')
      }
      const value = JSON.parse(await receive())
      if (typeof value !== 'string') throw Error('uia_unavailable')
      return value
    }, signal)
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
