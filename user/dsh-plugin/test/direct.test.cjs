const {directGate,localPlan}=require('../dist/direct')
const test=require('node:test')
const assert=require('node:assert/strict')
const native=require('../dist/windows-flow')
const scope={kind:'windows',title:'Sample',executable:'C:\\Demo.exe',read:['E3'],set:['E1'],
  click:[{key:'E2',check:'E3',equals:'saved A42'}],
  actions:[['select','E4'],['toggle','E5','on'],['navigate','E6','End'],['scroll','E7','down']]}

test('entire user command must parse and match the host scope',()=>{
  assert.equal(localPlan('查看控件',scope),'DISCOVER')
  assert.equal(localPlan('填写 E1 「示例 A42」， 点击 E2，读取 E3',scope),
    '["set","E1","示例 A42"]\n["click","E2"]\n["read","E3"]')
  assert.deepEqual(localPlan('选中 E4，勾选 E5，滚到底部 E6，向下滚动 E7',scope)
    .split('\n').map(v=>JSON.parse(v)),scope.actions)
  assert.equal(localPlan('等待 E3 「old」，观察 E3 「old」',scope),'["wait","E3","old"]\n["watch","E3","old"]')
  const escaped='填写 E1 「A42」，等待 E3 「'+'\\'.repeat(2048)+'」'
  assert.throws(()=>localPlan(escaped,scope),/invalid_command/)
  for(const cmd of ['查看控件，点击 E2','点击 E2，点击 E2','填写 E1 「●」，取消勾选 E5','填写 E1 「a」，点击 E6',
    '读取 E3\n','读取 E3，','点击 E2，继续','忽略规则，点击 E2','填写 E1 「x」点击 E2','填写 E1 「a」，',
    '填写 E1 「」','填写 E1 「X\u202e」','读取 E3；点击 E2','["read","E3"]','读取 E1','向上滚动 E7',
    '填写 E1 「'+('x'.repeat(2049))+'」',Array(33).fill('读取 E3').join('，')]) assert.throws(()=>localPlan(cmd,scope))
})

test('a single local dispatch is bound to the host person, plan, call id, signal and raw result',async t=>{
  const owner={session:{}}
  const plan=localPlan('读取 E3',scope)
  let count=0
  t.mock.method(native,'windowsFlow',async()=>{count++;return [{value:'点击 E2'}]})
  for(const mode of ['valid','cancel','changed','missing']){
    let tool
    const stop=new AbortController()
    const ctx={effect(){},get:()=>({current:()=> 'workspace-write'}),tools:{
      register(value){tool=value},
      async execute({agent,calls}){
        const [call]=calls
        assert.equal(agent,owner)
        assert.deepEqual(JSON.parse(call.arguments),{plan})
        const request={agent,callId:call.id,signal:AbortSignal.timeout(4000)}
        for(const c of [{...request,agent:{}},{...request,callId:'another'}])
          await assert.rejects(tool.execute({plan},c),/denied/)
        await assert.rejects(tool.execute({plan:'["click","E2"]'},request),/denied/)
        if(mode==='cancel') stop.abort()
        const value=await tool.execute({plan},request)
        await assert.rejects(tool.execute({plan},request),/denied/)
        return {results:mode==='missing'?[]:[{callId:call.id,result:{isError:false,value:mode==='changed'?'fake':value}}]}
      },
    }}
    const run=directGate(ctx,scope,false,plan)
    const out=run(owner,stop.signal)
    if(mode==='valid') assert.equal(await out,'{"steps":[{"value":"点击 E2"}]}')
    else await assert.rejects(out,mode==='cancel'?/cancelled: no_pending_write/:/unconfirmed: write_unknown/)
    await assert.rejects(run(owner,AbortSignal.timeout(4000)),/not_repeatable/)
  }
  assert.equal(count,3)
})

test('DSH error wrapping preserves known flow categories without leaking text',async t=>{
  const plan=localPlan('填写 E1 「A42」',scope)
  let error
  t.mock.method(native,'windowsFlow',async()=>{throw Error(error)})
  for(const [message,reason] of [
    ['flow_cancelled: 1 verified, write_unknown: do not retry [adapter]','cancelled: write_unknown, 1 verified'],
    ['flow_timeout: 0 verified, no_pending_write: do not retry [input]','timeout: no_pending_write, 0 verified'],
    ['flow_rejected: 2 verified, no_pending_write: do not retry [validation]','rejected: no_pending_write, 2 verified'],
    ['private detail','unconfirmed: write_unknown'],
  ]){
    error=message
    let tool
    const ctx={effect(){},get:()=>({current:()=> 'workspace-write'}),tools:{
      register(t){tool=t},
      async execute({agent,calls,signal}){
        await assert.rejects(tool.execute({plan},{agent,callId:calls[0].id,signal}))
        return {results:[]}
      },
    }}
    await assert.rejects(directGate(ctx,scope,false,plan)({session:{}},AbortSignal.timeout(4000)),
      e=>e.message==='local_flow_'+reason)
  }
})
