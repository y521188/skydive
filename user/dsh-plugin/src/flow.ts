import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Frame, ControlAction } from '../dist/protocol'
import { requirePipes, shutdownProcess } from './process'

export type NativeAction = ['select',string] | [Exclude<ControlAction,'select'>,string,string]
export type Command = ['read' | 'click', string] | ['set' | 'wait' | 'watch', string, string] | NativeAction
export function writes(op: string) { return !['read','wait','watch'].includes(op) }
export type Dispatch = (command: Command, signal: AbortSignal) => Promise<string>

async function* completeLines(chunks: AsyncIterable<string>, signal: AbortSignal) {
  let tail = '', size = 0
  for await (const chunk of chunks) {
    signal.throwIfAborted()
    size += chunk.length
    if (size > 32768) throw Error('flow_too_long')
    const parts = (tail + chunk).split('\n')
    tail = parts.pop()!
    for (const line of parts) {
      if (!line.trim()) continue
      yield line
    }
  }
  if (tail.trim()) throw Error('incomplete_command')
}

// A provider may ignore cancellation while an iterator read is outstanding.
// Disconnect only the input side. Never abandon an in-flight platform action.
async function* interruptible(chunks: AsyncIterable<string>, signal: AbortSignal) {
  const lines = completeLines(chunks, signal)
  try {
    while (true) {
      signal.throwIfAborted()
      let abort!: () => void
      const stopped = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
      })
      let next
      try {
        next = await Promise.race([stopped, lines.next()])
      } finally {
        signal.removeEventListener('abort', abort)
      }
      if (next.done) return
      yield next.value
    }
  } finally {
    const closing = lines.return(undefined)
    if (signal.aborted) void closing.catch(() => {})
    else await closing
  }
}

function scheduler(signal: AbortSignal) {
  const child = spawn(join(__dirname, 'skydive-exec.exe'), ['--flow'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { SystemRoot: process.env.SystemRoot },
  })
  requirePipes(child,'flow_rejected: 0 verified, no_pending_write: do not retry [validation]')
  const lines = createInterface({ input: child.stdout })
  const replies = lines[Symbol.asyncIterator]()
  const state = shutdownProcess(child, lines, signal)
  const task = randomUUID(), target = randomUUID()
  return {
    close: state.close,
    async authorize(command: string, step: number): Promise<Command> {
      signal.throwIfAborted()
      if (state.closed) throw Error('invalid_command')
      const frame: Frame = { version: 1, task, target, step, command }
      child.stdin.write(JSON.stringify(frame) + '\n')
      const next = await replies.next()
      signal.throwIfAborted()
      if (state.closed || next.done) throw Error('invalid_command')
      const reply: Frame = JSON.parse(next.value)
      if (reply.version !== 1 || reply.task !== task || reply.target !== target ||
          reply.step !== step || reply.command !== command) throw Error('invalid_binding')
      return JSON.parse(command)
    },
  }
}

// The producer and adapter must honor the same abort signal. Never replay a failed prefix.
type Input = AsyncIterable<string> & { verified?(command:Command,value:string):void }
export async function runFlow(chunks: Input, dispatch: Dispatch, signal: AbortSignal,
                              validate?: (command: Command) => void) {
  signal.throwIfAborted()
  const engine = scheduler(signal)
  const start = performance.now()
  const results = []
  let pendingWrite = false
  let phase: 'input' | 'validation' | 'adapter' = 'input'
  try {
    for await (const line of interruptible(chunks, signal)) {
      signal.throwIfAborted()
      const ready = performance.now()
      phase = 'validation'
      const command = await engine.authorize(line, results.length)
      signal.throwIfAborted()
      // A rejected precondition has not reached the adapter or started a write.
      validate?.(command)
      const sent = performance.now()
      phase = 'adapter'
      pendingWrite = writes(command[0])
      const value = await dispatch(command, signal)
      signal.throwIfAborted()
      results.push({ op: command[0], key: command[1], value,
        readyMs: ready - start, dispatchedMs: sent - start, verifiedMs: performance.now() - start })
      pendingWrite = false
      phase = 'input'
      chunks.verified?.(command,value)
    }
    signal.throwIfAborted()
    if (!results.length) throw Error('empty_flow')
    return results
  } catch {
    const reason = !signal.aborted ? 'rejected' : signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled'
    const outcome = pendingWrite ? 'write_unknown' : 'no_pending_write'
    throw Object.assign(Error(`flow_${reason}: ${results.length} verified, ${outcome}: do not retry [${phase}]`),
      { reason, outcome, phase, verified: results })
  } finally {
    engine.close()
  }
}
