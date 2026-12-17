const test = require('node:test')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { withPage } = require('../dist/page')
const { runPage } = require('../dist/edge-flow')
const scope = { kind:'edge', url:pathToFileURL('sample.html').href, read:['state'], set:['topic'],
  click:[{key:'save',check:'state',equals:'done'}] }
const plan = '["set","topic","Rust"]\n["click","save"]\n["wait","state","done"]\n["read","state"]\n'

function visit(run) {
  const signal = AbortSignal.timeout(15000)
  return withPage(scope, signal, async page => {
    await page.setContent('<input id="topic"><button id="save">save</button><div id="state">pending</div>')
    await page.evaluate(() => {
      window.calls = 0
      document.addEventListener('click', () => {
        window.calls++
        if (document.querySelector('input').value === 'Rust')
          setTimeout(() => document.querySelector('#state').textContent = 'done', 125)
      })
    })
    await run(page, signal)
  })
}

test('verified Edge flow observes delayed changes, never repeats the click', () => visit(async (page, signal) => {
  const results = await runPage(page, scope, [plan], signal)
  assert.deepEqual(results.map(r => r.value), ['Rust','done','done','done'])
  await assert.rejects(runPage(page, scope, ['["click","save"]\n'], signal), /do not retry/)
  assert.equal(await page.evaluate(() => window.calls), 1)
}))

test('watch returns an unknown changed value and rejects out-of-scope controls', () => visit(async (page, signal) => {
  await page.evaluate(() => setTimeout(() => { document.querySelector('#state').textContent = 'updated' }, 350))
  const [result] = await runPage(page, scope, ['["watch","state","pending"]\n'], signal)
  assert.equal(result.value, 'updated')
  await assert.rejects(runPage(page, scope, ['["watch","topic","x"]\n'], signal))
}))

test('replacement, unconfigured click, duplicates and changed document fail before click', () => visit(async (page, signal) => {
  await assert.rejects(runPage(page, scope, ['["click","other"]\n'], signal))
  const conflict = { ...scope, click:[{key:'save',check:'topic',equals:'denied'}, ...scope.click] }
  await assert.rejects(runPage(page, conflict, ['["click","save"]\n'], signal))
  for (const mode of ['replace','duplicate','navigate']) {
    async function* change() {
      yield '["read","state"]\n'
      await page.evaluate(mode => {
        const el = document.querySelector('#save')
        if (mode === 'replace') el.replaceWith(el.cloneNode(true))
        if (mode === 'duplicate') el.after(el.cloneNode(true))
        if (mode === 'navigate') location.hash = 'elsewhere'
      }, mode)
      yield '["click","save"]\n'
    }
    await assert.rejects(runPage(page, scope, change(), signal))
    if (mode === 'duplicate') await page.evaluate(() => document.querySelectorAll('#save')[1].remove())
  }
  assert.equal(await page.evaluate(() => window.calls), 0)
}))
