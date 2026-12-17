const test = require('node:test')
const assert = require('node:assert/strict')
const {planLines} = require('../dist/planner')
const {runFlow} = require('../dist/flow')
const start = {type:'text-delta',index:0,text:'["read","status"]\n'}
const tail = {type:'text-delta',index:0,text:'["read","title"]'}
const end = {type:'block-end',index:0,block:{type:'text',text:start.text + tail.text}}
const done = {type:'finish',reason:{kind:'stop'}}

test('dispatch complete lines during generation, commit the tail only after clean stop', async () => {
  const log = []
  async function* generate() {
    yield start
    assert.deepEqual(log, ['status'])
    yield tail
    yield end
    yield done
    assert.deepEqual(log, ['status'])
  }
  const signal = AbortSignal.timeout(5000)
  await runFlow(planLines(generate(),signal), async ([,key])=>{log.push(key);return key}, signal)
  assert.deepEqual(log, ['status','title'])
})

test('reject truncated, revised, extra and tool chunks without dispatching tail', async () => {
  for (const chunks of [[end], [end,done,done], [{...end,block:{type:'text',text:'other'}}],
    [{type:'tool-call-delta'}], [end,{type:'finish',reason:{kind:'length'}}]]) {
    const signal = AbortSignal.timeout(5000)
    const log = []
    await assert.rejects(runFlow(planLines([start,tail,...chunks],signal),
      async ([,key])=>{log.push(key);return key},signal), /1 verified/)
    assert.deepEqual(log, ['status'])
  }
})
