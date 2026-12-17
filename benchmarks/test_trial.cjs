const test = require('node:test')
const assert = require('node:assert/strict')
const { mock } = require('node:test')
const adapter = require('../user/dsh-plugin/dist/page')

function tool() {
  let registered
  delete require.cache[require.resolve('./trial.cjs')]
  require('./trial.cjs').apply({ tools: { register(t) { registered = t } } },
    { scene: 'visible', seed: 3, mode: 'step', query: '王菲' })
  return registered
}

test('cancel between calls invalidates the paused task', async () => {
  const closed = Promise.withResolvers()
  const original = adapter.withPage
  const stub = mock.method(adapter, 'withPage', async (site, signal, run) => {
    return original(site, signal, page => {
      page.once('close', closed.resolve)
      return run(page)
    })
  })
  const t = tool()
  stub.mock.restore()
  const stop = new AbortController()
  const args = { query: '王菲' }
  assert.equal(await t.execute(args, { signal: stop.signal }), 'CONTINUE fill')
  stop.abort()
  await assert.rejects(t.execute(args, { signal: AbortSignal.timeout(5000) }), /invalid_trial|stopped/)
  await Promise.race([closed.promise, new Promise((_, reject) =>
    setTimeout(() => reject(Error('page leaked')), 5000).unref())])
})

test('do not expose adapter errors to the model', async () => {
  const stub = mock.method(adapter, 'withPage', async () => { throw Error('file:///C:/private.html') })
  try {
    await assert.rejects(tool().execute({ query: '王菲' }, { signal: AbortSignal.timeout(5000) }),
      { message: 'trial_failed' })
  } finally {
    stub.mock.restore()
  }
})

test('failed read after submit stays unknown and cannot be replayed', async () => {
  const stub = mock.method(adapter.SearchPage.prototype, 'read', async () => { throw Error('private') })
  try {
    const t = tool()
    const args = { query: '王菲' }
    const ctx = { signal: AbortSignal.timeout(15000) }
    assert.equal(await t.execute(args, ctx), 'CONTINUE fill')
    assert.equal(await t.execute(args, ctx), 'CONTINUE submit')
    await assert.rejects(t.execute(args, ctx), { message: 'submission_outcome_unknown: do not retry' })
    await assert.rejects(t.execute(args, ctx), /invalid_trial/)
  } finally {
    stub.mock.restore()
  }
})
