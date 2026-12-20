import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {setTimeout as wait} from 'node:timers/promises'
import {voiceControl} from './dist/voice.js'
import {apply} from './dist/index.js'

function fixture(t,ttl=5000) {
  const old=process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY='fixture'
  t.after(()=>{if(old===undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY=old})
  let killed=0
  const proc=Object.assign(new EventEmitter(),{
    stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),
    kill(){killed++;proc.emit('close',null)}
  })
  const voice=voiceControl(()=>proc,ttl,25)
  const id=randomUUID()
  return {voice,id,proc,kills:()=>killed,call:m=>voice.call(m,id)}
}

test('no credential or guest cannot start desktop capture',async t=>{
  let rpc
  const {DEEPSEEK_API_KEY,Deepseek_API}=process.env
  t.after(()=>{for(const [name,v] of Object.entries({DEEPSEEK_API_KEY,Deepseek_API})){
    if(v===undefined) delete process.env[name]
    else process.env[name]=v
  }})
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.Deepseek_API
  apply({connection:{rpc:{handle:(_,fn)=>{rpc=fn}}}})
  const request=kind=>rpc('voiceStart',randomUUID(),new AbortController().signal,{principal:{kind}})
  assert.equal((await request('guest')).ok,false)
  if(process.platform==='win32') assert.equal((await request('owner')).value,'missingKey')
})

test('only owner token can renew or stop, stop waits for process exit',t=>{
  const {voice,proc,call}=fixture(t)
  assert.equal(call('voiceStart'),'starting')
  assert.equal(call('voiceStart'),'busy')
  assert.equal(voice.call('voiceStop',randomUUID()),'denied')
  proc.stdout.write('listening\nprivate text\n')
  assert.equal(call('voicePoll'),'listening')
  assert.equal(call('voiceStop'),'stopping')
  proc.stdout.write('working\n')
  assert.equal(call('voicePoll'),'stopping')
  assert.equal(proc.stdin.read().toString(),'stop\n')
  assert.ok(voice.active)
  proc.emit('close',0)
  assert.equal(call('voicePoll'),'idle')
  assert.ok(!voice.active)
})

test('lost renderer and unload end session, report forced exit as error',async t=>{
  for(const dispose of [false,true]){
    const {voice,call,kills}=fixture(t,30)
    call('voiceStart')
    if(dispose) voice.dispose()
    await wait(110)
    assert.equal(kills(),1)
    assert.equal(call('voicePoll'),'error')
    if(dispose) assert.equal(call('voiceStart'),'busy')
  }
})
