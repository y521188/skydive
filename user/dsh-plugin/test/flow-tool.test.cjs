const assert = require('node:assert/strict')
const test = require('node:test')
const { apply } = require('../dist')
const signal = AbortSignal.timeout(25000)
const plan = '["set","topic","A42"]\n["click","save"]\n["read","result"]'

function load(flow) {
  const tools = {}
  let unload
  apply({tools:{register(tool) { tools[tool.name] = tool }}, effect(init) { unload = init() }},
    {flow, reuse:false})
  return { ...tools, unload }
}

test('flow registration is opt-in and isolated from search', async () => {
  assert.equal(load().skydive_flow, undefined)
  const { skydive_flow: tool, skydive_search, unload } = load('demo')
  assert.ok(skydive_search)
  await assert.rejects(tool.execute({plan, url:'file:///x.html'}, {signal}), /invalid/)
  const result = JSON.parse(await tool.execute({plan}, {signal}))
  assert.equal(result.steps.at(-1).value, 'record-A42')
  await unload()
  await assert.rejects(tool.execute({plan}, {signal}))
})

test('native write scopes fail closed without permission and invalid targets are rejected', async () => {
  const target = {kind:'windows', pid:123, title:'test', set:['topic'], read:[], click:[]}
  await assert.rejects(load(target).skydive_flow.execute({plan},{signal}), /denied/)
  assert.throws(() => load({...target,pid:0}))
  assert.throws(() => load({...target,read:'topic'}))
})
