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

test('denied group actions never open a helper or consume its standby', async t => {
  const opened = []
  t.mock.method(native,'openWindow',scope=>{
    opened.push(scope.title)
    return {close(){},async send([op,key]) {
      if (op==='read' && key==='value') return expected
      throw Error('not_allowed')
    }}
  })
  const tool = register([rule])
  const run = (...lines)=>tool.execute({plan:lines.map(v=>JSON.stringify(v)).join('\n')},
    {agent:{session:{}},signal:AbortSignal.timeout(5000)})
  const denied = [['read','dst_field'],['wait','dst_field','x'],['watch','dst_other','x'],
    ['click','dst_value'],['select','src_value'],['toggle','src_value','on']]
  for (const cmd of denied) await assert.rejects(run(cmd),/0 verified.*adapter/)
  assert.deepEqual(opened,[])
  await assert.rejects(run(['read','src_value'],['click','dst_value']),/1 verified.*adapter/)
  assert.deepEqual(opened,['Source'])
  await run(['read','dst_value'])
  assert.deepEqual(opened,['Source','Destination'])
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

test('numeric suffix rules are explicit, bounded and require a readable destination', async t => {
  const format = {prefix:'SO-',digits:6}
  const route = ['src_value','dst_value']
  const window = {kind:'windows',executable:'C:\\Example.exe',read:['value'],set:[],click:[]}
  const windows = {src:{...window,title:'Source'},dst:{...window,title:'Target',set:['value'],
    click:[{key:'save',check:'value',equals:'saved'}]}}
  function plugin(spec) {
    let tool
    apply({get:()=>({current:()=> 'workspace-write'}),tools:{register(t) {
      if (t.name==='skydive_flow') tool=t
    }}}, {flow:{kind:'group',windows,transfers:[[...route,spec]]},reuse:false})
    return tool
  }
  assert.throws(()=>register([[...pair,format]]),/invalid_transfer/)
  for (const bad of [{},{...format,extra:1},[],{prefix:'SO-'},{digits:3},
    ...[0,1.1,33,'3',null].map(digits=>({...format,digits})),
    ...['','^.*','X'.repeat(33),'\r','编号',123].map(prefix=>({...format,prefix}))])
    assert.throws(()=>plugin(bad),/invalid_transfer/)

  let source, target = '', commits = 0, reads = 0
  const calls = []
  t.mock.method(native,'openWindow',scope=>({close(){},async send([op,,value],beforeCommit) {
    calls.push([scope.title,op])
    if (scope.title==='Source') return typeof source==='string' ? source : source[reads++]
    if (op==='read') return target
    await beforeCommit()
    commits++
    if (op==='set') target = value
    return op==='set' ? value : 'saved'
  }}))
  const tool = plugin(format)
  format.digits=9
  const read='["read","src_value"]', copy='["set","dst_value","src_value"]', save='["click","dst_save"]'
  const run=(...commands)=>tool.execute({plan:commands.join('\n')},
    {agent:{session:{}},signal:AbortSignal.timeout(10000)})
  await assert.rejects(run(save),/0 verified, no_pending_write.*validation/)
  assert.deepEqual(calls,[])
  for (source of ['SO-01','SO-0000000','XSO-123456','so-123456','SO-１２３４５６','SO-12345\n','SO-123456 ']) {
    calls.length=0
    await assert.rejects(run(read,copy,save),/1 verified, no_pending_write.*validation/)
    assert.deepEqual(calls,[['Source','read']])
  }
  source='SO-003251'
  await assert.rejects(run(read,'["set","dst_value","SO-003251"]'),/1 verified.*validation/)
  target='occupied'
  await assert.rejects(run(read,copy),/1 verified.*adapter/)
  assert.equal(target,'occupied')
  target=''
  source=['SO-003251','SO-003252']
  await assert.rejects(run(read,copy),/1 verified.*adapter/)
  assert.equal(commits,0)
  reads=0
  source=['SO-003251','SO-003251','SO-003252','SO-003252']
  await assert.rejects(run(read,copy,read,save),/3 verified.*adapter/)
  assert.equal(commits,1)
  assert.equal(target,'SO-003251')
  target=''
  source='SO-003253'
  await run(read,copy,save)
  assert.equal(target,source)
  assert.equal(commits,3)
})
