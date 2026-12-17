import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { registerSearch as register, type searchTool } from './index'
import type { EdgeHost } from './edge'
import { localSearch, parseSearch, type Request, type Dispatcher } from './local'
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
  tools: Dispatcher & { register(tool: Tool): void }
  agentDefaultModel: { currentSelection(): object }
  sessions: { flush(session: object): Promise<void> }
  permissionPresets: { set(session: object, preset: string): void }
  agents: { create(options: {
    sessionId: string; meta: { cwd: string }; agentOptions: object
    setup(scope: { tools: { restrict(filter: { allow: string[] }): void } }): void
  }): Promise<{ agent: Agent; dispose(): Promise<void> }> }
}

export async function ask(agent: Agent, message: unknown, signal: AbortSignal, warm?: Pick<EdgeHost, 'prewarm'>) {
  let answer = '', completed = false, started = false
  const off = agent.ctx.on('session/event', (session, event) => {
    if (session !== agent.session) return
    if (event.type === 'turn/start') {
      // Only the idle process. Wait for the authorized tool before opening any page.
      if (!started && !signal.aborted) warm?.prewarm()
      started = true
      answer = ''
      completed = false
    }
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
  private active?: { signal: AbortSignal; state: Outcome; request?: Request }

  async run(signal: AbortSignal, perform: () => Promise<string>, request?: Request) {
    const turn = { signal, state: 'unused' as Outcome, request }
    this.active = turn
    try {
      const answer = await perform()
      signal.throwIfAborted()
      if (turn.state !== 'verified') throw Error('missing_search')
      return answer
    } catch {
      throw new TurnFailure(request && turn.state === 'unused' ? 'rejected' : turn.state)
    } finally {
      this.active = undefined
    }
  }

  wrap(tool: Tool): Tool {
    return { ...tool, execute: async (args, ctx: { signal: AbortSignal; agent?: Agent; callId?: string }) => {
      const turn = this.active
      if (!this.owner || ctx.agent !== this.owner || !turn || turn.state !== 'unused') throw Error('search_not_allowed')
      const request = turn.request
      if (request && (request.id !== ctx.callId || request.query !== args.query)) throw Error('search_not_allowed')
      turn.state = 'pending'
      const signal = AbortSignal.any([turn.signal, ctx.signal])
      try {
        signal.throwIfAborted()
        const result = await tool.execute(args, { signal })
        if (request) request.raw = result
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

export async function route(gate: Gate, tools: Dispatcher, text: string, signal: AbortSignal,
                            localFirst: boolean, model: (text: string) => Promise<string>) {
  if (!localFirst) return gate.run(signal, () => model(text))
  const intent = parseSearch(text)
  if (intent && gate.owner) {
    const request = { id: randomUUID(), query: intent.query }
    const agent = gate.owner
    return gate.run(signal, () => localSearch(tools, agent, intent, signal, request), request)
  }
  const prompt = /^模型：(.+)$/u.exec(text)?.[1].trim()
  if (!prompt) throw new TurnFailure('rejected')
  return gate.run(signal, () => model(prompt))
}

async function serve(ctx: Context, gate: Gate, lifetime: AbortSignal, localFirst: boolean, warm?: EdgeHost) {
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
      route(gate, ctx.tools, text, signal, localFirst, async prompt => {
        const message = createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } })
        const answer = await ask(agent, message, signal, warm)
        await ctx.sessions.flush(agent.session)
        return answer
      }), event => process.stdout.write(JSON.stringify(event) + '\n'))
  } finally {
    gate.owner = undefined
    process.stdin.destroy()
    await handle.dispose()
  }
}

export function apply(ctx: Context, config: Parameters<typeof register>[1] & { localFirst?: boolean } = {}) {
  const lifetime = new AbortController()
  const gate = new Gate()
  const exit = ctx.get('appExit')
  const host = register({ effect: setup => ctx.effect(setup), tools: {
    register: tool => ctx.tools.register(gate.wrap(tool)),
  } }, config)
  const run = serve(ctx, gate, lifetime.signal, config.localFirst === true, config.prewarm ? host : undefined)
  ctx.effect(() => async () => { lifetime.abort(); await run.catch(() => {}) })
  void run.then(code => exit(code), () => {
    process.stderr.write('skydive_resident_failed\n')
    exit(1)
  })
}
