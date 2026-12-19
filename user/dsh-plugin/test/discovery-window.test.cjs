const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { executable, spawnWindow } = require('./window.cjs')
const { apply } = require('../dist')
const { openWindow, windowsFlow } = require('../dist/windows-flow')

function tool(flow) {
  let selected
  apply({tools:{register(value) { if (value.name === 'skydive_flow') selected = value }}},
    { flow, reuse:false })
  return selected
}

for (const duplicate of [false,true]) test('Windows discovery, duplicate title = ' + duplicate, async t => {
  const signal = AbortSignal.timeout(18000)
  async function open(...args) {
    const child = spawnWindow(...args)
    t.after(() => child.kill())
    assert.equal(await Promise.race([once(child.stdout,'data',{signal}).then(([v])=>v.toString().trim()),
      once(child,'exit',{signal}).then(()=>'exited')]), 'ready')
    return child
  }
  const window = await open()
  const scope = {kind:'windows', executable, title:'Skydive test ' + window.pid, read:['state'], set:[],click:[]}
  const inspect = target => tool(target).execute({plan:'DISCOVER'}, {signal})
  assert.throws(()=>tool({...scope,pid:window.pid}))
  assert.throws(()=>tool({...scope,executable:'powershell.exe'}))
  if (duplicate) {
    await open(scope.title)
    return assert.rejects(inspect(scope))
  }
  await assert.rejects(inspect({...scope,executable:process.execPath}))
  const result = JSON.parse(await inspect(scope))
  assert.equal(result.truncated,false)
  assert.deepEqual(result.controls.map(c=>c.id).sort(), ['save','state','topic'])
  assert.equal(result.controls.find(c=>c.id==='save').name, 'Save')
  const run = plan => tool(scope).execute({plan}, {signal})
  assert.equal(JSON.parse(await run('["read","state"]')).steps[0].value,'pending')
  await assert.rejects(run('["set","topic","denied"]'))
})

async function fixture(t, signal, ...args) {
  const child = spawnWindow(...args)
  t.after(() => child.kill())
  assert.equal((await once(child.stdout,'data',{signal}))[0].toString().trim(),'ready')
  return child
}

function native(title) {
  return {kind:'windows', executable, title, nativeTitle:true, read:['state','topic'], set:['topic'],
    click:[{key:'save',check:'state',equals:'saved A42'}]}
}

test('native title must match exactly in both Win32 and UIA', async t => {
  const signal = AbortSignal.timeout(18000)
  const title = 'Skydive 标题 ' + process.pid
  const app = await fixture(t,signal,title)
  const scope = native(title)
  const inspect = target => tool(target).execute({plan:'DISCOVER'}, {signal})
  assert.throws(() => tool({...scope,nativeTitle:'true'}), /invalid_target/)
  assert.throws(() => tool(native(title+'\0')), /invalid_target/)
  assert.throws(() => tool(native(title+'\ud800')), /invalid_target/)
  await assert.rejects(inspect(native(title.slice(0,-1))))
  await assert.rejects(inspect({...scope,executable:process.execPath}))
  const report = JSON.parse(await inspect(scope))
  assert.deepEqual(report.controls.map(c=>c.id).sort(), ['save','state','topic'])
  const pid = {...scope,executable:undefined,pid:app.pid}
  await assert.rejects(windowsFlow({...pid,pid:process.pid}, ['["read","state"]\n'], signal))
  const steps = await windowsFlow(pid, ['["set","topic","A42"]\n["click","save"]\n["read","state"]\n'], signal)
  assert.deepEqual(steps.map(s=>s.value), ['A42','saved A42','saved A42'])

  const other = title+' mismatch'
  await fixture(t,signal,other,'-DifferentName')
  await assert.rejects(inspect(native(other)))
  await assert.rejects(inspect(native(other+' accessible')))
  await inspect({...native(other+' accessible'),nativeTitle:false})
})

for (const change of ['duplicate','replacement']) test('native title refuses '+change+' after ready', async t => {
  const signal = AbortSignal.timeout(18000)
  const title = 'Skydive '+change+' '+process.pid
  const original = await fixture(t,signal,title)
  const scope = native(title)
  const session = openWindow(scope,signal)
  t.after(() => session.close())
  assert.equal(await session.send(['set','topic','A42']),'A42')
  let second
  await assert.rejects(session.send(['click','save'], async () => {
    if (change === 'replacement') {
      const closed = once(original,'close',{signal})
      original.kill()
      await closed
    }
    second = await fixture(t,signal,title)
  }), /uia_unavailable/)
  assert.ok(second)
  // Check each physical target separately through the existing PID binding.
  for (const child of change === 'duplicate' ? [original,second] : [second]) {
    const pid = {...scope,executable:undefined,pid:child.pid,nativeTitle:false}
    const [state] = await windowsFlow(pid, ['["read","state"]\n'], signal)
    assert.equal(state.value,'pending')
  }
})
