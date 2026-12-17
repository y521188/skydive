const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const { join } = require('node:path')

module.exports = async function charmap(run, plugin) {
  const executable = join(process.env.SystemRoot,'System32','charmap.exe')
  const child = spawn(executable, [], {stdio:'ignore'})
  const started = require('node:events').once(child,'spawn')
  await started
  const check = script => execFileSync('powershell.exe', ['-NoProfile','-Command',
    `$ErrorActionPreference='Stop'
     [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
     $p=Get-Process -Id ${child.pid}
     if ($p.Path -ne "$env:SystemRoot\\System32\\charmap.exe") {throw 'unexpected process'}
     ${script}`], {encoding:'utf8', windowsHide:true, timeout:10000}).trim()
  try {
    const {title, handle} = JSON.parse(check(`
      if (!$p.WaitForInputIdle(5000)) {throw 'not ready'}
      $p.Refresh()
      @{title=$p.MainWindowTitle;handle=$p.MainWindowHandle.ToInt64()} | ConvertTo-Json -Compress`))
    assert.ok(title)
    assert.ok(Number.isSafeInteger(handle) && handle > 0)
    const binding = {kind:'windows',title,executable,read:[],set:[],click:[]}
    let tool
    require(join(plugin,'dist')).apply({tools:{register(t) {
      if (t.name === 'skydive_flow') tool = t
    }}}, {flow:binding,reuse:false})
    const discovered = JSON.parse(await tool.execute({plan:'DISCOVER'}, {signal:AbortSignal.timeout(8000)}))
    assert.equal(discovered.controls.filter(c => c.id === '104' && c.type === 'ControlType.Edit').length,1)
    const original = () => JSON.parse(check(`
      Add-Type -AssemblyName UIAutomationClient
      $a=[Windows.Automation.AutomationElement]
      $root=$a::FromHandle([IntPtr]::new([long]${handle}))
      if (!$root -or $root.Current.ProcessId -ne $p.Id) {throw 'test window changed'}
      $matches104=$root.FindAll([Windows.Automation.TreeScope]::Descendants,
        [Windows.Automation.PropertyCondition]::new($a::AutomationIdProperty,'104'))
      if ($matches104.Count -ne 1) {throw 'missing or ambiguous control'}
      $el=$matches104[0]
      if ($el.Current.ProcessId -ne $p.Id -or $el.Current.ClassName -ne 'RICHEDIT50W' -or
          $el.Current.IsPassword) {throw 'unexpected control'}
      $v=$el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
      @{id=$el.GetRuntimeId();value=$v} | ConvertTo-Json -Compress`))
    const before = original()
    assert.ok(['','\r'].includes(before.value),'test field not empty')
    run({kind:'windows',pid:child.pid,title,read:['104'],set:['104'],click:[]}, 'workspace-write')
    const after = original()
    assert.deepEqual(after.id, before.id)
    assert.ok(['A42','A42\r'].includes(after.value),'independent readback failed')
    console.log('PASS: Character Map control 104 independently verified')
  } finally {
    child.kill()
  }
}
