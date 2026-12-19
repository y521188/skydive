const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const { runFlow } = require('../dist/flow')
const { PassThrough } = require('node:stream')
const { WindowStandby, openWindow } = require('../dist/windows-flow')

function fakeHelper(t) {
  const child=Object.assign(new cp.ChildProcess(),{
    pid:42,stdin:new PassThrough(),stdout:new PassThrough(),
  })
  child.kill=t.mock.fn(()=>true)
  child.stdin.once('finish',()=>{
    child.stdout.end()
    setImmediate(()=>child.emit('close',1,null))
  })
  t.mock.method(cp,'spawn',()=>child)
  return child
}

for (const mode of ['emit','destroy']) {
  const failOutput = child => mode==='emit' ? child.stdout.emit('error',Error('pipe')) :
    child.stdout.destroy(Error('pipe'))

  test('output failure retires an unbound standby: '+mode,async t=>{
    const child=fakeHelper(t)
    const standby=new WindowStandby()
    try {
      standby.prepare()
      failOutput(child)
      assert.equal(standby.take(),undefined)
      assert.equal(child.stdin.writableEnded,true)
      assert.equal(child.kill.mock.callCount(),1)
    } finally { await standby.dispose() }
  })

  test('a broken output after ready prevents the pending commit: '+mode,async t=>{
    const child=fakeHelper(t)
    const sent=[]
    child.stdin.on('data',b=>sent.push(String(b)))
    const session=openWindow({kind:'windows',pid:42,title:'test',set:['field'],read:[],click:[]},
      AbortSignal.timeout(3000))
    try {
      const pending=session.send(['set','field','sample'],async()=>{
        failOutput(child)
      })
      child.stdout.write('ready\n')
      await assert.rejects(pending,/uia_unavailable/)
      assert.ok(!sent.includes('commit\n'))
      assert.equal(child.stdin.writableEnded,true)
    } finally { session.close() }
  })

  test('a failed scheduler cannot authorize a queued reply: '+mode,async t=>{
    const child=fakeHelper(t)
    const dispatch=t.mock.fn()
    child.stdin.once('data',line=>{
      child.stdout.write(line)
      failOutput(child)
    })
    await assert.rejects(runFlow(['["click","save"]\n'],dispatch,AbortSignal.timeout(3000)),
      /0 verified, no_pending_write: do not retry \[validation\]/)
    assert.equal(dispatch.mock.callCount(),0)
  })
}

test('broken hotkey output invalidates a queued ready line',async t=>{
  const child=fakeHelper(t)
  const stop=new AbortController()
  const pending=require('../dist/stop-key').acquireStopKey(stop,stop.signal)
  child.stdout.write('ready\n')
  child.stdout.destroy(Error('pipe'))
  await assert.rejects(pending,/stop_key_unavailable/)
  assert.equal(stop.signal.aborted,true)
  assert.equal(child.stdin.writableEnded,true)
})

test('hotkey output failure cancels a running task',async t=>{
  const child=fakeHelper(t)
  const stop=new AbortController()
  const pending=require('../dist/stop-key').acquireStopKey(stop,stop.signal)
  child.stdout.write('ready\n')
  const release=await pending
  try {
    child.stdout.emit('error',Error('pipe'))
    assert.equal(stop.signal.aborted,true)
  } finally { await release() }
})

test('hotkey output failure during release cannot confirm clean shutdown',async t=>{
  const child=fakeHelper(t)
  const stop=new AbortController()
  const pending=require('../dist/stop-key').acquireStopKey(stop,stop.signal)
  child.stdout.write('ready\n')
  const release=await pending
  child.stdin.prependOnceListener('finish',()=>child.stdout.emit('error',Error('pipe')))
  await release()
  assert.equal(stop.signal.aborted,true)
})

test('scheduler output failure before authorization prevents dispatch',async t=>{
  const child=fakeHelper(t)
  const dispatch=t.mock.fn()
  child.stdin.once('data',()=>child.stdout.emit('error',Error('pipe')))
  await assert.rejects(runFlow(['["click","save"]\n'],dispatch,AbortSignal.timeout(3000)),
    /0 verified, no_pending_write: do not retry \[validation\]/)
  assert.equal(dispatch.mock.callCount(),0)
  assert.equal(child.stdin.writableEnded,true)
  assert.doesNotThrow(()=>child.stdout.emit('error',Error('late pipe')))
})

