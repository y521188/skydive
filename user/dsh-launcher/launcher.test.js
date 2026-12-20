import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from './dist/index.js'

test('rejects non-owner, wrong method, arbitrary payload and abort', async () => {
  let call
  apply({connection:{rpc:{handle(path,fn){assert.equal(path,'/skydive-panel'); call=fn}}}})
  for (const [method,data,aborted,kind] of [
    ['show',true,false,'guest'],['run',true,false,'owner'],
    ['show','cmd',false,'owner'],['show',true,true,'owner']
  ]) {
    assert.equal((await call(method,data,{aborted},{principal:{kind}})).ok,false)
  }
})

test('button uses account row portal and restores a second click with the original ticket', async () => {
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
  await view.node.props.onClick({stopPropagation(){}})
  assert.deepEqual(sent.slice(0,3),['/skydive-panel','restore','ticket'])
  current='session-2'
  changed()
  assert.deepEqual(sent.slice(0,3),['/skydive-panel','detach','ticket'])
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
