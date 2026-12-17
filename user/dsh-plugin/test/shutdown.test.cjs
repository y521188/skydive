const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { chromium } = require('playwright-core')
const { withPage } = require('../dist/page')
const { EdgeHost } = require('../dist/edge')

const site = { url: 'file:///D:/fixture.html' }

function fixture(t) {
  const browser = new EventEmitter()
  const release = Promise.withResolvers()
  const contextClosed = Promise.withResolvers()
  const disconnected = Promise.withResolvers()
  const exit = Promise.withResolvers()
  const log = []
  const page = { setDefaultTimeout() {}, async goto() {}, url: () => site.url }
  browser.newContext = async () => ({
    route() {}, newPage: () => page,
    async close() {
      log.push('closing context')
      await contextClosed.promise
      log.push('context closed')
    },
  })
  browser.contexts = () => []
  browser.isConnected = () => true
  browser.close = async () => {
    log.push('closing browser')
    release.resolve()
    await disconnected.promise
    browser.emit('disconnected')
    log.push('disconnected')
    await exit.promise
    log.push('exited')
  }
  t.mock.method(chromium, 'launch', async () => browser)
  t.after(() => { contextClosed.resolve(); disconnected.resolve(); exit.resolve() })
  return { log, release, contextClosed, disconnected, exit }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('one-shot result waits for context and disconnection, not late process exit', async t => {
  const f = fixture(t)
  const run = withPage(site, AbortSignal.timeout(10000), async () => 'verified')
    .then(result => { f.log.push(result) })
  await tick()
  assert.deepEqual(f.log, ['closing context'])
  f.contextClosed.resolve()
  await f.release.promise
  assert.deepEqual(f.log, ['closing context', 'context closed', 'closing browser'])
  f.disconnected.resolve()
  await tick()
  assert.deepEqual(f.log.slice(-2), ['disconnected', 'verified'])
  f.exit.resolve()
  await run
  await tick()
  assert.equal(f.log.at(-1), 'exited')
})

test('managed host still waits for the entire cleanup on unload', async t => {
  const f = fixture(t)
  f.contextClosed.resolve()
  const host = new EdgeHost()
  await withPage(site, AbortSignal.timeout(10000), async () => 'verified', undefined, host)
  const closed = host.dispose().then(() => f.log.push('unloaded'))
  await f.release.promise
  f.disconnected.resolve()
  await tick()
  assert.equal(f.log.at(-1), 'disconnected')
  f.exit.resolve()
  await closed
  assert.deepEqual(f.log.slice(-2), ['exited', 'unloaded'])
})

test('browser close errors before disconnect propagate', async t => {
  const f = fixture(t)
  f.contextClosed.resolve()
  const run = withPage(site, AbortSignal.timeout(10000), async () => 'verified')
  await f.release.promise
  f.disconnected.reject(Error('close_failed'))
  await assert.rejects(run, /close_failed/)
})

test('cancellation during disconnection suppresses a late tool result', async t => {
  const f = fixture(t)
  f.contextClosed.resolve()
  const controller = new AbortController()
  t.mock.method(require('../dist/engine'), 'execute', async port => {
    port.dispatched = true
    return { titles: ['verified'] }
  })
  const tool = require('../dist').searchTool(site)
  const run = tool.execute({ query: 'Rust' }, controller)
  await f.release.promise
  controller.abort()
  f.disconnected.resolve()
  await assert.rejects(run, /submission_outcome_unknown: do not retry/)
})
