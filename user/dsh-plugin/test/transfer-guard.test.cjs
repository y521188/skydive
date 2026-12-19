const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { join } = require('node:path')
const native = require('../dist/windows-flow')
const { apply } = require('../dist')
const executable = join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')

async function open(t, signal) {
  const child = spawn(executable, ['-NoProfile','-STA','-File',join(__dirname,'window.ps1')],
    { windowsHide:true, stdio:['ignore','pipe','inherit'] })
  t.after(() => child.kill())
  const [message] = await once(child.stdout,'data',{signal})
  assert.equal(message.toString().trim(),'ready')
  return {kind:'windows',executable,title:'Skydive test ' + child.pid,
    read:['state','topic'],set:['topic'],click:[]}
}

// Inject a separate editor after a verified set. It only acts on these test
// windows. Observe the save side effect independently of tool success/failure.
for (const drift of ['dst','src','none','initial']) test('verify transferred field before click: ' + drift, async t => {
  const signal = AbortSignal.timeout(26000)
  const [src,dst] = await Promise.all([open(t,signal),open(t,signal)])
  const write = (scope,text) => native.windowsFlow(scope,[JSON.stringify(['set','topic',text])+'\n'],signal)
  await write(src,drift==='initial' ? 'nB111' : 'B111')
  const original = native.openWindow
  let injected = false
  t.mock.method(native,'openWindow', (...args)=>{
    const window = original(...args)
    const send = window.send
    window.send = async (command,check)=>{
      const value = await send(command,check)
      if (command[0]==='set' && (drift==='dst' || drift==='src')) {
        await write(drift==='dst' ? dst : src,'nB111')
        injected = true
      }
      return value
    }
    return window
  })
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
    assert.equal(injected,true)
  }
  const result = await native.windowsFlow(dst,['["read","topic"]\n["read","state"]\n'],signal)
  assert.deepEqual(result.map(r=>r.value),
    [drift==='dst' ? 'nB111' : 'B111',drift==='none' ? 'saved B111' : 'pending'])
})
