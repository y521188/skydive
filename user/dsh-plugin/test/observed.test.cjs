const test = require('node:test')
const assert = require('node:assert/strict')
const {once}=require('node:events')
const {spawnWindow}=require('./window.cjs')
const {apply}=require('../dist')
const {observedPlan}=require('../dist/observed')
const {runFlow}=require('../dist/flow')
const {windowsFlow}=require('../dist/windows-flow')

async function* reply(item, whileOpen=()=>{}) {
  const text=JSON.stringify(item)+'\n'
  yield {type:'text-delta',index:0,text:text.slice(0,3)}
  yield {type:'text-delta',index:0,text:text.slice(3)}
  await whileOpen()
  yield {type:'block-end',index:0,block:{type:'text',text}}
  yield {type:'usage',usage:{inputTokens:21,outputTokens:4,other:'private'}}
  yield {type:'finish',reason:{kind:'stop'}}
}
const done=['done'], set=['set','topic','A42'], click=['click','save']
const signal=()=>AbortSignal.timeout(20000)
const scope={kind:'windows',pid:1234,title:'Private title',nativeTitle:true,read:['state','separate'],set:['topic'],
  click:[{key:'save',check:'state',equals:'saved A42'}]}
function register(flow,stream,options={windowsGoal:{observe:['state']}}){
  let tool
  const ctx={on(){},get:k=>k==='llm'?{stream}:{current:()=> 'workspace-write'},
    tools:{register(t){if(t.name==='skydive_flow') tool=t}}}
  apply(ctx,{flow,...options,reuse:false})
  return tool
}

test('Windows goal requires explicit readable observations and cannot be combined with Edge streaming',()=>{
  for(const observe of [[],['state','state'],['absent'],['separate'],['state','separate','third','fourth'],[null]])
    assert.throws(()=>register(scope,null,{windowsGoal:{observe}}))
  for(const windowsGoal of [{observe:['state'],extra:1},false,null,{},true])
    assert.throws(()=>register(scope,null,{windowsGoal}))
  assert.throws(()=>register(scope,null,{windowsGoal:{observe:['state']},streamPlan:true}))
  assert.throws(()=>register('demo',null))
  assert.throws(()=>register('demo',null,{windowsGoal:true}))
  assert.deepEqual(register(scope,null,{}).parameters.required,['plan'])
})

test('one task streams an action before finish and observes the application between requests',async t=>{
  const app=spawnWindow()
  t.after(()=>app.kill())
  assert.equal((await once(app.stdout,'data',{signal:signal()}))[0].toString().trim(),'ready')
  const flow={...scope,pid:app.pid,title:'Skydive test '+app.pid}
  const independent=async()=>{
    const results=await windowsFlow({...flow,read:['topic','state']},['["read","topic"]\n["read","state"]\n'],signal())
    return results.map(s=>s.value)
  }
  const requests=[]
  const tool=register(flow,req=>{
    const body=JSON.parse(req.messages[0].content[0].text)
    requests.push(body)
    assert.equal(req.provider,'offline')
    assert.doesNotMatch(req.system,/separate|saved A42|Skydive test/)
    assert.deepEqual(Object.keys(body.observations),['state'])
    const item=[set,click,done][requests.length-1]
    return reply(item,async()=>{
      if (item===set) assert.deepEqual(await independent(),['A42','pending'])
    })
  })
  const agent={session:{id:'one'},model:{current:()=>({provider:'offline',model:'test'})}}
  const result=JSON.parse(await tool.execute({goal:'Save A42'},{agent,signal:signal()}))
  assert.deepEqual(requests.map(r=>r.observations.state),['pending','pending','saved A42'])
  assert.deepEqual(requests[2].completed,[['set','topic'],['click','save']])
  assert.deepEqual(await independent(),['A42','saved A42'])
  assert.equal(result.planner.rounds.length,3)
  assert.equal(result.planner.goalVerified,false)
  for(const round of result.planner.rounds){
    assert.ok(round.elapsedMs>=round.firstTextMs)
    assert.deepEqual(round.usage,{inputTokens:21,outputTokens:4})
  }
})

