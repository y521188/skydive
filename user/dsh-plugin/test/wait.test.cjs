const test = require('node:test')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { withPage, SearchPage } = require('../dist/page')
const { execute } = require('../dist/engine')

const site = {
  url: pathToFileURL('../../benchmarks/search.html').href + '?scene=delayed&seed=212',
  open: '#open', input: 'input', submit: 'form button', results: 'ol li',
}

test('page-confirmed expansion precedes input and exactly one submit', async () => {
  const signal = AbortSignal.timeout(15000)
  await withPage(site, signal, async page => {
    const result = await execute(new SearchPage(page, site, '王菲'), signal)
    assert.deepEqual(result.titles, ['红豆', '如愿'])
    const trial = await page.evaluate(() => window.readTrial())
    assert.equal(trial.count, 1)
    assert.equal(trial.inputs.length, 1)
    assert.ok(trial.inputs[0][1] > trial.expanded)
  })
})

for (const reason of ['target_changed', 'ambiguous_target']) {
  test('stop during the wait on ' + reason, async () => {
    const signal = AbortSignal.timeout(15000)
    await withPage(site, signal, async page => {
      const port = new SearchPage(page, site, '王菲')
      await port.observe()
      await port.perform('expand', signal)
      const observation = assert.rejects(port.observe(), new RegExp(reason))
      await page.evaluate(reason => {
        if (reason === 'target_changed') location.hash = 'other'
        else document.body.append(document.createElement('input'))
      }, reason)
      await observation
      assert.equal(await page.evaluate(() => window.readTrial().count), 0)
    })
  })
}
