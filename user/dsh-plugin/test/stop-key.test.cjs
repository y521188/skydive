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

test('synthetic WM_HOTKEY reaches only the helper message queue', async t => {
  const child = cp.spawn(join(__dirname,'../dist/skydive-stop.exe'),[],{windowsHide:true})
  t.after(()=>child.kill())
  const signal = AbortSignal.timeout(10000)
  assert.equal((await once(child.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const stop = once(child.stdout,'data',{signal})
  const exited = once(child,'exit',{signal})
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
  assert.equal((await stop)[0].toString().trim(),'stop')
  assert.equal((await exited)[0],0)
})