test('selection changes before a command, at commit or during finish revoke the plan',async t=>{
  const app=spawnWindow()
  t.after(()=>app.kill())
  assert.equal((await once(app.stdout,'data',{signal:signal()}))[0].toString().trim(),'ready')
  const flow={...scope,pid:app.pid,title:'Skydive test '+app.pid}
  for (const when of ['restore','mid-session','dispose','model','session','commit','finish']) {
    const events={}
    const selection={provider:'offline',model:'initial'}
    const agent={session:{id:'one'},model:{current:()=>selection}}
    let calls=0, checks=0, tool
    const stream=async function*(){
      calls++
      if (when==='model') selection.model='changed'
      if (when==='session') agent.session.id='two'
      if (when==='restore') {
        selection.model='other'
        events['session/event']?.(agent.session,{type:'model/selection'})
        selection.model='initial'
      }
      if (when==='dispose') events['session/disposed']?.(agent.session)
      if (when==='mid-session') {
        agent.session.id='two'
        yield {type:'text-delta',index:0,text:''}
        agent.session.id='one'
      }
      yield* reply(when==='finish'||calls>1?done:set,()=>{
        if (when==='finish') selection.provider='changed'
      })
    }
    apply({on(name,fn){events[name]=fn},get:key=>key==='llm'?{stream}:{current(){
      if (++checks===2 && when==='commit') selection.reasoningEffort='high'
      return 'workspace-write'
    }},tools:{register(t){if(t.name==='skydive_flow') tool=t}}},
    {flow,windowsGoal:{observe:['state']},reuse:false})
    const result=await tool.execute({goal:'Save'},{agent,signal:signal()}).catch(e=>e)
    const [field]=await windowsFlow({...flow,read:['topic']},['["read","topic"]\n'],signal())
    assert.equal(field.value,'',when)
    assert.match(result.message,/do not retry/)
    assert.equal(calls,1)
  }
})

test('drift switches to read-only replanning, never adopts a replacement field',async()=>{
  for (const second of [done,click]) {
    const calls=[], dispatched=[]
    const active=signal()
    const plan=observedPlan('Save',['state'],msg=>{
      calls.push(JSON.parse(msg))
      return reply(calls.length===1?set:second)
    },active)
    const run=runFlow(plan,async cmd=>{
      dispatched.push(cmd)
      return dispatched.length===1?'pending':'changed'
    },active)
    if (second===done) {
      await run
      assert.equal(plan.report().status,'observation_changed')
    } else await assert.rejects(run,/3 verified, no_pending_write/)
    assert.equal(calls[1].readOnly,true)
    assert.deepEqual(dispatched.map(c=>c[0]),['read','read','read'])
  }
})

test('limited rounds, replay, non-observed reads and late malformed streams stop safely',async()=>{
  for (const [items,writes] of [[[['read','state']],0],[[set,set],1],[[['read','private']],0],
    [[['wait','private','x']],0],[[null],1],[[false],0]]) {
    const active=signal()
    let calls=0,count=0
    const plan=observedPlan('Save',['state'],()=>{
      const item=items[calls++]??items.at(-1)
      if (items[0]===null || item===false) return (async function*(){
        yield {type:'text-delta',index:0,text:JSON.stringify(set)+(item===false?'':'\n')}
      })()
      return reply(item)
    },active)
    await assert.rejects(runFlow(plan,async ([op])=>{if(op==='set') count++;return 'ok'},active),/do not retry/)
    assert.equal(count,writes)
    assert.ok(calls<=4)
    if(items[0]?.[1]==='state')assert.equal(calls,4)
  }
})

