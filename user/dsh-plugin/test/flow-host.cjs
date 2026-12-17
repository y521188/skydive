// Offline DSH desktop host, clean home, no credential providers.
const { spawn, spawnSync, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, dirname, resolve } = require('node:path')
const assert = require('node:assert/strict')
const exe = resolve(process.argv[2])
const cli = join(dirname(exe), 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')
const home = mkdtempSync(join(tmpdir(),'skydive-flow-'))
const plugin = resolve(process.argv[3] || join(__dirname,'..'))
const profile = JSON.parse(execFileSync(process.execPath, [join(plugin,'profile.cjs')]))
const insert = profile.at(-1).insert
function run(flow, permission) {
  insert[0].config = {flow, streamPlan:process.argv.includes('--stream')}
  insert.push({ id:'offline', name:join(__dirname,'flow-model.cjs').replaceAll('\\','/') })
  const file = join(home,'flow.yml')
  writeFileSync(file, JSON.stringify([{id:'agent-default-model',config:{provider:'offline',model:'offline'}},
    {id:'session-title-llm',disabled:true},{insert}]))
  const result = spawnSync(exe, ['--expose-internals', cli, 'headless', '--patch', file,
    '--permission-mode',permission,'Run the offline form'], {
    env:{...process.env, DSH_HOME:home, ELECTRON_RUN_AS_NODE:'1'}, windowsHide:true, cwd:home,
    timeout:45000, encoding:'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /verified-A42/)
  console.log('PASS: offline DSH flow verified-A42')
}

async function native() {
  const window = spawn('powershell.exe', ['-NoProfile','-STA','-File',join(__dirname,'window.ps1')],
    {windowsHide:true, stdio:['ignore','pipe','inherit']})
  try {
    const signal = AbortSignal.timeout(10000)
    const ready = await Promise.race([
      once(window.stdout,'data',{signal}).then(([chunk]) => chunk.toString().trim()),
      once(window,'exit',{signal}).then(() => 'exited'),
    ])
    assert.equal(ready, 'ready')
    run({kind:'windows',pid:window.pid,title:'Skydive test ' + window.pid,
      read:['state'],set:['topic'],click:[{key:'save',check:'state',equals:'saved A42'}]}, 'workspace-write')
  } finally {
    window.kill()
  }
}

if (process.argv.includes('--charmap')) require('./charmap.cjs')(run, plugin).catch(error => {
  console.error(error); process.exitCode = 1
})
else if (process.argv.includes('--native')) native().catch(error => {console.error(error);process.exitCode = 1})
else run('demo','read-only')
