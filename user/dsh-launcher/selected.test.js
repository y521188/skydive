import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {access,mkdtemp,writeFile} from 'node:fs/promises'
import {pick} from './dist/picker.js'
import {selectedHost} from './dist/selected.js'
import {bind} from './dist/session.js'
import {apply} from './dist/index.js'
import cp from 'node:child_process'
import {EventEmitter} from 'node:events'
import {syncBuiltinESMExports} from 'node:module'

const flow={kind:'windows',selection:{},set:[],click:[]}
const config={flow,windowsGoal:{observe:['E1']}}
test('show after a lost detach or lost first reply cannot obtain the old lease', {skip:process.platform!=='win32'},async t=>{
  const mock=t.mock.method(cp,'spawn',()=>{
    const child=Object.assign(new EventEmitter(),{unref(){}})
    queueMicrotask(()=>child.emit('spawn'))
    return child
  })
  syncBuiltinESMExports()
  t.after(()=>{mock.mock.restore();syncBuiltinESMExports()})
  let rpc
  const agent={session:{id:'s'},status:'idle'}
  apply({agents:{get:()=>agent},tools:{get:()=>undefined},connection:{rpc:{handle:(_,fn)=>{rpc=fn}}}})
  const call=(method,id)=>rpc(method,id,new AbortController().signal,{principal:{kind:'owner'}})
  const {value:key}=await call('show','s')
  assert.equal(typeof key,'string')
  assert.equal((await call('restore','stale')).ok,false)
  assert.equal((await call('restore',key)).value,key)
  assert.equal((await call('show','s')).ok,false)
  assert.equal((await call('renew',key)).ok,false)
  assert.equal((await call('restore',key)).ok,false)
})
test('cancelling the active wizard interrupts its wait and discards a racing SAVE',async()=>{
  const controller=new AbortController()
  let dir
  const pending=pick(controller.signal,async(root,signal)=>{
    dir=root
    const stopped=new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
    controller.abort()
    await stopped
    const folder=await mkdtemp(join(root,'skydive-choice-'))
    const patch=JSON.stringify([{insert:[{id:'skydive-search',config}]}])
    await writeFile(join(folder,'window.yml'),patch)
  })
  await assert.rejects(pending,{name:'AbortError'})
  await assert.rejects(access(dir),{code:'ENOENT'})
})
test('consume one local wizard patch as data and delete it on success, failure or cancellation',async()=>{
  for(const mode of ['ok','invalid','abort','cancel']){
    let dir
    const controller=new AbortController()
    const result=pick(controller.signal,async root=>{
      dir=root
      if(mode==='cancel') return
      const folder=await mkdtemp(join(root,'skydive-choice-'))
      const entry={name:'never-import.cjs',id:'skydive-search',config}
      const json=JSON.stringify([{insert:[entry]}])
      await writeFile(join(folder,'window.yml'),mode==='invalid'?'[':json)
      if(mode==='abort') controller.abort()
    })
    if(mode==='ok') assert.deepEqual(await result,config)
    else if(mode==='cancel') assert.equal(await result,undefined)
    else await assert.rejects(result,mode==='invalid'?SyntaxError:{name:'AbortError'})
    await assert.rejects(access(dir),{code:'ENOENT'})
  }
})

test('no wizard on missing, busy, unowned or already configured sessions',async()=>{
  let rpc
  const agent={status:'running'}
  const call=(id,kind='owner')=>rpc('choose',id,new AbortController().signal,{principal:{kind}})
  apply({agents:{get:id=>id==='s'?agent:undefined},tools:{get:()=>({})},
    connection:{rpc:{handle:(_,fn)=>{rpc=fn}}}})
  for (const id of [true,'s','missing',{session:'s'}]) assert.equal((await call(id)).ok,false)
  agent.status='idle'
  assert.equal((await call('s','guest')).ok,false)
  assert.equal((await call('s')).ok,false)
})

function fixture(){
  const agent={status:'idle',session:{id:'s'},model:{current:()=>({provider:'stub',model:'stub'})}}
  let registered, listeners=0, executed=0
  const events=[]
  const ctx={agents:{get:()=>agent},on(){listeners++;return ()=>listeners--},
    tools:{get:()=>registered,register(t){registered=t;return ()=>{registered=undefined}}}}
  const install=({tools,on})=>{
    on('session/event',()=>{})
    tools.register({name:'skydive_flow',description:'private scope',parameters:{required:['goal']},
      async execute(){executed++;return '{"steps":[]}'}})
  }
  const host=selectedHost(ctx,'s',config,install)
  const panel=bind(host,'s',event=>events.push(event.state))
  return {ctx,host,agent,panel,events,stats:()=>[registered,listeners,executed],
    submit:()=>panel.receive({v:1,op:'run',id:1,text:'go'})}
}
test('reject unbound targets and grants outside read-only mode',()=>{
  const {ctx}=fixture()
  for(const change of [{kind:'edge'},{selection:null},{set:['E1']},{click:[{}]},{actions:[[]]}])
    assert.throws(()=>selectedHost(ctx,'s',{flow:{...flow,...change}}),/invalid_setup/)
})
test('only the exact panel call can consume the grant once, then remove it',async()=>{
  const {ctx,agent,host,submit,events,stats}=fixture()
  assert.equal(host.tools.get('skydive_flow',{}),undefined)
  assert.deepEqual(stats(),[undefined,0,0])
  ctx.tools.execute=async({calls:[req],signal})=>{
    const tool=ctx.tools.get()
    assert.doesNotMatch(tool.description,/private scope/)
    const call={agent,signal,callId:req.id},args={goal:'go'}
    await assert.rejects(tool.execute(args,{...call,agent:{}}),/denied/)
    await assert.rejects(tool.execute(args,{...call,callId:'other'}),/denied/)
    await assert.rejects(tool.execute({goal:'other'},call),/denied/)
    const value=await tool.execute(args,call)
    await assert.rejects(tool.execute(args,call),/denied/)
    return {results:[{callId:req.id,result:{isError:false,value}}]}
  }
  await submit()
  assert.deepEqual(events,['running','unverified'])
  assert.deepEqual(stats(),[undefined,0,1])
})
test('middleware mutation, cancellation and fabricated receipts cannot authorize execution',async()=>{
  for(const mode of ['mutate','close','spoof','restrict']){
    const {ctx,panel,submit,stats,events}=fixture()
    if(mode==='restrict') ctx.tools.get=()=>undefined
    ctx.tools.execute=async({agent,calls:[req],signal})=>{
      assert.notEqual(mode,'restrict')
      if(mode==='close') panel.close()
      if(mode==='mutate') req.arguments='{"goal":"different"}'
      if(mode!=='spoof') await ctx.tools.get().execute(JSON.parse(req.arguments),{agent,signal,callId:req.id})
      return {results:[{callId:req.id,result:{isError:false,value:'{"steps":[]}'}}]}
    }
    await submit()
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(events.at(-1),mode==='close'?'running':'unknown')
    assert.deepEqual(stats(),[undefined,0,0])
  }
})