test('cancellation interrupts a stalled planner and drops the delayed complete command',async()=>{
  const stop=new AbortController()
  const delayed=Promise.withResolvers()
  const calls=[]
  async function* source(){
    queueMicrotask(()=>stop.abort())
    await delayed.promise
    yield* reply(set)
  }
  const input=observedPlan('Save',['state'],source,stop.signal)
  const run=runFlow(input,async ([op])=>{calls.push(op);return 'value'},stop.signal)
  await assert.rejects(run,/cancelled: 1 verified, no_pending_write/)
  delayed.resolve()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls,['read'])
})

test('rejected write aborts a provider even if its cleanup needs the abort signal', {timeout:5000}, async()=>{
  let active, closed=false
  async function* waitForAbort(_,signal){
    active=signal
    try { yield {type:'text-delta',index:0,text:JSON.stringify(set)+'\n'} }
    finally {
      if (!signal.aborted) await once(signal,'abort')
      closed=true
    }
  }
  const s=signal()
  const plan=observedPlan('save',['state'],waitForAbort,s)
  await assert.rejects(runFlow(plan,async ([op])=>{
    if(op==='set')throw Error('unknown')
    return 'old'
  },s),/write_unknown/)
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(active.aborted && closed)
})

test('observe during a stalled partial line, retire it and replan read-only even after a transient change',async()=>{
  const late=Promise.withResolvers(), closed=Promise.withResolvers()
  const calls=[], dispatched=[]
  const active=AbortSignal.timeout(4000)
  async function* model(msg,signal){
    calls.push({body:JSON.parse(msg),signal})
    if(calls.length>1) return yield* reply(done)
    try {
      yield {type:'text-delta',index:0,text:'["set",'}
      await late.promise
      yield {type:'text-delta',index:0,text:'"topic","A42"]\n'}
    } finally { closed.resolve() }
  }
  const plan=observedPlan('Save',['state'],model,active)
  try {
    await runFlow(plan,async command=>{
      dispatched.push(command)
      return dispatched.length===2?'transient':'old'
    },active)
    assert.equal(calls[0].signal.aborted,true)
    assert.equal(calls[1].body.readOnly,true)
    assert.deepEqual(calls[1].body.observations,{state:'old'})
    assert.equal(plan.report().status,'observation_changed')
    assert.ok(plan.report().rounds[0].elapsedMs>0)
  } finally {
    late.resolve()
    await closed.promise
  }
  assert.deepEqual(dispatched,Array(3).fill(['read','state']))
})

test('probe budget preserves three full write checks and a final snapshot within 32 steps',async t=>{
  // Trigger each tick without sleeping. Hold the provider until the last
  // expected probe in each round, then release a distinct write.
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{})
  for (const [size,quota] of [[1,[8,7,7]],[2,[5,5,5]],[3,[3,3,2]]]) {
    const keys=['a','b','c'].slice(0,size)
    const active=AbortSignal.timeout(5000)
    const commands=[]
    let round=0, probe
    const plan=observedPlan('Save',keys,async function*(){
      if (round===3) return yield* reply(done)
      const ready=Promise.withResolvers()
      let count=0
      probe=command=>{
        assert.deepEqual(command,['read',keys[count%keys.length]])
        if (++count===quota[round]) {
          probe=undefined
          ready.resolve()
        }
      }
      await ready.promise
      yield* reply(['set','field'+round++,'ok'])
    },active)
    await runFlow(plan,async command=>{
      probe?.(command)
      commands.push(command)
      return 'ok'
    },active)
    assert.equal(plan.report().status,'planner_stopped')
    const snapshot=keys.map(key=>['read',key])
    assert.deepEqual(commands,[
      ...quota.flatMap((count,i)=>[
        ...snapshot,...Array.from({length:count},(_,j)=>snapshot[j%keys.length]),
        ...snapshot,['set','field'+i,'ok'],
      ]),...snapshot,
    ])
    assert.equal(commands.length,32)
  }
})

