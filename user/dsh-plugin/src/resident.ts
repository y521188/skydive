import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { apply as register, type searchTool } from './index'
import { consoleLoop, TurnFailure, type Outcome } from './console'

export const name = 'skydive-resident'
export const inject = ['agents', 'tools', 'agentDefaultModel', 'sessions', 'permissionPresets']

type Tool = ReturnType<typeof searchTool>
interface Event {
  type: string
  data: { reason: { kind: string }; message: { content: { type: string; text: string }[] } }
}
interface Agent {
  session: object
  ctx: { on(event: 'session/event', cb: (session: object, event: Event) => void): () => void }
  whenIdle(): Promise<void>
  followup(message: unknown): void
  cancel(reason: { kind: 'user' }): void
}
interface Context {
  get(key: 'loader'): { await(): Promise<void> }
  get(key: 'appExit'): (code: number) => void
  effect(setup: () => () => Promise<void>): unknown
  tools: { register(tool: Tool): void }
  agentDefaultModel: { currentSelection(): object }
  sessions: { flush(session: object): Promise<void> }
  permissionPresets: { set(session: object, preset: string): void }
  agents: { create(options: {
    sessionId: string; meta: { cwd: string }; agentOptions: object
    setup(scope: { tools: { restrict(filter: { allow: string[] }): void } }): void
  }): Promise<{ agent: Agent; dispose(): Promise<void> }> }
}

export async function ask(agent: Agent, message: unknown, signal: AbortSignal) {
  let answer = '', completed = false, started = false
  const off = agent.ctx.on('session/event', (session, event) => {
    if (session !== agent.session) return
    if (event.type === 'turn/start') { started = true; answer = ''; completed = false }
    if (!started) return
    if (event.type === 'assistant/message') {
      answer = event.data.message.content.filter(c => c.type === 'text').map(c => c.text).join('')
    }
    if (event.type === 'turn/end') completed = event.data.reason.kind === 'completed'
  })
  const cancel = () => agent.cancel({ kind: 'user' })
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    agent.followup(message)
    await agent.whenIdle()
    signal.throwIfAborted()
    if (!completed || !answer.trim()) throw Error('incomplete_turn')
    return answer
  } finally {
    off()
    signal.removeEventListener('abort', cancel)
  }
}

// Bound to one agent and one active user line. Reject parallel or repeated
// calls even if the model continues after an ambiguous submission.
export class Gate {
  owner?: Agent
  private active?: { signal: AbortSignal; state: Outcome }

  async run(signal: AbortSignal, perform: () => Promise<string>) {
    const turn: { signal: AbortSignal; state: Outcome } = { signal, state: 'unused' }
    this.active = turn
    try {
      const answer = await perform()
      signal.throwIfAborted()
      if (turn.state !== 'verified') throw Error('missing_search')
      return answer
    } catch {
      throw new TurnFailure(turn.state)
    } finally {
      this.active = undefined
    }
  }

  wrap(tool: Tool): Tool {
    return { ...tool, execute: async (args, ctx: { signal: AbortSignal; agent?: Agent }) => {
      const turn = this.active
      if (!this.owner || ctx.agent !== this.owner || !turn || turn.state !== 'unused') throw Error('search_not_allowed')
      turn.state = 'pending'
      const signal = AbortSignal.any([turn.signal, ctx.signal])
      try {
        signal.throwIfAborted()
        const result = await tool.execute(args, { signal })
        turn.state = 'verified'
        return result
      } catch (e) {
        const code = e instanceof Error ? e.message.split(':')[0] : ''
        if (code === 'submission_outcome_unknown' || code === 'search_timeout') turn.state = code
        else turn.state = signal.aborted || code === 'cancelled' ? 'cancelled' : 'rejected'
        throw e
      }
    } }
  }
}

async function serve(ctx: Context, gate: Gate, lifetime: AbortSignal) {
  await ctx.get('loader').await()
  lifetime.throwIfAborted()
  // Use the installed launcher's own DSH service types and message factory.
  const fromHost = createRequire(process.argv[1])
  const { installModelSelection } = fromHost('@deepseek-ai/dsh-agent')
  const { createUserMessage } = fromHost('@deepseek-ai/dsh-llm')
  const handle = await ctx.agents.create({
    sessionId: 'session-' + randomUUID(), meta: { cwd: process.cwd() },
    agentOptions: ctx.agentDefaultModel.currentSelection(),
    setup(scope) {
      installModelSelection(scope)
      scope.tools.restrict({ allow: ['skydive_search'] })
    },
  })
  const agent = gate.owner = handle.agent
  try {
    await agent.whenIdle()
    lifetime.throwIfAborted()
    ctx.permissionPresets.set(agent.session, 'read-only')
    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
    return await consoleLoop(lines, lifetime, (text, signal) =>
      gate.run(signal, async () => {
        const message = createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
        const answer = await ask(agent, message, signal)
        await ctx.sessions.flush(agent.session)
        return answer
      }), event => process.stdout.write(JSON.stringify(event) + '\n'))
  } finally {
    gate.owner = undefined
    process.stdin.destroy()
    await handle.dispose()
  }
}

export function apply(ctx: Context, config: Parameters<typeof register>[1]) {
  const lifetime = new AbortController()
  const gate = new Gate()
  const exit = ctx.get('appExit')
  register({ effect: setup => ctx.effect(setup), tools: {
    register: tool => ctx.tools.register(gate.wrap(tool)),
  } }, config)
  const run = serve(ctx, gate, lifetime.signal)
  ctx.effect(() => async () => { lifetime.abort(); await run.catch(() => {}) })
  void run.then(code => exit(code), () => {
    process.stderr.write('skydive_resident_failed\n')
    exit(1)
  })
}
