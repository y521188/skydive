const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const { join } = require('node:path')
const { openWindow } = require('../dist/windows-flow')

async function bounded(pending) {
  const timer = new AbortController()
  try {
    return await Promise.race([pending,delay(8000,null,{signal:timer.signal}).then(()=>{
      throw Error('UIA test timed out')
    })])
  } finally { timer.abort() }
}

async function setup(t) {
  const signal = AbortSignal.timeout(16000)
  const app = cp.spawn('powershell.exe',['-NoProfile','-STA','-File',join(__dirname,'window.ps1')],
    {windowsHide:true,stdio:['ignore','pipe','inherit']})
  t.after(()=>app.kill())
  assert.equal((await once(app.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const spawn = cp.spawn
  let child
  t.mock.method(cp,'spawn',(...args)=>{
    child = spawn(...args)
    return child
  })
  const control = new AbortController()
  const session = openWindow({kind:'windows',pid:app.pid,title:'Skydive test '+app.pid,
    read:['state'],set:['topic'],click:[]},control.signal)
  const closed = new Promise(resolve=>child.once('close',resolve))
  const kill = child.kill.bind(child)
  t.after(()=>{
    child.stdin.end()
    if (child.exitCode===null && !child.signalCode) kill()
  })
  assert.equal(await bounded(session.send(['read','state'])),'pending')
  return {child,session,control,closed}
}

test('normal UIA completion releases a waiting helper by EOF without a forced kill', async t=>{
  const {child,session,closed} = await setup(t)
  const kill = t.mock.method(child,'kill')
  session.close()
  session.close()
  assert.equal(child.stdin.writableEnded,true)
  assert.equal(await bounded(closed),0)
  assert.equal(kill.mock.callCount(),0)
})

test('denied kill while awaiting commit closes input once without committing', async t=>{
  const {child,session,control,closed} = await setup(t)
  const write = t.mock.method(child.stdin,'write')
  const kill = t.mock.method(child,'kill',()=>{
    child.emit('error',Object.assign(Error('kill EPERM'),{code:'EPERM'}))
    return false
  })
  await assert.rejects(bounded(session.send(['set','topic','blocked'],async()=>control.abort())),/abort/i)
  session.close()
  assert.equal(child.stdin.writableEnded,true)
  assert.equal(await bounded(closed),1)
  assert.equal(kill.mock.callCount(),1)
  assert.ok(!write.mock.calls.some(c=>c.arguments[0]==='commit\n'))
})