test('a complete command arriving during a probe cannot race cancellation, failure or revocation',async t=>{
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{})
  for (const reason of ['cancelled','failure','revoked','changed']) {
    const stop=new AbortController(), ready=Promise.withResolvers()
    const commands=[]
    let revoked=false, first
    const plan=observedPlan('Save',['state'],async function*(msg,signal){
      if (JSON.parse(msg).readOnly) return yield* reply(done)
      first=signal
      await ready.promise
      yield* reply(set)
    },stop.signal,()=>{ if (revoked) throw Error('model_changed') })
    const run=runFlow(plan,async command=>{
      commands.push(command)
      if (commands.length===2) {
        ready.resolve()
        await new Promise(resolve=>setImmediate(resolve))
        if (reason==='cancelled') stop.abort()
        if (reason==='failure') throw Error('read_failed')
        if (reason==='revoked') revoked=true
        if (reason==='changed') return 'new'
      }
      return 'old'
    },stop.signal)
    if (reason==='changed') {
      await run
      assert.equal(plan.report().status,'observation_changed')
    } else {
      await assert.rejects(run,reason==='cancelled' ? /flow_cancelled/ : /flow_rejected/)
    }
    assert.equal(first.aborted,true)
    assert.deepEqual(commands,Array(reason==='changed'?3:2).fill(['read','state']))
  }
})

for (const failure of ['session','provider','malformed']) for (const immediate of [true,false]) {
  test('probe drift preserves '+failure+' failure, immediate readback: '+immediate,async t=>{
    t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{})
    const ready=Promise.withResolvers(), active=signal()
    const session={id:'one'}, trace=[]
    let first
    const plan=observedPlan('Save',['state'],async function*(msg,signal){
      trace.push('request')
      if (JSON.parse(msg).readOnly) return yield* reply(done)
      first=signal
      await ready.promise
      try {
        if (failure==='provider') throw Error('unavailable')
        if (failure==='session') session.id='two'
        yield {type:'text-delta',index:0,text:failure==='malformed'?'!\n':'['}
      } finally { session.id='one' }
    },active,()=>{
      if (session.id!=='one') {
        trace.push('revoked')
        throw Error('model_changed')
      }
    })
    const run=runFlow(plan,async ([op])=>{
      trace.push(op)
      if (trace.length===1) return 'old'
      ready.resolve()
      if (!immediate) await new Promise(resolve=>setImmediate(resolve))
      return 'changed'
    },active)
    await assert.rejects(run,/flow_rejected: 2 verified, no_pending_write: do not retry \[input\]/)
    assert.equal(first.aborted,true)
    assert.equal(session.id,'one')
    assert.deepEqual(trace,['read','request','read',...(failure==='session'?['revoked']:[])])
  })
}

test('revocation during Rust probe authorization prevents the pending platform read',async t=>{
  const pending=Promise.withResolvers(), session={id:'one'}, trace=[]
  const cp=require('node:child_process'), spawn=cp.spawn
  t.mock.method(cp,'spawn',(file,...args)=>{
    const child=spawn(file,...args)
    if (!file.endsWith('skydive-exec.exe')) return child
    const write=child.stdin.write.bind(child.stdin)
    child.stdin.write=(frame,...rest)=>{
      const sent=write(frame,...rest)
      if (JSON.parse(frame).step===1) pending.resolve()
      return sent
    }
    return child
  })
  t.mock.method(require('../dist/windows-flow'),'windowsFlow',(_,chunks,signal)=>
    runFlow(chunks,async ([op])=>{ trace.push(op);return 'old' },signal))
  const tool=register(scope,async function*(){
    trace.push('request')
    await pending.promise
    try {
      session.id='two'
      yield {type:'text-delta',index:0,text:'['}
    } finally {session.id='one'}
  })
  const agent={session,model:{current:()=>({provider:'offline',model:'test'})}}
  const error=await tool.execute({goal:'Save'},{agent,signal:signal()}).catch(e=>e)
  assert.deepEqual(trace,['read','request'])
  assert.match(error.message,/flow_cancelled: 1 verified, no_pending_write: do not retry \[validation\]/)
})
