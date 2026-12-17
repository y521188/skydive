const test = require('node:test')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { apply, searchTool } = require('../dist')
const { execute } = require('../dist/engine')
const { withPage, SearchPage } = require('../dist/page')

function fixture(scene) {
  const url = pathToFileURL('../../benchmarks/search.html')
  url.searchParams.set('scene', scene)
  return { url: url.href, open: '#open', input: 'input', submit: 'button[type=submit]', results: 'ol li' }
}

for (const scene of ['visible', 'delayed']) {
  test('register and execute ' + scene, async () => {
    let tool
    apply({ tools: { register(value) { tool = value } } }, { site: fixture(scene) })
    const result = await tool.execute({ query: '王菲' }, { signal: AbortSignal.timeout(25000) })
    const { titles, actions } = JSON.parse(result)
    assert.deepEqual(titles, ['红豆', '如愿'])
    assert.deepEqual(actions, [...(scene === 'delayed' ? ['expand'] : []), 'fill', 'submit'])
  })
}

test('require authority and reject model-selected targets', async () => {
  const ctx = { signal: new AbortController().signal }
  await assert.rejects(searchTool().execute({ query: 'x' }, ctx), /not_configured/)
  const demo = searchTool(fixture('visible'))
  await assert.rejects(demo.execute({ query: 'x', url: 'https://invalid.example' }, ctx), /invalid_query/)
  await assert.rejects(searchTool({url:'http://invalid.example'}).execute({ query:'x' },ctx), /invalid_site/)
})

test('cancel after fill prevents submit', async () => {
  const stop = new AbortController()
  const site = fixture('visible')
  await withPage(site, AbortSignal.timeout(12000), async page => {
    const port = new SearchPage(page, site, '王菲')
    const act = port.perform.bind(port)
    port.perform = async (...args) => { await act(...args); stop.abort() }
    await assert.rejects(execute(port, stop.signal), { name: 'AbortError' })
    assert.equal(await page.evaluate(() => window.readTrial().count), 0)
  })
})

test('default installation searches only the bundled example', async () => {
  let tool
  apply({ tools: { register(value) { tool = value } } })
  const result = await tool.execute({ query: 'Rust' }, { signal: new AbortController().signal })
  assert.deepEqual(JSON.parse(result).titles, ['Rust 程序设计', 'Rust 异步编程'])
})

test('reject replaced controls and refuse results from a changed target', async () => {
  const site = fixture('visible')
  const signal = AbortSignal.timeout(15000)
  await withPage(site, signal, async page => {
    const port = new SearchPage(page, site, '王菲')
    await port.observe()
    await port.perform('fill', signal)
    await port.observe()
    await page.evaluate(() => {
      const button = document.querySelector('form button')
      button.replaceWith(button.cloneNode(true))
    })
    await assert.rejects(port.perform('submit', signal), /target_changed/)
    assert.equal(await page.evaluate(() => window.readTrial().count), 0)
  })
  await withPage(site, signal, async page => {
    const port = new SearchPage(page, site, '王菲')
    for (const action of ['fill', 'submit']) {
      await port.observe()
      await port.perform(action, signal)
    }
    await port.observe()
    await page.evaluate(() => { location.hash = 'other' })
    await assert.rejects(port.read(), /target_changed/)
  })
})
