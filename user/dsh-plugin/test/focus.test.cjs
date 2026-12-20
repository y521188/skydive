const test = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { unlinkSync } = require('node:fs')
const { spawn, execFileSync } = require('node:child_process')
const { createInterface } = require('node:readline')
const { once } = require('node:events')
const { openWindow } = require('../dist/windows-flow')

async function verify(exe, nativeTitle, byPath=false) {
  const title = 'Skydive focus ' + process.pid
  const signal = AbortSignal.timeout(20000)
  const app = spawn(exe,[title],{windowsHide:true,stdio:['ignore','pipe','inherit']})
  const lines = createInterface({input:app.stdout})
  const events = []
  lines.on('line',line=>events.push(line))
  const closed = once(app,'close')
  let session
  try {
    assert.equal((await once(lines,'line',{signal}))[0],'ready')
    const scope = {kind:'windows', ...(byPath ? {executable:exe} : {pid:app.pid}), title, nativeTitle,
      set:['topic'], read:['topic','state'], click:[{key:'save',check:'state',equals:'done'}]}
    session = openWindow(scope,signal)
    assert.equal(await session.send(['read','topic']),'')
    assert.equal(await session.send(['set','topic','A42']),'A42')
    assert.equal(await session.send(['click','save']),'done')
    assert.equal(await session.send(['read','state']),'done')
  } finally {
    session?.close()
    app.kill()
    await closed
    lines.close()
  }
  assert.deepEqual(events,['ready','changed','saved'])
}

test('UIA writes never request focus on a background WPF edit or button', async () => {
  const framework = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319')
  const exe = join(__dirname, '../build/focus-' + process.pid + '.exe')
  execFileSync(join(framework, 'csc.exe'), [
    '/nologo', '/out:' + exe, '/r:System.Xaml.dll',
    ...['UIAutomationTypes','UIAutomationProvider','PresentationCore', 'PresentationFramework', 'WindowsBase'].map(name =>
      '/r:' + join(framework, 'WPF', name + '.dll')),
    join(__dirname, 'Focus.cs'),
  ], {windowsHide:true,stdio:'inherit'})
  try {
    await verify(exe, true)
    await verify(exe, false)
    await verify(exe, false, true)
  } finally {
    unlinkSync(exe)
  }
})
