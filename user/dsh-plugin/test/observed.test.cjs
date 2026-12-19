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
