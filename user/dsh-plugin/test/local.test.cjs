const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { parseSearch } = require('../dist/local')
const { Gate, route } = require('../dist/resident')

test('local-first is opt-in and anchored to a single explicit command', () => {
  const profile = (...args) => JSON.parse(execFileSync(process.execPath, ['profile.cjs', ...args]))
  assert.equal(profile('--resident').at(-1).insert[0].config.localFirst, false)
  assert.equal(profile('--local-first').at(-1).insert[0].config.localFirst, true)
  for (const query of ['Rust', 'C++']) assert.deepEqual(parseSearch('搜索 ' + query), {query, limit:20})
  for (const query of ['王菲', '猫或狗', '刚才那个', '先别搜'])
    assert.deepEqual(parseSearch('搜索「' + query + '」'), {query, limit:20})
  assert.deepEqual(parseSearch('请在测试页搜索「Rust 入门」，返回前两本书'), {query:'Rust 入门', limit:2})
  for (const line of ['搜索 猫或狗', '搜索 刚才那个', '搜索 先别搜', '搜索 王菲',
    '不要搜索 Rust', '搜索 王菲然后删除', '搜索 Rust 并打开第一项', '搜索 「a」或「b」',
    '搜索 Rust？', '搜索「」', '搜索 https://example.com', '搜索 x\n', '搜索「a\u0000」', '搜索 ' + 'x'.repeat(129)])
    assert.equal(parseSearch(line), undefined, line)
})

test('common search phrases preserve literal text and bound the title count', () => {
  for (const [line, query, limit] of [
    ['请帮我在测试页搜一下“Rust 入门”，返回前3本书', 'Rust 入门', 3],
    ['搜一搜 "王菲", 返回前一首曲名', '王菲', 1],
    ['帮我搜索一下 C++，返回前十条', 'C++', 10],
    ['搜索“书，返回前两条”', '书，返回前两条', 20],
    ['搜索「"双引号"」', '"双引号"', 20],
  ]) assert.deepEqual(parseSearch(line), {query, limit}, line)
  for (let limit = 1; limit <= 20; limit++)
    assert.deepEqual(parseSearch('搜一下 Rust，返回前' + limit + '条'), {query:'Rust', limit})
})

test('ambiguous or compound requests dispatch neither a tool nor a model', async () => {
  const { log, run } = fixture()
  for (const line of [
    '帮我搜一下 刚才那个', '不要帮我搜索一下 Rust', '搜一下 王菲', '搜一搜 Rust 或 Go',
    '搜一下“猫”或“狗”', '帮我搜索一下 "猫" 然后打开', '搜一下“猫"', '搜一下「猫”',
    '搜一下“”', '搜一下" Rust"', '搜一下“Rust\nGo”', '搜一下 Rust，返回前0条',
    '搜一下 Rust，返回前21条', '搜一下 Rust，返回前01条', '搜一下 Rust，返回前两条再删除',
  ]) await assert.rejects(run(line), {search:'rejected'}, line)
  assert.deepEqual(log, [])
})

function fixture(change = '') {
  const gate = new Gate()
  const controller = new AbortController()
  const log = []
  gate.owner = {}
  const tool = gate.wrap({ execute: async args => {
    log.push(args.query)
    if (change === 'unknown') throw Error('submission_outcome_unknown: do not retry')
    return JSON.stringify({titles:['搜索 其他', '答案', '第三项']})
  } })
  const tools = { execute: async ({agent, signal, calls}) => {
    assert.equal(agent, gate.owner)
    assert.equal(calls.length, 1)
    const [call] = calls
    assert.equal(call.name, 'skydive_search')
    if (change === 'denied') return {results:[]}
    const args = JSON.parse(call.arguments)
    if (change === 'query') args.query = 'changed'
    const value = await tool.execute(args, {agent, signal, callId:change === 'id' ? 'wrong' : call.id})
    if (change === 'abort') controller.abort()
    return {results:[{callId:call.id, result:{value:change === 'spoof' ? '{}' : value, isError:false}}]}
  } }
  const run = (text, local = true) => route(gate, tools, text, controller.signal, local, async prompt => {
    log.push('model:' + prompt)
    await tool.execute({query:'model'}, {agent:gate.owner, signal:controller.signal})
    return 'model answer'
  })
  return {log, run, controller}
}

test('local result is data, model requires explicit selection, ordinary mode unchanged', async () => {
  const { log, run } = fixture()
  assert.equal(await run('搜索「王菲」，返回前两首曲名'), '搜索 其他\n答案')
  for (const line of ['改成其他的', '搜索 猫或狗', '搜索 刚才那个', '搜索 先别搜'])
    await assert.rejects(run(line), {search:'rejected'})
  assert.deepEqual(log, ['王菲'])
  assert.equal(await run('模型：查找 Rust'), 'model answer')
  assert.equal(await run('搜索 Rust', false), 'model answer')
  assert.deepEqual(log.slice(1), ['model:查找 Rust','model','model:搜索 Rust','model'])
})

test('a requested count slices one verified result in order', async () => {
  const { log, run } = fixture()
  assert.equal(await run('帮我搜一下“Rust 编程”，返回前1本书'), '搜索 其他')
  assert.deepEqual(log, ['Rust 编程'])
})

test('no fallback on denial, changed binding, cancellation, unknown or tampered result', async () => {
  for (const change of ['denied','query','id','abort','unknown','spoof','before']) {
    const {log, run, controller} = fixture(change)
    if (change === 'before') controller.abort()
    await assert.rejects(run('搜索 Rust'), change === 'unknown' ? {search:'submission_outcome_unknown'} : /turn_failed/)
    assert.deepEqual(log, ['abort','unknown','spoof'].includes(change) ? ['Rust'] : [])
  }
})
