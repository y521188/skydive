import {test} from 'node:test'
import assert from 'node:assert/strict'

async function button(replies) {
  let client,view,dispose,status
  const calls=[]
  globalThis.window={__ModuleLoader__:{load({factory}){
    client=factory(name=>name==='react-dom'?{}:{
      createElement:(tag,props)=>({tag,props}),useState:value=>[value,v=>status=v],useEffect:()=>{}
    })
  }}}
  await import('./client.js?voice='+crypto.randomUUID())
  client.apply({
    effect:fn=>{dispose=fn()},
    slots:{inject:(_,fn)=>fn(),register:(_,fn)=>{view=fn()}},
    connection:{rpc:{call:async(_,method,id)=>{
      calls.push([method,id])
      return {ok:true,value:await replies.shift()}
    }}}
  })
  return {calls,dispose,get status(){return status},click:altKey=>view.props.onClick({altKey,stopPropagation(){}})}
}
test('explicit activation, same token stop, no captured text over RPC',async()=>{
  const ui=await button(['starting','idle'])
  assert.equal(ui.calls.length,0)
  await ui.click(true)
  assert.equal(ui.status,'starting')
  await ui.click(false)
  assert.equal(ui.status,'ready')
  ui.dispose()
  assert.deepEqual(ui.calls.map(c=>c[0]),['voiceStart','voiceStop'])
  assert.equal(ui.calls[0][1],ui.calls[1][1])
})
test('missing configuration does not retry, disappearing client requests stop',async()=>{
  const ui=await button(['missingKey','listening','stopping'])
  await ui.click(true)
  assert.equal(ui.status,'missingKey')
  await ui.click(true)
  ui.dispose()
  assert.deepEqual(ui.calls.map(c=>c[0]),['voiceStart','voiceStart','voiceStop'])
})
test('late startup cannot overwrite stop',async()=>{
  const delayed=Promise.withResolvers()
  const ui=await button([delayed.promise,'idle'])
  const pending=ui.click(true)
  await ui.click(false)
  delayed.resolve('listening')
  await pending
  assert.equal(ui.status,'ready')
  ui.dispose()
})
