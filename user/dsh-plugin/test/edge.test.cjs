const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { pathToFileURL } = require('node:url')
const { attachEdge, EdgeHost } = require('../dist/edge')
const { withPage } = require('../dist/page')
const site = { url: pathToFileURL('sample.html').href }
const timed = () => AbortSignal.timeout(15000)
const visit = (host, fn, signal = timed()) => withPage(site, signal, fn, undefined, host)

test('prewarm and reuse the process but discard all page state', async t => {
  const ctx = new EventEmitter()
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
  ctx.emit('dispose')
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
