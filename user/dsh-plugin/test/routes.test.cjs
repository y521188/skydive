const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { join } = require('node:path')
const { apply } = require('../dist')
const executable = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')

function tool(flow, current = ()=> 'workspace-write') {
  let selected
  apply({get:()=>({current}),tools:{register(value) { if (value.name === 'skydive_flow') selected = value }}},
    { flow, reuse:false })
  return selected
}

test('explicit cross-window routes, stale reads, replay and cancellation', async t => {
  const signal = AbortSignal.timeout(18000)
  async function open(...args) {
    const child = spawn(executable, ['-NoProfile','-STA','-File',join(__dirname,'window.ps1'),...args],
      { windowsHide:true, stdio:['ignore','pipe','inherit'] })
    t.after(() => child.kill())
    assert.equal(await Promise.race([once(child.stdout,'data',{signal}).then(([v])=>v.toString().trim()),
      once(child,'exit',{signal}).then(()=>'exited')]), 'ready')
    return child
  }
  const window = async () => ({kind:'windows', executable, title:'Skydive test ' + (await open()).pid,
    read:['state','topic'],set:['topic'],click:[{key:'save',check:'state',equals:'saved '}]})
  const [a,b] = await Promise.all([window(),window()])
  const config = {kind:'group',windows:{a,b},transfers:[['a_state','b_topic','pending']]}
  assert.throws(()=>tool({...config,windows:{a,b:a}}))
  assert.throws(()=>tool({...config,transfers:[['a_state','a_topic','pending']]}))
  const selected = tool(config)
  const call = {signal,agent:{session:{}}}
  const run = (...lines) => selected.execute({plan:lines.join('\n')},call)
  const read = '["read","a_state"]', copy = '["set","b_topic","a_state"]'
  await assert.rejects(selected.execute({plan:read},{signal}), /native_write_denied/)
  // Only independent preflight checks overlap. Each has its own busy guard.
  const invalid = (plan, reason) => assert.rejects(tool(config).execute({plan},call), reason)
  const [discovery] = await Promise.all([
    run('DISCOVER a'),
    invalid(copy, /flow_rejected: 0 verified, no_pending_write.*validation/),
    invalid(read+'\n["set","b_topic","literal"]', /flow_rejected: 1 verified, no_pending_write.*validation/),
    invalid('["read","b_state"]\n["set","a_topic","b_state"]', /flow_rejected: 1 verified, no_pending_write.*validation/),
  ])
  assert.match(discovery, /topic/)
  let checks = 0
  const revoked = tool(config, () => ++checks === 1 ? 'workspace-write' : 'read-only')
  await assert.rejects(revoked.execute({plan:[read,copy].join('\n')},call), /1 verified/)
  assert.equal(checks,2)
  await assert.rejects(run(read,'["click","a_save"]',copy),/2 verified/)
  const check = async () => JSON.parse(await run('["read","b_topic"]')).steps[0].value
  assert.equal(await check(),'')
  const cancel = new AbortController()
  const task = selected.execute({plan:'["wait","a_state","never"]\n'+read+'\n'+copy},{...call,signal:cancel.signal})
  setTimeout(()=>cancel.abort(),150)
  await assert.rejects(task,/cancelled/)
  assert.equal(await check(),'')
  // The earlier click changed a_state, so refreshing the observation alone cannot authorize it.
  await assert.rejects(run(read,read,copy),/2 verified, no_pending_write.*validation/)
  const updated = tool({...config,transfers:[['a_state','b_topic','saved ']]})
  await assert.rejects(updated.execute({plan:[read,read,copy,copy].join('\n')},call),/3 verified.*validation/)
  assert.equal(await check(),'saved ')
})