for (const plan of ['DISCOVER','["read","state"]','["set","topic","value"]']) {
  test('cancel during hotkey cleanup suppresses late success but keeps adapter failures: '+plan,async t=>{
    const flow={kind:'windows',executable:'C:\\Demo.exe',title:'test',read:['state'],set:['topic'],click:[]}
    let tool
    require('../dist').apply({get:()=>({current:()=> 'workspace-write'}),
      tools:{register(value){if(value.name==='skydive_flow') tool=value}}},{flow,stopKey:true,reuse:false})
    const cancel=new AbortController()
    const release=t.mock.fn(async()=>{await Promise.resolve();cancel.abort()})
    t.mock.method(require('../dist/stop-key'),'acquireStopKey',async()=>release)
    const adapter=t.mock.method(require('../dist/windows-flow'),'windowsFlow',async()=>{
      if (plan.startsWith('["set"')) throw Error('flow_rejected: 0 verified, write_unknown: do not retry [adapter]')
      return {value:'late'}
    })
    const run=signal=>tool.execute({plan},{signal,agent:{session:{}}})
    const failure=/write_unknown: do not retry/
    const write=plan.startsWith('["set"')
    await assert.rejects(run(cancel.signal),write ? failure : /flow_aborted: do not retry/)
    assert.equal(adapter.mock.callCount(),1)
    assert.equal(release.mock.callCount(),1)
    if (write) return
    assert.match(await run(new AbortController().signal),/late/)
    assert.equal(release.mock.callCount(),2)
  })
}

test('late spawn errors without stdio never dispatch, retry or escape to the host',async t=>{
  let attempts=0, dispatched=0
  t.mock.method(cp,'spawn',()=>{
    attempts++
    const child=new cp.ChildProcess()
    process.nextTick(()=>{
      child.emit('error',Object.assign(Error('no pipes'),{code:'EMFILE'}))
      child.emit('close',-1,null)
    })
    return child
  })
  const stop=new AbortController(), signal=stop.signal
  const action=()=>{dispatched++}
  await assert.rejects(runFlow(['["click","save"]\n'],action,signal),/0 verified, no_pending_write/)
  await assert.rejects(require('../dist/engine').execute({observe:action},signal),/engine_disconnected/)
  await assert.rejects(require('../dist/stop-key').acquireStopKey(stop,signal),/stop_key_unavailable/)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(attempts,3)
  assert.equal(dispatched,0)
})

for (const cancel of [false,true]) test('flow scheduler exits via EOF, cancel=' + cancel, {timeout:8000}, async t=>{
  const spawn = cp.spawn
  const controller = new AbortController()
  let child, closed, attempts = 0
  t.mock.method(cp,'spawn',(...args)=>{
    child = spawn(...args)
    closed = new Promise(resolve=>child.once('close',resolve))
    t.after(()=>child.stdin.end())
    child.kill = ()=>{
      attempts++
      if (attempts===1) child.emit('error',Object.assign(Error('kill EPERM'),{code:'EPERM'}))
      return false
    }
    return child
  })
  const log = []
  const pending = runFlow(['["read","status"]\n["click","save"]\n'], async ([op])=>{
    log.push(op)
    if (cancel) controller.abort()
    return 'ok'
  },controller.signal)
  if (cancel) await assert.rejects(pending,/cancelled/)
  else await pending
  assert.equal(child.stdin.writableEnded,true)
  assert.deepEqual(log,cancel ? ['read'] : ['read','click'])
  assert.equal(await closed,0)
  assert.equal(attempts,cancel ? 1 : 0)
})

test('flow scheduler ends a child that ignores EOF after the grace period', {timeout:6000}, async t=>{
  const spawn = cp.spawn
  let child, closed, attempts = 0
  const helper = [
    'const readline=require("node:readline")',
    'const input=readline.createInterface({input:process.stdin})',
    'input.on("line",line=>{const frame=JSON.parse(line);process.stdout.write(JSON.stringify(frame)+"\\n")})',
    'input.on("close",()=>setInterval(()=>{},1000))',
  ].join(';')
  t.mock.method(cp,'spawn',()=>{
    child=spawn(process.execPath,['-e',helper],{stdio:['pipe','pipe','ignore'],windowsHide:true})
    closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})))
    const kill=child.kill.bind(child)
    child.kill=(...args)=>{attempts++;return kill(...args)}
    t.after(()=>{if(child.exitCode===null&&!child.signalCode)kill()})
    return child
  })
  const result=await runFlow(['["read","status"]\n'],async()=> 'ok',AbortSignal.timeout(3000))
  assert.equal(result[0].value,'ok')
  const exit=await closed
  assert.equal(exit.code,null)
  assert.equal(exit.signal,'SIGTERM')
  assert.equal(attempts,1)
})
