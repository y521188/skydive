const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { join } = require('node:path')
const { apply } = require('../dist')
const executable = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')

function tool(flow) {
  let selected
  apply({tools:{register(value) { if (value.name === 'skydive_flow') selected = value }}},
    { flow, reuse:false })
  return selected
}

for (const duplicate of [false,true]) test('Windows discovery, duplicate title = ' + duplicate, async t => {
  const signal = AbortSignal.timeout(18000)
  async function open(...args) {
    const child = spawn(executable, ['-NoProfile','-STA','-File',join(__dirname,'window.ps1'),...args],
      { windowsHide:true, stdio:['ignore','pipe','inherit'] })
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
