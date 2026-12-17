const test = require('node:test')
const assert = require('node:assert/strict')
const { PassThrough } = require('node:stream')
const { createInterface } = require('node:readline')
const { execFileSync } = require('node:child_process')
const { consoleLoop } = require('../dist/console')
const { ask, Gate } = require('../dist/resident')

test('resident profile replaces the one-shot runner and disables model titles', () => {
  const patch = JSON.parse(execFileSync(process.execPath, ['profile.cjs', '--resident']))
  for (const id of ['headless-runner', 'session-title-llm'])
    assert.equal(patch.find(p => p.id === id).disabled, true)
  assert.match(patch.at(-1).insert[0].name, /\/dist\/resident.js$/)
})

const tick = () => new Promise(resolve => setImmediate(resolve))
function loop(run, idle, timeout) {
  const input = new PassThrough()
  const lines = createInterface({ input })
  const output = []
  const host = new AbortController()
  const exit = consoleLoop(lines, host.signal, run, e => output.push(e), idle, timeout)
  return { send: text => input.write(text + '\n'), output, exit, host }
}

test('one active line, no queued work or stale reply after stop', async () => {
  const pending = Promise.withResolvers()
  const calls = []
  const s = loop(async (text, signal) => {
    calls.push([text, signal])
    return text === 'one' ? pending.promise : 'ok'
  })
  s.send('one')
  s.send('two')
  s.send('/stop')
  assert.ok(calls[0][1].aborted)
  pending.resolve('late')
  await tick()
  s.send('three')
  await tick()
  s.send('/quit')
  assert.equal(await s.exit, 0)
  assert.deepEqual(calls.map(c => c[0]), ['one', 'three'])
  assert.deepEqual(s.output, [{type:'ready'}, {type:'busy'}, {type:'cancelled'}, {type:'answer', text:'ok'}])
})

test('idle, timeout, and unload stop the driver', async () => {
  assert.equal(await loop(async () => assert.fail(), 10).exit, 0)
  for (const unload of [true, false]) {
    const s = loop((_, signal) => new Promise(resolve =>
      signal.addEventListener('abort', () => resolve('late'))), 10, 10)
    s.send('work')
    if (unload) s.host.abort()
    await s.exit
    assert.equal(s.output.at(-1).type, unload ? 'cancelled' : 'turn_timeout')
  }
})

test('only the owner can start one search, even after failure', async () => {
  const gate = new Gate()
  const ctx = { agent: {}, signal: AbortSignal.timeout(5000) }
  gate.owner = ctx.agent
  const tool = gate.wrap({ execute: async () => { throw Error('failed') } })
  await assert.rejects(tool.execute({}, ctx), /not_allowed/)
  await assert.rejects(gate.run(ctx.signal, async () => {
    await assert.rejects(tool.execute({}, { ...ctx, agent: {} }), /not_allowed/)
    await assert.rejects(tool.execute({}, ctx), /failed/)
    await assert.rejects(tool.execute({}, ctx), /not_allowed/)
  }), { search: 'rejected' })
})

test('each answer belongs to a new completed turn on the same agent', async () => {
  let listener, cancelled = false
  const agent = {
    session: {},
    ctx: { on(_, cb) { listener = cb; return () => { listener = null } } },
    followup(text) {
      listener(this.session, { type: 'turn/start' })
      listener(this.session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
      listener(this.session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    },
    async whenIdle() {},
    cancel() { cancelled = true },
  }
  const stop = new AbortController()
  for (const text of ['first', 'second']) assert.equal(await ask(agent, text, stop.signal), text)
  agent.followup = () => {}
  await assert.rejects(ask(agent, 'no reply', stop.signal), /incomplete_turn/)
  const pending = ask(agent, 'stop', stop.signal)
  stop.abort()
  await assert.rejects(pending)
  assert.ok(cancelled)
  assert.equal(listener, null)
})

test('only the first live turn start in this session can prewarm Edge', async () => {
  const events = []
  for (const cancel of [false, true]) {
    const stop = new AbortController()
    let emit
    const agent = {
      session: {},
      ctx: { on(_, fn) { emit = fn; return () => { emit = null } } },
      followup() {
        emit({}, { type: 'turn/start' })
        if (cancel) stop.abort()
        events.push('start')
        emit(this.session, { type: 'turn/start' })
        emit(this.session, { type: 'turn/start' })
        events.push('stream')
        emit(this.session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'ok' }] } } })
        emit(this.session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
      },
      async whenIdle() {},
      cancel() {},
    }
    const pending = ask(agent, 'search', stop.signal, { prewarm() { events.push('warm') } })
    if (cancel) await assert.rejects(pending, { name: 'AbortError' })
    else assert.equal(await pending, 'ok')
    assert.equal(emit, null)
  }
  assert.deepEqual(events, ['start', 'warm', 'stream', 'start', 'stream'])
})

test('turn errors reflect the tool outcome even when the agent absorbs failures', async () => {
  for (const [error, expected, state] of [
    ['invalid_query', 'rejected', 'rejected'],
    ['search_timeout', 'search_timeout', 'search_timeout'],
    ['cancelled', 'cancelled', 'cancelled'],
    ['submission_outcome_unknown: do not retry', 'submission_outcome_unknown', 'submission_outcome_unknown'],
    [null, 'turn_failed', 'verified'],
  ]) {
    const gate = new Gate()
    gate.owner = {}
    const tool = gate.wrap({ execute: async () => {
      if (error) throw Error(error)
      return 'verified'
    } })
    const s = loop((_, signal) => gate.run(signal, async () => {
      const ctx = {agent: gate.owner, signal}
      await tool.execute({}, ctx).catch(() => {})
      await assert.rejects(tool.execute({}, ctx), /not_allowed/)
      if (!error) throw Error('flush error with private details')
      return 'false success'
    }))
    s.send('one')
    await tick()
    s.send('/quit')
    await s.exit
    assert.deepEqual(s.output.at(-1), { type: expected, search: state })
  }
})
