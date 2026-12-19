import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { requirePipes } from './process'

import { VERSION, type Observation, type Reply } from '../dist/protocol'
export type Action = Exclude<Reply['action'], 'stop' | 'done'>
export type State = Exclude<Observation['state'], 'cancel'>

export interface SearchPort {
  observe(): Promise<State>
  perform(action: Action, signal: AbortSignal): Promise<void>
  read(): Promise<string[]>
}

// Each process owns exactly one intent revision. Never recycle a stale dispatch.
export async function execute(port: SearchPort, signal: AbortSignal, mark?: (event: string, step?: number) => void) {
  signal.throwIfAborted()
  const task = randomUUID(), target = randomUUID()
  mark?.('rust_start')
  const child = spawn(join(__dirname, 'skydive-exec.exe'), [], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { SystemRoot: process.env.SystemRoot },
  })
  requirePipes(child,'engine_disconnected')
  const lines = createInterface({ input: child.stdout })
  const replies = lines[Symbol.asyncIterator]()
  const stop = () => { child.kill(); lines.close() }
  child.once('error', stop)
  child.stdin.once('error', stop)
  signal.addEventListener('abort', stop, { once: true })
  const actions: Action[] = []
  try {
    for (let step = 0; step < 4; step++) {
      signal.throwIfAborted()
      const state = await port.observe()
      signal.throwIfAborted()
      const frame: Observation = { version: VERSION, task, target, step, state }
      child.stdin.write(JSON.stringify(frame) + '\n')
      const next = await replies.next()
      signal.throwIfAborted()
      if (next.done) throw Error('engine_disconnected')
      const reply: Reply = JSON.parse(next.value)
      if (reply.version !== VERSION || reply.task !== task || reply.target !== target || reply.step !== step)
        throw Error('invalid_binding')
      if (reply.reason !== 'ok') throw Error('engine_stopped')
      mark?.('rust_reply', step)
      if (reply.action === 'done' && state === 'results') {
        const titles = await port.read()
        signal.throwIfAborted()
        return { titles, actions }
      }
      if (reply.action !== 'expand' && reply.action !== 'fill' && reply.action !== 'submit') throw Error('engine_stopped')
      await port.perform(reply.action, signal)
      actions.push(reply.action)
    }
    throw Error('step_limit')
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
