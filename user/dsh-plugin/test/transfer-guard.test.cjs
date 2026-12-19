const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const { once } = require('node:events')
const { executable, spawnWindow } = require('./window.cjs')
const native = require('../dist/windows-flow')
const { apply } = require('../dist')

async function open(t, signal) {
  const child = spawnWindow()
  t.after(() => child.kill())
  const [message] = await once(child.stdout,'data',{signal})
  assert.equal(message.toString().trim(),'ready')
  return {kind:'windows',executable,title:'Skydive test ' + child.pid,
    read:['state','topic'],set:['topic'],click:[]}
}

// Simulate an external edit on the fixture. The planner never accepts an empty set.
async function clearField(openWindow, dst, signal) {
  const editor = openWindow(dst,signal)
  try { assert.equal(await editor.send(['set','topic','']),'') }
  finally { editor.close() }
}

function observeClick(t, dst, inject) {
  const original = native.openWindow
  const spawn = t.mock.method(cp,'spawn')
  const evidence = {injected:false}
  t.mock.method(native,'openWindow', (...args)=>{
    const first = spawn.mock.callCount()
    const window = original(...args)
    // Capture this session's helper before the independent editor starts.
    const helper = spawn.mock.calls.slice(first).find(c=>c.arguments[0].endsWith('skydive-uia.exe')).result
    const send = window.send
    window.send = async (command,check)=>{
      if (command[0]==='click' && args[0].title===dst.title) {
        evidence.helper = helper
        try { return await send(command,check) }
        catch (error) { evidence.failure = error.message; throw error }
      }
      const value = await send(command,check)
      if (command[0]==='set' && inject) {
        await inject(original)
        evidence.injected = true
      }
      return value
    }
    return window
  })
  return evidence
}

// Observe the save side effect independently of tool success/failure.
for (const drift of ['dst','src','none','initial','empty']) test('verify transferred field before click: ' + drift, async t => {
  const signal = AbortSignal.timeout(26000)
  const [src,dst] = await Promise.all([open(t,signal),open(t,signal)])
  const write = (scope,text) => native.windowsFlow(scope,[JSON.stringify(['set','topic',text])+'\n'],signal)
  await write(src,drift==='initial' ? 'nB111' : 'B111')
  const evidence = observeClick(t,dst,{
    src:()=>write(src,'nB111'),
    dst:()=>write(dst,'nB111'),
    empty:openWindow=>clearField(openWindow,dst,signal),
  }[drift])
  const windows = {
    src:{...src,set:[]},
    dst:{...dst,read:['state'],click:[{key:'save',check:'state',equals:'saved B111'}]},
  }
  let tool
  apply({get:()=>({current:()=> 'workspace-write'}),tools:{register(t) {
    if (t.name==='skydive_flow') tool=t
  }}}, {flow:{kind:'group',windows,transfers:[['src_topic','dst_topic','B111']]},reuse:false})
  // A later read must not legitimize a changed source for a previous transfer.
  const plan = ['["read","src_topic"]','["set","dst_topic","src_topic"]',
    '["read","src_topic"]','["click","dst_save"]'].join('\n')
  const run = tool.execute({plan},{signal,agent:{session:{}}})
  if (drift==='initial') {
    await assert.rejects(run,/flow_rejected: 1 verified, no_pending_write: do not retry \[validation\]/)
    const unchanged = await native.windowsFlow(dst,['["read","topic"]\n["read","state"]\n'],signal)
    assert.deepEqual(unchanged.map(r=>r.value),['','pending'])
    return
  }
  if (drift==='none') assert.equal(JSON.parse(await run).steps.at(-1).value,'saved B111')
  else {
    await assert.rejects(run,/flow_rejected: 3 verified, write_unknown: do not retry/)
    assert.equal(evidence.injected,true)
  }
  const result = await native.windowsFlow(dst,['["read","topic"]\n["read","state"]\n'],signal)
  assert.deepEqual(result.map(r=>r.value),
    [drift==='dst' ? 'nB111' : drift==='empty' ? '' : 'B111',drift==='none' ? 'saved B111' : 'pending'])
  if (drift==='src') assert.equal(evidence.failure,'stale_source')
  if (drift==='dst' || drift==='empty') {
    const {helper} = evidence
    assert.ok(helper)
    if (helper.exitCode===null && !helper.signalCode) await once(helper,'exit',{signal})
    assert.equal(helper.exitCode,23)
  }
})

for (const drift of [false,true]) test('format-bound UIA transfer, destination changed: '+drift,async t=>{
  const signal=AbortSignal.timeout(26000)
  const [src,dst] = await Promise.all([open(t,signal),open(t,signal)])
  const write = (scope,value)=>native.windowsFlow(scope,[JSON.stringify(['set','topic',value])+'\n'],signal)
  await write(src,'SO-003251')
  const evidence = observeClick(t,dst,drift ? ()=>write(dst,'SO-003252') : undefined)
  const windows = {src:{...src,set:[]},dst:{...dst,click:[{key:'save',check:'state',equals:'saved SO-003251'}]}}
  let tool
  apply({get:()=>({current:()=> 'workspace-write'}),tools:{register(t) {
    if (t.name==='skydive_flow') tool=t
  }}}, {flow:{kind:'group',windows,transfers:[['src_topic','dst_topic',{prefix:'SO-',digits:6}]]},reuse:false})
  const plan='["read","src_topic"]\n["set","dst_topic","src_topic"]\n["click","dst_save"]'
  const run=tool.execute({plan},{signal,agent:{session:{}}})
  if (drift) {
    await assert.rejects(run,/2 verified, write_unknown/)
    assert.equal(evidence.injected,true)
    const helper=evidence.helper
    if (helper.exitCode===null && !helper.signalCode) await once(helper,'exit',{signal})
    assert.equal(helper.exitCode,23)
  } else assert.equal(JSON.parse(await run).steps.at(-1).value,'saved SO-003251')
  const result=await native.windowsFlow(dst,['["read","topic"]\n["read","state"]\n'],signal)
  assert.deepEqual(result.map(r=>r.value),drift ? ['SO-003252','pending'] : ['SO-003251','saved SO-003251'])
})
