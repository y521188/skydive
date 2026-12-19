const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { spawnWindow } = require('./window.cjs')
const { openWindow, windowsFlow } = require('../dist/windows-flow')

test('native WPF set, click, wait, read and binding checks', async t => {
  const signal = AbortSignal.timeout(20000)
  const window = spawnWindow()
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

test('missing or incompatible controls never signal ready for set or click', async t => {
  const signal = AbortSignal.timeout(20000)
  const app = spawnWindow()
  t.after(() => app.kill())
  assert.equal((await once(app.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const scope = {kind:'windows', pid:app.pid, title:'Skydive test ' + app.pid, nativeTitle:true,
    set:['absent','save','topic'], read:['state','topic'],
    click:['absent','topic','save'].map(key=>({key,check:'state',equals:'saved A42'}))}
  const ready = []
  for (const cmd of [['set','absent','A42'],['click','absent'],['set','save','A42'],['click','topic']]) {
    const session = openWindow(scope,signal)
    try {
      assert.equal(await session.send(['read','state']),'pending')
      await assert.rejects(session.send(cmd,async()=>{ ready.push(cmd) }),/uia_unavailable/)
    } finally { session.close() }
  }
  const valid = openWindow(scope,signal)
  try {
    assert.equal(await valid.send(['read','topic']),'')
    assert.equal(await valid.send(['read','state']),'pending')
    for (const cmd of [['set','topic','A42'],['click','save']])
      await valid.send(cmd,async()=>{ ready.push(cmd) })
    assert.equal(await valid.send(['read','state']),'saved A42')
    assert.deepEqual(ready,[['set','topic','A42'],['click','save']])
  } finally { valid.close() }
})

test('read-only edit can be read but never requests a commit', async t => {
  const signal = AbortSignal.timeout(20000)
  const title = 'Skydive read-only ' + process.pid
  const app = spawnWindow(title,'-ReadOnlyField')
  t.after(() => app.kill())
  assert.equal((await once(app.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const scope = {kind:'windows', pid:app.pid, title, nativeTitle:true,
    set:['locked','topic'], read:['locked','state'], click:[{key:'save',check:'state',equals:'saved A42'}]}
  const ready = t.mock.fn()
  const session = openWindow(scope,signal)
  try {
    assert.equal(await session.send(['read','locked']),'fixed')
    await assert.rejects(session.send(['set','locked','A42'],ready),/uia_unavailable/)
  } finally { session.close() }
  const verify = openWindow(scope,signal)
  try {
    assert.equal(await verify.send(['read','locked']),'fixed')
    assert.equal(await verify.send(['read','state']),'pending')
    assert.equal(ready.mock.callCount(),0)
    assert.equal(await verify.send(['set','topic','A42']),'A42')
    assert.equal(await verify.send(['click','save']),'saved A42')
  } finally { verify.close() }
})

test('click rechecks the second edit even if it changes after ready', async t => {
  const signal = AbortSignal.timeout(20000)
  const app = spawnWindow('-SecondField')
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
