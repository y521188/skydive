const test=require('node:test')
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {choices}=require('../dist/selection')
const {apply}=require('../dist')
const {localPlan}=require('../dist/direct')

const region={language:'en-US',clientWidth:420,clientHeight:200,x:80,y:80,width:300,height:100}
function register(flow,options={}) {
  let tool
  apply({tools:{register(t){if(t.name==='skydive_flow') tool=t}}},{flow,reuse:false,...options})
  return tool
}

test('region grants only fixed local OCR on the selected synthetic client',async t=>{
  const app=spawn(join(__dirname,'../build/printed.exe'),[],{windowsHide:true})
  t.after(()=>app.kill())
  const signal=AbortSignal.timeout(25000)
  assert.equal((await once(app.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const [{title,...identity}]=choices(app.pid)
  const selection={...identity,controls:[]}
  const flow={kind:'windows',nativeTitle:true,title,selection,region,read:[],set:[],click:[]}
  const answers=['1','OK','420 200 80 80 300 100 en-US','SAVE']
  const patch=await require('../dist/choose').configure(choices(app.pid),async()=>answers.shift(),()=>{},
    undefined,signal,['--local','--ocr'])
  const entry=JSON.parse(patch).at(-1).insert[0]
  assert.equal(entry.id,'skydive-windows-local')
  assert.deepEqual(entry.config.flow.region,region)
  assert.deepEqual(entry.config.flow.set,[])
  for(const changes of [{width:0},{height:513},{x:-1},{y:101},{clientWidth:379},{x:1.5},{language:''},{extra:true}])
    assert.throws(()=>register({...flow,region:{...region,...changes}}),/invalid_region/)
  for (const change of [{selection:undefined,pid:app.pid},{set:['topic']},{read:['state']},{actions:[['select','E1']]}])
    assert.throws(()=>register({...flow,...change}),/invalid_region/)
  assert.throws(()=>register(flow,{windowsGoal:{observe:['state']}}))
  assert.throws(()=>register({kind:'group',windows:{a:flow,b:flow},transfers:[]}),/invalid_window/)
  assert.equal(localPlan('识别区域',flow),'OCR')
  assert.throws(()=>localPlan('识别区域，点击 E1',flow))
  const tool=register(flow)
  assert.doesNotMatch(tool.description,/Print test|HELLO|OUTSIDE/)
  for (const plan of ['DISCOVER','OCR\n["click","E1"]','OCR 0 0 420 200'])
    await assert.rejects(tool.execute({plan},{signal}),/invalid_region/)
  const read=(tool,signal)=>tool.execute({plan:'OCR'},{signal})
  await assert.rejects(read(tool,AbortSignal.abort()))
  await assert.rejects(read(register({...flow,selection:{...selection,started:'1'}}),signal),/flow_failed/)
  await assert.rejects(read(register({...flow,region:{...region,clientWidth:421}}),signal),/flow_failed/)
  assert.deepEqual(JSON.parse(await read(tool,signal)),{untrustedText:'HELLO 425'})
  assert.deepEqual(JSON.parse(await read(register({...flow,region:{...region,x:0,y:0}}),signal)),{untrustedText:'OUTSIDE'})
  const cancel=new AbortController()
  const release=t.mock.fn(async()=>{await Promise.resolve(); cancel.abort()})
  t.mock.method(require('../dist/stop-key'),'acquireStopKey',async()=>release)
  await assert.rejects(read(register(flow,{stopKey:true}),cancel.signal),/flow_aborted/)
  assert.equal(release.mock.callCount(),1)
})
