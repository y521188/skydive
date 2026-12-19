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

test('button uses account row portal and sends only show', async () => {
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
    connection:{rpc:{call:async (...args)=>{sent=args;return {ok:true}}}}
  })
  assert.equal(view.row,'account')
  assert.equal(view.node.tag,'button')
  await view.node.props.onClick({stopPropagation(){}})
  assert.deepEqual(sent.slice(0,3),['/skydive-panel','show','session-1'])
  current='session-2'
  changed()
  assert.deepEqual(sent.slice(0,3),['/skydive-panel','detach','session-1'])
})
