const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { setImmediate: nextTurn } = require('node:timers/promises')
const cp = require('node:child_process')
const { apply } = require('../dist')
const { executable, spawnWindow } = require('./window.cjs')

function observe(t) {
  const helpers = []
  const spawn = cp.spawn
  t.mock.method(cp,'spawn',(file,args,options)=>{
    const child = spawn(file,args,options)
    if (file.endsWith('skydive-uia.exe')) {
      const write = t.mock.method(child.stdin,'write')
      helpers.push({child,args,write,closed:once(child,'close')})
      t.after(()=>{ if (child.exitCode===null && !child.signalCode) child.kill() })
    }
    return child
  })
  return helpers
}

function register(t, flow, config={prewarmWindows:true}, lifecycle=true) {
  let tool, dispose
  const ctx = {
    get:()=>({current:()=> 'workspace-write'}),
    tools:{register(value){if (value.name==='skydive_flow') tool=value}},
  }
  if (lifecycle) ctx.effect = init=>{dispose=init();t.after(dispose)}
  apply(ctx,{flow,reuse:false,...config})
  const run = (plan,signal=AbortSignal.timeout(15000),agent={session:{}})=>tool.execute({plan},{signal,agent})
  return {run,dispose}
}

async function window(t) {
  const child = spawnWindow()
  t.after(()=>child.kill())
  const [data] = await once(child.stdout,'data',{signal:AbortSignal.timeout(12000)})
  assert.equal(data.toString().trim(),'ready')
  return {kind:'windows',executable,title:'Skydive test '+child.pid,read:['state','topic'],set:[],click:[]}
}

const read = '["read","state"]'
test('standby requires opt-in, valid Windows config and an unload hook', async t=>{
  const helpers = observe(t)
  const scope = {kind:'windows',title:'test',pid:42,read:['state'],set:[],click:[]}
  register(t,scope,{})
  register(t,scope,{prewarmWindows:'true'})
  register(t,scope,undefined,false)
  register(t,'demo')
  assert.throws(()=>register(t,{...scope,pid:0}),/invalid_target/)
  assert.equal(helpers.length,0)
  const {run,dispose} = register(t,{...scope,set:['topic']})
  assert.equal(helpers.length,1)
  await assert.rejects(run(read,undefined,null),/native_write_denied/)
  await assert.rejects(run(read,AbortSignal.abort()),/abort/i)
  assert.equal(helpers[0].write.mock.callCount(),0)
  await dispose()
  await helpers[0].closed
  assert.equal(helpers[0].write.mock.callCount(),0)
  await assert.rejects(run(read),/abort/i)
  assert.equal(helpers.length,1)
})

test('expired and exited standbys are never bound', {timeout:40000}, async t=>{
  const helpers = observe(t)
  const flow = {kind:'windows',title:'Skydive expiry',pid:process.pid,read:['state'],set:[],click:[]}
  const {run} = register(t,flow)
  const start = performance.now()
  await helpers[0].closed
  assert.ok(performance.now()-start>=14000)
  assert.equal(helpers[0].write.mock.callCount(),0)
  await assert.rejects(run(read),/flow_rejected/)
  assert.deepEqual(helpers[1].args,[])
  const other = register(t,flow)
  helpers[2].child.kill()
  await helpers[2].closed
  await assert.rejects(other.run(read),/flow_rejected/)
  assert.deepEqual(helpers[3].args,[])
  assert.equal(helpers.length,4)
})

test('a failed launch falls back before binding, never after a failed binding', async t=>{
  const spawn = cp.spawn
  const attempts = []
  t.mock.method(cp,'spawn',(file,args,options)=>{
    if (file.endsWith('skydive-uia.exe')) {
      attempts.push(args)
      if (attempts.length===1) throw Error('unavailable')
    }
    return spawn(file,args,options)
  })
  const scope = {kind:'windows',title:'Skydive absent',pid:process.pid,read:['state'],set:[],click:[]}
  const first = register(t,scope)
  await assert.rejects(first.run(read),/flow_rejected/)
  assert.deepEqual(attempts,[['--prewarm'],[]])
  const second = register(t,scope)
  await assert.rejects(second.run(read),/flow_rejected/)
  await nextTurn()
  assert.deepEqual(attempts,[['--prewarm'],[],['--prewarm']])
})

