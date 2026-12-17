const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const { once } = require('node:events')
const { join } = require('node:path')
const { acquireStopKey } = require('../dist/stop-key')
const { apply } = require('../dist')

test('exclusive hotkey blocks competing flows and is released after task', async () => {
  const controller = new AbortController()
  const signal = AbortSignal.timeout(15000)
  const release = await acquireStopKey(controller,signal)
  let flow
  apply({tools:{register(t){if (t.name==='skydive_flow') flow=t}}}, {flow:'demo',stopKey:true,reuse:false})
  const run = () => flow.execute({plan:'["read","state"]'}, {signal})
  try {
    await assert.rejects(run(), /stop_key_unavailable/)
  } finally { await release() }
  assert.equal(controller.signal.aborted,false)
  assert.equal(JSON.parse(await run()).steps[0].value,'pending')
  await (await acquireStopKey(controller, signal))()
})

function postStop(child) {
  // Message only to the helper spawned above, without generating global keystrokes.
  const command = `
    Add-Type -Name Test -Namespace Local -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PostThreadMessage(uint t,uint m,System.UIntPtr w,System.IntPtr l);'
    $p = Get-Process -Id ${child.pid}
    if ($p.ProcessName -ne 'skydive-stop') {exit 1}
    foreach ($thread in $p.Threads) {
      [void][Local.Test]::PostThreadMessage($thread.Id,0x312,[UIntPtr]::new([uint32]1),[IntPtr]::Zero)
    }
  `
  cp.execFileSync('powershell.exe',['-NoProfile','-Command',command],{windowsHide:true,timeout:8000})
}

test('synthetic WM_HOTKEY reaches only the helper message queue', async t => {
  const child = cp.spawn(join(__dirname,'../dist/skydive-stop.exe'),[],{windowsHide:true})
  t.after(()=>child.kill())
  const signal = AbortSignal.timeout(10000)
  assert.equal((await once(child.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const stop = once(child.stdout,'data',{signal})
  const exited = once(child,'exit',{signal})
  postStop(child)
  assert.equal((await stop)[0].toString().trim(),'stop')
  assert.equal((await exited)[0],0)
})

test('stop during native watch prevents the next write in an automatically bound window', async t => {
  const executable = join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const window = cp.spawn(executable, ['-NoProfile','-STA','-File',join(__dirname,'window.ps1')],
    { windowsHide:true, stdio:['ignore','pipe','inherit'] })
  t.after(() => window.kill())
  const signal = AbortSignal.timeout(25000)
  assert.equal(await Promise.race([once(window.stdout,'data',{signal}).then(([v])=>v.toString().trim()),
    once(window,'exit',{signal}).then(()=>'exited')]), 'ready')
  const flow = {kind:'windows',executable,title:'Skydive test '+window.pid,read:['state','topic'],set:['topic'],click:[]}
  let tool
  apply({get:()=>({current:()=> 'workspace-write'}),tools:{register(value) {
    if (value.name === 'skydive_flow') tool = value
  }}}, {flow,stopKey:true,reuse:false})
  const run = plan => tool.execute({plan},{signal,agent:{session:{}}})
  assert.ok(JSON.parse(await run('DISCOVER')).controls.some(c=>c.id==='topic'))
  const spawn = cp.spawn
  let helper
  const watching = Promise.withResolvers()
  const sent = []
  t.mock.method(cp,'spawn',(file,...rest)=>{
    const child = spawn(file,...rest)
    if (file.endsWith('skydive-stop.exe')) helper = child
    if (file.endsWith('skydive-uia.exe')) {
      const write = child.stdin.write.bind(child.stdin)
      child.stdin.write = (line,...args)=>{
        const result = write(line,...args)
        sent.push(line)
        if (line.startsWith('["watch"')) watching.resolve()
        return result
      }
    }
    return child
  })
  const pending = run('["read","state"]\n["watch","state","pending"]\n["set","topic","late"]')
  await Promise.race([watching.promise, pending.then(()=>assert.fail('unexpected success'))])
  postStop(helper)
  await assert.rejects(pending, /flow_cancelled: 1 verified, no_pending_write/)
  assert.ok(!sent.some(line=>line.startsWith('["set"')))
  assert.equal(JSON.parse(await run('["read","topic"]')).steps[0].value,'')
})
