const test = require('node:test')
const assert = require('node:assert/strict')
const { apply } = require('../dist')

test('normal DSH registration does not load the browser runtime', async () => {
  let tool, dispose
  apply({
    tools: { register(t) { tool = t } },
    effect(setup) { dispose = setup() },
  })
  try {
    assert.equal(tool.name, 'skydive_search')
    const ctx = { signal: AbortSignal.timeout(15000) }
    await assert.rejects(tool.execute({ query: ' ' }, ctx), /invalid_query/)
    assert.equal(Boolean(require.cache[require.resolve('playwright-core')]), false)
    const result = await tool.execute({ query: 'Rust' }, ctx)
    assert.equal(JSON.parse(result).titles.length, 2)
    assert.ok(require.cache[require.resolve('playwright-core')])
  } finally {
    await dispose()
  }
})

test('dedicated session patch selects Flash Low and a local entry only', () => {
  const { execFileSync } = require('node:child_process')
  const { resolve } = require('node:path')
  const raw = execFileSync(process.execPath, ['profile.cjs'], { encoding: 'utf8' })
  assert.match(raw, /^[\x20-\x7e]+\n$/)
  const patch = JSON.parse(raw)
  assert.deepEqual(patch[3].config,
    { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'low' })
  assert.deepEqual(patch[4].insert, [
    { id: 'skydive-search', name: resolve('dist/index.js').replaceAll('\\', '/') },
  ])
})
