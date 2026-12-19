const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { once } = require('node:events')
const { openWindow, windowsFlow } = require('../dist/windows-flow')

test('native WPF set, click, wait, read and binding checks', async t => {
  const signal = AbortSignal.timeout(20000)
  const window = spawn('powershell.exe', ['-NoProfile','-STA','-File',join(__dirname,'window.ps1')],
    { windowsHide:true, stdio:['ignore','pipe','inherit'] })
  t.after(() => window.kill())
  await once(window.stdout, 'data', {signal})
  const scope = {kind:'windows', pid:window.pid, title:'Skydive test ' + window.pid,
    set:['topic'], read:['state','topic','nested'], click:[{key:'save',check:'state',equals:'saved 中文'}]}
  await assert.rejects(windowsFlow(scope, ['["read","nested"]\n'], signal))
  const plan = ['["set","topic","中文"]\n','["click","save"]\n','["wait","state","saved 中文"]\n','["read","state"]\n']
  await assert.rejects(windowsFlow({...scope,title:'wrong'}, [plan[3]], signal))
  await assert.rejects(windowsFlow({...scope,click:[]}, [plan[1]], signal))
  const result = await windowsFlow(scope, plan, signal)
  assert.deepEqual(result.map(r=>r.value), ['中文','saved 中文','saved 中文','saved 中文'])
  const [change] = await windowsFlow(scope, ['["watch","state","pending"]\n'], signal)
  assert.equal(change.value, 'saved 中文')
  for (const line of ['["wait","state","missing"]\n', '["watch","state","saved 中文"]\n']) {
    const stop = new AbortController()
    const pending = windowsFlow(scope, [line,'["set","topic","late"]\n'], stop.signal)
    setTimeout(() => stop.abort(), 300)
    await assert.rejects(pending, /cancelled: 0 verified, no_pending_write/)
    const [last] = await windowsFlow(scope, ['["read","topic"]\n'], signal)
    assert.equal(last.value, '中文')
  }
})

test('click rechecks the second edit even if it changes after ready', async t => {
  const signal = AbortSignal.timeout(20000)
  const app = spawn('powershell.exe', ['-NoProfile','-STA','-File',join(__dirname,'window.ps1'),'-SecondField'],
    { windowsHide:true, stdio:['ignore','pipe','inherit'] })
  t.after(() => app.kill())
  assert.equal((await once(app.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const scope = {kind:'windows', pid:app.pid, title:'Skydive test ' + app.pid,
    set:['topic','extra'], read:['state','extra'], click:[{key:'save',check:'state',equals:'saved A42'}]}
  const session = openWindow(scope,signal)
  t.after(() => session.close())
  assert.equal(await session.send(['set','topic','A42']),'A42')
  assert.equal(await session.send(['set','extra','before']),'before')
  let changed = false
  await assert.rejects(session.send(['click','save'], async () => {
    const [edit] = await windowsFlow(scope, ['["set","extra","after"]\n'], signal)
    changed = edit.value === 'after'
  }), /uia_unavailable/)
  assert.equal(changed,true)
  const result = await windowsFlow(scope, ['["read","extra"]\n["read","state"]\n'], signal)
  assert.deepEqual(result.map(r => r.value), ['after','pending'])
})
