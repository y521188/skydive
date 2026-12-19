import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { createInterface } from 'node:readline'
import { runFlow, writes, type Command, type NativeAction } from './flow'
import { shutdownProcess } from './process'
import { permits, type Scope } from './edge-flow'
import { selectedBinding, type Selection, type Region } from './selection'

export type WindowsFlow = Scope & { kind: 'windows'; title: string; nativeTitle?: boolean; actions?: NativeAction[]; region?:Region } & (
  {pid: number; executable?: never; selection?: never} |
  {executable: string; pid?: never; selection?: never} |
  {selection: Selection; pid?: never; executable?: never})

export async function windowsFlow(scope: WindowsFlow, chunks: AsyncIterable<string> | null, signal: AbortSignal,
                                  checkWrite?: () => void, standby?: WindowStandby) {
  const session = openWindow(scope, signal, !chunks, checkWrite, standby)
  try {
    if (!chunks) return JSON.parse(await session.receive())
    return await runFlow(chunks, command => session.send(command), signal)
  } finally {
    session.close()
  }
}

type Helper = ChildProcessByStdio<Writable, Readable, null>
function launch(args: string[]): Helper {
  const child = spawn(join(__dirname, 'skydive-uia.exe'), args, {
    stdio: ['pipe','pipe','ignore'], windowsHide: true, env: { SystemRoot: process.env.SystemRoot },
  })
  // On EMFILE/ENFILE Node may queue an error before creating either pipe.
  // Report failure here and handle the deferred notification on this child only.
  if (!child.pid || !child.stdin || !child.stdout) {
    child.on('error', () => {})
    child.stdin?.on('error', () => {})
    child.stdin?.end()
    if (child.pid) child.kill()
    throw Error('uia_unavailable')
  }
  return child
}

// One unbound helper per registration. A task takes ownership permanently.
export class WindowStandby {
  private idle?: { child: Helper; until: number; timer: NodeJS.Timeout; closed: Promise<void> }
  private disposed = false

  prepare() {
    if (this.disposed || this.idle) return
    const until = performance.now() + 15000
    let child: Helper
    try { child = launch(['--prewarm']) } catch { return }
    const retire = () => {
      if (this.idle?.child === child) void this.discard()
    }
    const closed = new Promise<void>(resolve => child.once('close', () => {
      retire()
      resolve()
    }))
    child.on('error', retire)
    child.stdin.on('error', retire)
    const timer = setTimeout(retire, Math.max(0, until - performance.now())).unref()
    this.idle = { child, until, timer, closed }
  }

  private discard() {
    const idle = this.idle
    if (!idle) return
    this.idle = undefined
    clearTimeout(idle.timer)
    const { child } = idle
    child.stdin.end()
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { child.kill() } catch { /* EOF also releases an unbound helper. */ }
    }
    return idle.closed
  }

  take() {
    const idle = this.idle
    if (!idle) return
    const { child } = idle
    if (performance.now() >= idle.until || !child.pid || child.killed || !child.stdin.writable ||
        child.exitCode !== null || child.signalCode !== null) {
      void this.discard()
      return
    }
    this.idle = undefined
    clearTimeout(idle.timer)
    return child
  }

  async dispose() {
    this.disposed = true
    await this.discard()
  }
}

export function openWindow(scope: WindowsFlow, signal: AbortSignal, discover = false,
                           checkWrite?: () => void, standby?: WindowStandby) {
  if (discover && !scope.executable && !scope.selection) throw Error('discovery_disabled')
  signal.throwIfAborted()
  const child = standby?.take() ?? launch([])
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const events = lines[Symbol.asyncIterator]()
  const state = shutdownProcess(child,lines,signal)
  const receive = async () => {
    const line = await events.next()
    signal.throwIfAborted()
    if (state.closed || line.done) throw Error('uia_unavailable')
    return line.value
  }
  const binding = scope.executable ? [scope.executable, scope.title, discover ? 'discover' : 'run'] :
    [String(scope.pid), scope.title]
  // An older helper must reject the opt-in binding instead of silently
  // interpreting it as an ordinary PID or executable binding.
  const request = scope.selection ? selectedBinding(scope.selection,scope.title,discover?'discover':'run') :
    scope.nativeTitle === true ?
    ['win32', scope.executable ? 'exe' : 'pid', ...binding] : binding
  child.stdin.write(JSON.stringify(request) + '\n')
  return {
    receive,
    close: state.close,
    async send(command: Command, beforeCommit?: () => Promise<void>): Promise<string> {
      signal.throwIfAborted()
      if (state.closed) throw Error('uia_unavailable')
      if (!permits(scope, command) &&
          !scope.actions?.some(a=>JSON.stringify(a)===JSON.stringify(command))) throw Error('not_allowed')
      const [op, key, text] = command
      const rule = op === 'click' ? scope.click.find(c => c.key === key) : undefined
      child.stdin.write(JSON.stringify([op, key, rule?.check ?? key, rule?.equals ?? text ?? '']) + '\n')
      if (writes(op)) {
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
