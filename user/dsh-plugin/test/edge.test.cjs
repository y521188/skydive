const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { pathToFileURL } = require('node:url')
const { attachEdge, EdgeHost } = require('../dist/edge')
const { withPage } = require('../dist/page')
const site = { url: pathToFileURL('sample.html').href }
const timed = () => AbortSignal.timeout(15000)
const visit = (host, fn, signal = timed()) => withPage(site, signal, fn, undefined, host)

test('prewarm and reuse the process but discard all page state', async t => {
  let unload
  const ctx = { effect(setup) { unload = setup() } }
  const marks = []
  const host = attachEdge(ctx, true, name => marks.push(name))
  t.after(() => host.dispose())
  const first = await visit(host, async page => {
    await page.evaluate(() => localStorage.setItem('previous', '1'))
    return page.context().browser()
  })
  assert.deepEqual(marks, ['edge_start', 'edge_ready'])
  assert.equal(first.contexts().length, 0)
  await visit(host, async page => {
    assert.equal(page.context().browser(), first)
    assert.equal(await page.evaluate(() => localStorage.getItem('previous')), null)
  })
  const disconnected = once(first, 'disconnected', { signal: timed() })
  await unload()
  await disconnected
  await assert.rejects(visit(host, async () => {}), /host_closed/)
})

test('idle process expires, failure evicts its lease', async t => {
  const host = new EdgeHost(80)
  t.after(() => host.dispose())
  const first = await visit(host, async page => page.context().browser())
  await once(first, 'disconnected', { signal: timed() })
  let second
  await assert.rejects(visit(host, async page => {
    second = page.context().browser()
    throw Error('fixture')
  }), /fixture/)
  assert.equal(second.isConnected(), false)
})

test('prewarm refreshes the idle deadline without launching twice or opening a page', async t => {
  const host = new EdgeHost()
  t.after(() => host.dispose())
  const first = await host.use(timed(), async browser => browser)
  const refresh = t.mock.method(host.timer, 'refresh')
  const marks = []
  host.prewarm(mark => marks.push(mark))
  assert.equal(refresh.mock.callCount(), 1)
  assert.deepEqual(marks, [])
  assert.deepEqual(first.contexts(), [])
  await host.use(timed(), async browser => assert.equal(browser, first))
})

test('aborting one lease leaves a concurrent page intact', async t => {
  const host = new EdgeHost()
  t.after(() => host.dispose())
  await visit(host, async page => {
    const cancel = new AbortController()
    await assert.rejects(visit(host, async other => {
      assert.notEqual(other.context().browser(), page.context().browser())
      cancel.abort()
    }, cancel.signal))
    assert.equal(await page.title(), '本地示例')
  })
})

test('disposing during startup prevents entering the page', async () => {
  const host = new EdgeHost()
  host.prewarm()
  let called = false
  const result = visit(host, async () => { called = true })
  await Promise.all([host.dispose(), assert.rejects(result)])
  assert.equal(called, false)
})

test('unloading an active host cancels before cleanup and prevents checkout', async () => {
  let unload
  const ctx = { effect(setup) { unload = setup() } }
  assert.equal(attachEdge({ on() {} }, true), undefined)
  const host = attachEdge(ctx)
  const ready = Promise.withResolvers()
  const work = visit(host, async page => {
    ready.resolve(page)
    await page.waitForEvent('close')
  }, host.signal)
  const rejection = assert.rejects(work)
  const page = await ready.promise
  const cleanup = unload()
  assert.equal(host.signal.aborted, true)
  await Promise.all([cleanup, rejection])
  assert.equal(page.isClosed(), true)
  await assert.rejects(visit(host, async () => {}), /host_closed/)
})
