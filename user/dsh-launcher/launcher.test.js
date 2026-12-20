import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from './dist/index.js'

test('rejects non-owner, wrong method, arbitrary payload and abort', async () => {
  let call
  apply({connection:{rpc:{handle(path,fn){assert.equal(path,'/skydive-panel'); call=fn}}}})
  for (const [method,data,aborted,kind] of [
    ['show',true,false,'guest'],['run',true,false,'owner'],
    ['show','cmd /c',false,'owner'],['show',true,true,'owner']
  ]) {
    assert.equal((await call(method,data,{aborted},{principal:{kind}})).ok,false)
  }
})

test('account row button opens normally and reserves selection for an explicit action', async () => {
  let instance, view, sent, changed, current='session-1'
  globalThis.window = {__ModuleLoader__:{load({factory}) {
    instance = factory(name => name === 'react-dom' ? {createPortal:(node,row)=>({node,row})} : {
      createElement:(tag,props)=>({tag,props}),
      useState:value=>[value === null ? 'account' : value,()=>{}],
      useEffect:()=>{}
    })
  }}}
  await import('./client.js')
  instance.apply({
    sessions:{list:{
      getSnapshot:()=>({byId:{active:{id:current,retainedBy:{mainView:1}}}}),
      subscribe:fn=>{changed=fn}
    }},
    effect:fn=>fn(),
    slots:{inject:(name,f)=>f(),register:({name},fn)=>{
      assert.equal(name,'sidebar.footer.action')
      view=fn()
    }},
    connection:{rpc:{call:async (...args)=>{sent=args;return {ok:true,value:'ticket'}}}}
  })
  assert.equal(view.row,'account')
  assert.equal(view.node.tag,'button')
  await view.node.props.onClick({stopPropagation(){}})
  assert.deepEqual(sent.slice(0,3),['/skydive-panel','show','session-1'])
  current='session-2'
  changed()
  assert.deepEqual(sent.slice(0,3),['/skydive-panel','detach','ticket'])
  await view.node.props.onContextMenu({preventDefault(){},stopPropagation(){}})
  assert.deepEqual(sent.slice(0,3),['/skydive-panel','choose','session-2'])
  current='session-3'
  changed()
})

test('explicit picker ignores no session, duplicate clicks and a late grant after switching',async()=>{
  let client,view,changed,current
  globalThis.window={__ModuleLoader__:{load({factory}){
    client=factory(name=>name==='react-dom'?{}:{
      createElement:(tag,props)=>({tag,props}),useState:value=>[value,()=>{}],useEffect:()=>{}
    })
  }}}
  await import('./client.js?picker')
  const calls=[]
  client.apply({
    effect:fn=>fn(),
    sessions:{list:{
      getSnapshot:()=>({byId:current?{s:{id:current,retainedBy:{mainView:1}}}:{}}),
      subscribe:fn=>{changed=fn}
    }},
    slots:{inject:(_,fn)=>fn(),register:(_,fn)=>{view=fn()}},
    connection:{rpc:{call:(_,method,id,signal)=>new Promise(resolve=>calls.push({method,id,signal,resolve}))}}
  })
  const choose=()=>view.props.onClick({shiftKey:true,stopPropagation(){}})
  await choose()
  assert.equal(calls.length,0)
  current='one'
  const pending=choose()
  await choose()
  assert.equal(calls.length,1)
  assert.equal(calls[0].method,'choose')
  current='two'
  changed()
  assert.equal(calls[0].signal.aborted,true)
  calls[0].resolve({ok:true,value:'old-grant'})
  await pending
  assert.deepEqual(calls.map(c=>[c.method,c.id]),[['choose','one'],['detach','old-grant']])
})

test('lost detach cannot start a queued action without a fresh heartbeat',async()=>{
  const {lease}=await import('./dist/lease.js')
  let sent=0,expired=0
  const c=lease(()=>expired++,30)
  c.defer(()=>sent++)
  assert.equal(c.renew('stale'),false)
  await new Promise(r=>setTimeout(r,60))
  assert.equal(c.renew(c.id),false)
  assert.deepEqual([sent,expired],[0,1])
})
test('stop before heartbeat removes queued action',async()=>{
  const {lease}=await import('./dist/lease.js')
  let sent=0
  const c=lease(()=>{})
  c.defer(()=>sent++)
  const stale=c.challenge
  c.drop()
  c.renew(c.id)
  assert.equal(sent,0)
  c.defer(()=>sent++)
  c.renew(c.id)
  c.renew(c.id)
  assert.equal(sent,0)
  assert.equal(c.confirm(stale),false)
  const fresh=c.challenge
  assert.equal(c.confirm(fresh),true)
  assert.equal(c.confirm(fresh),false)
  assert.equal(sent,1)
  c.close()
})
