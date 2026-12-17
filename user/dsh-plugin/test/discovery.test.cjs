const test = require('node:test')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { searchTool } = require('../dist')
const { resolveSite } = require('../dist/controls')
const { withPage, SearchPage } = require('../dist/page')
const { execute } = require('../dist/engine')

const target = { url: pathToFileURL('sample.html').href, discover: true }
const site = resolveSite(target)
const ctx = () => ({ signal: AbortSignal.timeout(20000) })

test('host can opt in without selectors, model cannot change the target', async () => {
  const tool = searchTool(target)
  const result = JSON.parse(await tool.execute({ query: 'Rust' }, ctx()))
  assert.deepEqual(result.titles, ['Rust 程序设计', 'Rust 异步编程'])
  await assert.rejects(tool.execute({ query: 'Rust', discover: false }, ctx()), /invalid_query/)
  assert.throws(() => resolveSite({ ...target, input: '#override' }), /invalid_site/)
})

test('recognizes a labelled toggle and waits for its linked search form', async () => {
  const { signal } = ctx()
  await withPage(site, signal, async page => {
    await page.setContent(`
      <button type="button" aria-controls="box" aria-expanded="false"
        onclick="this.hidden=true;setTimeout(()=>document.querySelector('form').hidden=false,100)">展开搜索</button>
      <form hidden id="box" onsubmit="event.preventDefault();document.querySelector('ul').innerHTML='<li>结果</li>'">
        <input role="searchbox"><input type="submit" value="查找">
      </form><ul></ul>`)
    const result = await execute(new SearchPage(page, site, '书'), signal)
    assert.deepEqual(result, { actions: ['expand', 'fill', 'submit'], titles: ['结果'] })
  })
})

test('draft, dialog, ambiguous targets and changed submit identity fail closed', async () => {
  const { signal } = ctx()
  await withPage(site, signal, async page => {
    for (const mutation of ['draft', 'dialog', 'extra', 'cross-form', 'label', 'swap', 'disabled', 'conflict', 'list', 'method', 'image', 'external-image', 'reference']) {
      await page.reload()
      await page.evaluate(kind => {
        const form = document.querySelector('form')
        window.count = 0
        form.addEventListener('submit', () => window.count++)
        const input = document.querySelector('input')
        const button = document.querySelector('button')
        if (kind === 'image' || kind === 'external-image') {
          const image = document.createElement('input')
          image.type = 'image'
          image.alt = '搜索'
          form.id = 'target'
          image.setAttribute('form', form.id)
          const parent = kind === 'image' ? form : document.body
          parent.append(image)
        }
        if (kind === 'reference') {
          form.insertAdjacentHTML('beforeend', '<span id="d">删除</span>')
          button.setAttribute('aria-labelledby', 'd')
        }
        if (kind === 'draft') input.value = 'unfinished'
        if (kind === 'dialog') document.body.insertAdjacentHTML('beforeend', '<dialog open>check</dialog>')
        if (kind === 'extra') form.append(input.cloneNode())
        if (kind === 'cross-form') button.setAttribute('form', 'unknown')
        if (kind === 'label') button.textContent = '删除'
        if (kind === 'conflict') button.setAttribute('aria-label', 'Delete')
        if (kind === 'list') document.body.append(document.createElement('ul'))
        if (kind === 'method') button.setAttribute('formmethod', 'post')
        if (kind === 'disabled') button.setAttribute('aria-disabled', 'true')
        if (kind === 'swap') input.oninput = () => button.replaceWith(button.cloneNode(true))
      }, mutation)
      await assert.rejects(execute(new SearchPage(page, site, 'Rust'), signal))
      assert.equal(await page.evaluate(() => window.count), 0, mutation)
      if (mutation.endsWith('image') || mutation === 'reference') assert.equal(await page.locator('input[type=search]').inputValue(), '')
      if (mutation === 'draft') assert.equal(await page.locator('input').inputValue(), 'unfinished')
    }
  })
})
