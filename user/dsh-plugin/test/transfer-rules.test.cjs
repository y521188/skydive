const test = require('node:test')
const assert = require('node:assert/strict')
const { apply } = require('../dist')
const native = require('../dist/windows-flow')

const pair = ['src_value','dst_field']
const expected = '样本-É'
const rule = [...pair,expected]
function register(transfers) {
  const window = {kind:'windows',executable:'C:\\Example.exe',read:['value'],set:[],click:[]}
  const windows = {src:{...window,title:'Source'},dst:{...window,title:'Destination',set:['field','other']}}
  let tool
  apply({get:()=>({current:()=> 'workspace-write'}),tools:{register(t) {
    if (t.name==='skydive_flow') tool=t
  }}}, {flow:{kind:'group',windows,transfers},reuse:false})
  return tool
}

test('transfer rules require a single well-formed expected value per pair', () => {
  for (const bad of [pair,[...rule,'extra'],null,...[null,123,'','x\n','\u007f','\ud800','中'.repeat(683)]
    .map(v=>[...pair,v])]) assert.throws(()=>register([bad]),/invalid_transfer/)
  assert.throws(()=>register([rule,[...pair,'other']]),/invalid_transfer/)
  assert.throws(()=>register([rule,rule]),/invalid_transfer/)
  assert.throws(()=>register(new Array(1)),/invalid_transfer/)
  assert.doesNotThrow(()=>register([[...pair,'x'.repeat(2048)]]))
  assert.doesNotThrow(()=>register([]))
})

test('check the exact observation for this route before opening a destination', async t => {
  let current = expected
  const opened = []
  t.mock.method(native,'openWindow',scope=>{
    opened.push(scope.title)
    return {close(){}, async send([op,,arg],beforeCommit) {
      if (op!=='set') return current
      await beforeCommit()
      return arg
    }}
  })
  const config = [[...rule],['src_value','dst_other','other']]
  const tool = register(config)
  config[0][2] = 'other'
  assert.ok(!tool.description.includes(expected))
  const run = (op,key='dst_field') => tool.execute({plan:JSON.stringify(op)+'\n'+
    JSON.stringify(['set',key,'src_value'])},{agent:{session:{}},signal:AbortSignal.timeout(5000)})
  for (const value of ['other',expected+' ',expected.toLowerCase(),expected.normalize('NFD')]) {
    current = value
    for (const cmd of [['read','src_value'],['wait','src_value',value],['watch','src_value','old']]) {
      opened.length = 0
      await assert.rejects(run(cmd),/^Error: flow_rejected: 1 verified, no_pending_write: do not retry \[validation\]$/)
      assert.deepEqual(opened,['Source'])
    }
  }
  current = expected
  const result = JSON.parse(await run(['read','src_value']))
  assert.deepEqual(result.steps.map(step=>step.value),[expected,expected])
})