test('missing pipes on asynchronous launch failure leave no standby or unhandled error', async t=>{
  const scope = await window(t)
  const spawn = cp.spawn
  const attempts = []
  t.mock.method(cp,'spawn',(file,args,options)=>{
    if (!file.endsWith('skydive-uia.exe')) return spawn(file,args,options)
    attempts.push(args)
    if (args.length===0) return spawn(file,args,options)
    // Node can return before it sets up the pipes on resource exhaustion.
    const failed = new cp.ChildProcess()
    process.nextTick(()=>{
      failed.emit('error',Object.assign(Error('no pipes'),{code:'EMFILE'}))
      failed.emit('close',-1,null)
    })
    return failed
  })
  const {run,dispose} = register(t,scope)
  assert.equal(JSON.parse(await run(read)).steps[0].value,'pending')
  await nextTurn()
  assert.deepEqual(attempts,[['--prewarm'],[],['--prewarm']])
  await dispose()
})

test('one standby serves only the first permitted group binding', async t=>{
  const helpers = observe(t)
  const src = await window(t), dst = await window(t)
  dst.set.push('topic')
  const {run,dispose} = register(t,{kind:'group',windows:{src,dst},transfers:[['src_state','dst_topic','pending']]})
  const copy = '["set","dst_topic","src_state"]'
  await assert.rejects(run(copy),/0 verified, no_pending_write.*validation/)
  assert.equal(helpers[0].write.mock.callCount(),0)
  const result = await run('["read","src_state"]'+'\n'+copy+'\n["read","dst_topic"]')
  assert.deepEqual(JSON.parse(result).steps.map(s=>s.value),['pending','pending','pending'])
  await nextTurn()
  assert.deepEqual(helpers.map(h=>h.args),[['--prewarm'],[],['--prewarm']])
  assert.deepEqual(helpers.slice(0,2).map(h=>JSON.parse(h.write.mock.calls[0].arguments[0])[1]),[src.title,dst.title])
  assert.equal(helpers[2].write.mock.callCount(),0)
  const discovery = JSON.parse(await run('DISCOVER dst'))
  assert.ok(discovery.steps.controls.some(c=>c.id==='topic'))
  assert.equal(JSON.parse(helpers[2].write.mock.calls[0].arguments[0])[2],'discover')
  await dispose()
  await nextTurn()
  assert.equal(helpers.length,3)
  await Promise.all(helpers.map(h=>h.closed))
})

test('unload during watch stops a claimed helper without dispatching the next write', async t=>{
  const helpers = observe(t)
  const scope = await window(t)
  scope.set.push('topic')
  const {run,dispose} = register(t,scope)
  const pending = run('["read","state"]\n["watch","state","pending"]\n["set","topic","late"]')
  const h = helpers[0]
  const watching = Promise.withResolvers()
  const write = h.child.stdin.write.bind(h.child.stdin)
  h.child.stdin.write = (data,...args)=>{
    const result = write(data,...args)
    if (data.startsWith('["watch"')) watching.resolve()
    return result
  }
  await Promise.race([watching.promise,pending.then(()=>assert.fail('unexpected success'))])
  await dispose()
  await assert.rejects(pending,/flow_cancelled: 1 verified, no_pending_write/)
  await h.closed
  await nextTurn()
  assert.equal(helpers.length,1)
  assert.equal(h.write.mock.calls.some(c=>c.arguments[0].startsWith('["set"')),false)
  const check = register(t,{...scope,set:[]},{})
  assert.equal(JSON.parse(await check.run('["read","topic"]')).steps[0].value,'')
})
