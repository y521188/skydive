const test=require('node:test')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const {apply}=require('../dist')
const {spawnWindow,executable}=require('./window.cjs')
const {openWindow}=require('../dist/windows-flow')
const actions=[['select','orange'],['toggle','flag','on'],['scroll','area','down'],['navigate','page','End']]
const base={kind:'windows',title:'Example',executable,read:[],set:[],click:[],actions,nativeTitle:true}

function load(flow,current=()=> 'workspace-write'){
  let tool
  apply({get:()=>({current}),tools:{register(t){if(t.name==='skydive_flow')tool=t}}},{flow,reuse:false})
  return tool
}

test('only exact single-window actions can be configured',()=>{
  for(const cmd of [['toggle','a'],['set','a','bad'],['navigate','a','Tab'],['navigate','a','Ctrl+W'],
    ['select','a',''],['toggle','a','yes'],['scroll','a','end'],null,['read','a'],['scroll',1,'up']])
    assert.throws(()=>load({...base,actions:[cmd]}),/invalid_action/)
  assert.throws(()=>load({...base,kind:'edge',url:'file:///C:/example.html'}))
  assert.throws(()=>load({kind:'group',windows:{a:base,b:{...base,title:'B'}},transfers:[]}))
  assert.ok(load(base).description.includes(JSON.stringify(actions)))
})

async function fixture(t,...args){
  const title='Actions '+process.pid
  const child=spawnWindow(title,'-Actions',...args)
  const lines=createInterface({input:child.stdout})
  t.after(()=>{lines.close();child.kill()})
  const signal=AbortSignal.timeout(20000)
  const events=[]
  lines.on('line',line=>events.push(line))
  assert.equal((await once(lines,'line',{signal}))[0],'ready')
  const scope={...base,title}
  const exec=(tool,commands)=>tool.execute({plan:commands.map(c=>JSON.stringify(c)).join('\n')},
    {signal,agent:{session:{}}})
  return {scope,exec,events,signal}
}

test('UIA selects, checks, scrolls and navigates with independent WPF confirmation',async t=>{
  const {scope,exec,events}=await fixture(t)
  const result=await exec(load(scope),actions)
  assert.deepEqual(JSON.parse(result).steps.map(s=>s.value),['selected','on','down','End'])
  assert.deepEqual(events,['ready','selected','on','area-moved','page-end'])
  const more=[['toggle','flag','off'],['scroll','area','right'],['navigate','page','PageUp']]
  const again=await exec(load({...scope,actions:more}),more)
  assert.deepEqual(JSON.parse(again).steps.map(s=>s.value),['off','right','PageUp'])
  assert.deepEqual(events.slice(-4),['off','area-moved','area-right','page-moved'])
})

test('scope, revoked permission, cancellation and replay block further changes',async t=>{
  const {scope,exec,events}=await fixture(t)
  const control=actions[1]
  let checks=0
  await assert.rejects(exec(load(scope,()=> 'read-only'),[control]),/denied/)
  await assert.rejects(exec(load(scope,()=>++checks===1?'workspace-write':'read-only'),[control]),/write_unknown/)
  assert.equal(checks,2)
  const normal=load(scope)
  await assert.rejects(exec(normal,[['toggle','flag','off']]),/0 verified/)
  await assert.rejects(exec(load({...scope,actions:undefined,read:['flag']}),[control]),/0 verified/)
  await assert.rejects(exec(normal,[['navigate','page','Ctrl+W']]),/validation/)
  const stop=new AbortController()
  const session=openWindow(scope,stop.signal)
  try { await assert.rejects(session.send(control,async()=>stop.abort()),/abort/i) }
  finally { session.close() }
  assert.deepEqual(events,['ready'])
  await assert.rejects(exec(normal,[control,control,actions[0]]),/1 verified, no_pending_write.*validation/)
  assert.deepEqual(events,['ready','on'])
})

test('unavailable, wrong type, wrong direction and unconfirmed actions never advance',async t=>{
  const {scope,exec,events}=await fixture(t,'-RejectChange')
  await assert.rejects(exec(load(scope),[['scroll','area','right'],actions[0]]),/0 verified/)
  for(const key of ['absent','topic']){
    const cmd=['toggle',key,'on']
    await assert.rejects(exec(load({...scope,actions:[cmd,...actions]}),[cmd,actions[0]]),/0 verified/)
  }
  assert.deepEqual(events,['ready'])
  // A real application change happened, then the app undid it before UIA readback.
  await assert.rejects(exec(load(scope),[actions[1],actions[0]]),/0 verified, write_unknown.*adapter/)
  assert.deepEqual(events,['ready','on','off'])
})
