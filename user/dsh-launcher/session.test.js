import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bind} from './dist/session.js'

function setup(mode='plan',selection={provider:'offline',model:'offline'}) {
  const agent={status:'idle',session:{id:'s'},model:{current:()=>selection}}
  const tool={parameters:{required:[mode]}}
  const events=[],requests=[]
  const bridge=bind({agents:{get:()=>agent},tools:{get:()=>tool,execute(batch){
    return new Promise(resolve=>requests.push({batch,finish(data,id=batch.calls[0].id){
      resolve({results:[{callId:id,result:{isError:false,value:JSON.stringify(data)}}]})
    }}))
  }}},'s',e=>events.push(e))
  const run=(text,id=1)=>bridge.receive({v:1,op:'run',text,id})
  return {agent,events,requests,run,bridge}
}
const read={steps:[{op:'read',key:'state',value:'saved'}]}
test('one scoped call, no duplicate on replay, confirmed read',async()=>{
  const {events,requests,run}=setup()
  const task=run('读取 state')
  await run('读取 state')
  assert.equal(requests.length,1)
  assert.equal(requests[0].batch.calls[0].name,'skydive_flow')
  assert.deepEqual(JSON.parse(requests[0].batch.calls[0].arguments),{plan:'["read","state"]'})
  requests[0].finish(read)
  await task
  await run('读取 state')
  assert.deepEqual(events.map(e=>e.state),['running','verified'])
})
test('malformed suffix and busy session never dispatch',async()=>{
  const {agent,requests,run}=setup()
  await run('读取 state，点击 ok')
  agent.status='running'
  await run('读取 state',2)
  assert.equal(requests.length,0)
})
test('cancel before late success and ignore unrelated stop',async()=>{
  const {events,requests,run,bridge}=setup()
  const task=run('读取 state')
  await bridge.receive({v:1,op:'stop',id:2})
  assert.equal(requests[0].batch.signal.aborted,false)
  await bridge.receive({v:1,op:'stop',id:1})
  assert.equal(requests[0].batch.signal.aborted,true)
  requests[0].finish(read)
  await task
  assert.deepEqual(events.map(e=>e.state),['running','stopping','unknown'])
})
test('disposal aborts and suppresses late reply',async()=>{
  const {events,requests,run,bridge}=setup()
  const task=run('读取 state')
  bridge.close()
  assert.ok(requests[0].batch.signal.aborted)
  requests[0].finish(read)
  await task
  assert.equal(events.length,1)
})
test('wrong call id, failed wait and stopped planner cannot prove success',async()=>{
  for(const [mode,text,id,state] of [['plan','读取 state','bad','unknown'],['plan','等待 state 「sent」',undefined,'unknown'],['goal','处理测试',undefined,'unverified']]){
    const {events,requests,run}=setup(mode)
    const task=run(text)
    requests[0].finish(read,id)
    await task
    assert.equal(events.at(-1).state,state)
  }
})
test('unresponsive host is quarantined without blocking the cancellation receipt',async()=>{
  const {events,requests,run,bridge}=setup()
  const task=run('读取 state')
  await bridge.receive({v:1,op:'stop',id:1})
  await task
  assert.equal(events.at(-1).state,'unknown')
  await run('读取 state',2)
  assert.equal(events.at(-1).state,'denied')
  assert.equal(requests.length,1)
  requests[0].finish(read)
  await Promise.resolve()
  assert.ok(!events.some(e=>e.state==='verified'))
})
test('busy rejection consumes the id but does not steal stop from the active task',async()=>{
  const {requests,run,bridge}=setup()
  const first=run('读取 state')
  await run('读取 state',2)
  await bridge.receive({v:1,op:'stop',id:1})
  assert.equal(requests[0].batch.signal.aborted,true)
  requests[0].finish(read)
  await first
  await run('读取 state',2)
  assert.equal(requests.length,1)
})
test('no selected model never dispatches a goal',async()=>{
  const {run,bridge,requests}=setup('goal',{})
  assert.equal(bridge.mode,'needsModel')
  await run('测试')
  assert.equal(requests.length,0)
})
test('planner deduplicates identical reads without hiding subsequent changes',async()=>{
  const {run,requests,events}=setup('goal')
  const task=run('保存')
  const step=value=>({op:'read',key:'state',value})
  requests[0].finish({steps:[step('pending'),step('pending'),{op:'click',key:'save',value:'saved'},step('saved'),step('pending')]})
  await task
  assert.equal(events.at(-1).state,'unverified')
  assert.equal(events.at(-1).detail,'state · pending\nsave · saved\nstate · saved\nstate · pending')
})
test('bad OCR and discovery responses are not accepted as observations',async()=>{
  for(const cmd of ['识别区域','查看控件']){
    const {run,requests,events}=setup()
    const task=run(cmd)
    requests[0].finish({})
    await task
    assert.equal(events.at(-1).state,'unknown')
  }
})
