const test = require('node:test')
const assert = require('node:assert/strict')
const { runFlow } = require('../dist/flow')

async function* chunks(...values) { yield* values }
const read = '["read","status"]\n'
const click = '["click","save"]\n'

test('complete commands run before stream end and only after previous readback', async () => {
  const log = []
  async function* plan() {
    yield '["set","title","'
    assert.deepEqual(log, [])
    yield '中文"]\n' + click
    assert.deepEqual(log, ['set', 'click'])
    yield read
  }
  const results = await runFlow(plan(), async ([op]) => {
    await new Promise(resolve => setImmediate(resolve))
    log.push(op)
    return 'ok'
  }, AbortSignal.timeout(5000))
  assert.deepEqual(log, ['set','click','read'])
  assert.ok(results[2].dispatchedMs >= results[1].verifiedMs)
})

test('no incomplete, malformed, oversized or repeated action reaches the adapter', async () => {
  for (const text of ['', click.trim(), '{}\n', 'x'.repeat(32769), '["set","a",123]\n', click + click]) {
    let n = 0
    await assert.rejects(runFlow(chunks(text), async () => { n++; return 'ok' }, AbortSignal.timeout(5000)),
      text === click + click ? /do not retry/ : /rejected/)
    assert.equal(n, text === click + click ? 1 : 0)
  }
})

test('diagnostics distinguish producer, validation and adapter without exposing payloads', async () => {
  const fail = () => { throw Error('private') }
  async function* badStream() { fail() }
  for (const [lines, phase] of [[badStream(),'input'], [chunks('private\n'),'validation'], [chunks(read),'adapter']]) {
    await assert.rejects(runFlow(lines, fail, AbortSignal.timeout(5000)), error => {
      assert.equal(error.phase, phase)
      assert.ok(error.message.endsWith('[' + phase + ']'))
      assert.doesNotMatch(error.message, /private/)
      return true
    })
  }
})

test('abort detaches a stalled input, then closes it without dispatching a late line', async () => {
  for (const rejectLate of [false, true]) {
    const stop = new AbortController()
    const stalled = Promise.withResolvers()
    const closed = Promise.withResolvers()
    let calls = 0
    async function* stream() {
      try {
        yield read
        stop.abort()
        yield await stalled.promise
      } finally { closed.resolve() }
    }
    const run = runFlow(stream(), async () => { calls++; return 'ok' }, stop.signal)
    let timer
    try {
      await Promise.race([assert.rejects(run, /cancelled: 1 verified/), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('waited for stalled input')), 3000)
      })])
    } finally {
      clearTimeout(timer)
      if (rejectLate) stalled.reject(Error('late'))
      else stalled.resolve(click)
    }
    await closed.promise
    assert.equal(calls, 1)
  }
})

test('stop after readback preserves verified prefix and distinguishes timeout', async () => {
  for (const reason of ['cancelled', 'timeout']) {
    const stop = new AbortController()
    async function* plan() {
      yield click
      stop.abort(reason === 'timeout' ? new DOMException('', 'TimeoutError') : undefined)
      yield read
    }
    await assert.rejects(runFlow(plan(), async () => 'saved', stop.signal), error => {
      assert.equal(error.reason, reason)
      assert.equal(error.outcome, 'no_pending_write')
      assert.deepEqual(error.verified.map(r => r.value), ['saved'])
      return true
    })
  }
})

test('cancellation and unknown outcome suppress all later dispatches', async () => {
  for (const mode of ['before', 'during', 'error']) {
    const stop = new AbortController()
    let n = 0
    if (mode === 'before') stop.abort()
    await assert.rejects(runFlow(chunks(click + read), async () => {
      n++
      if (mode === 'error') throw Error('private')
      stop.abort()
      return 'late'
    }, stop.signal), mode === 'before' ? /abort/i : /write_unknown: do not retry/)
    assert.equal(n, mode === 'before' ? 0 : 1)
  }
})
