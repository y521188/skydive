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
  if (process.argv.includes('--observed')) {
    const observe=flow.kind==='group'?['src_state','dst_state']:['state']
    insert[0].config.windowsGoal={observe}
  }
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
  const marker = process.argv.includes('--observed') ? 'verified-observed' :
    process.argv.includes('--calculator') ? 'verified-calculator' : 'verified-A42'
  assert.ok(result.stdout.includes(marker))
  console.log('PASS: offline DSH flow ' + marker + (process.argv.includes('--observed')?' with observed planner':''))
}

async function group() {
  const children = []
  async function open() {
    const executable = join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
    const child = spawn(executable, ['-NoProfile','-STA','-File',join(__dirname,'window.ps1')],
      {windowsHide:true, stdio:['ignore','pipe','inherit']})
    children.push(child)
    const [data] = await once(child.stdout,'data',{signal:AbortSignal.timeout(10000)})
    assert.equal(data.toString().trim(),'ready')
    return {kind:'windows',executable,title:'Skydive test ' + child.pid,read:['state','topic'],set:[],click:[]}
  }
  try {
    const src = await open(), dst = await open()
    dst.set.push('topic')
    dst.click.push({key:'save',check:'state',equals:'saved pending'})
    run({kind:'group',windows:{src,dst},transfers:[['src_state','dst_topic','pending']]}, 'workspace-write')
    let tool
    require(join(plugin,'dist')).apply({tools:{register(t) {
      if (t.name === 'skydive_flow') tool = t
    }}}, {flow:{...dst,set:[],click:[]},reuse:false})
    const result = await tool.execute({plan:'["read","state"]'}, {signal:AbortSignal.timeout(8000)})
    assert.equal(JSON.parse(result).steps[0].value,'saved pending')
    console.log('PASS: independent group readback')
  } finally {
    for (const child of children) child.kill()
  }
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

async function calculator() {
  const [pid,title,prefix,executable] = process.argv.slice(5)
  let tool
  const binding = {kind:'windows',executable,title,read:[],set:[],click:[]}
  require(join(plugin,'dist')).apply({tools:{register(t) {
    if (t.name === 'skydive_flow') tool = t
  }}}, {flow:binding,reuse:false})
  const data = await tool.execute({plan:'DISCOVER'}, {signal:AbortSignal.timeout(8000)})
  const controls = JSON.parse(data).controls
  for (const id of ['num4Button','num2Button','CalculatorResults'])
    assert.equal(controls.filter(c=>c.id===id).length,1)
  assert.equal(controls.find(c=>c.id==='CalculatorResults').name,prefix+'0')
  run({kind:'windows',pid:Number(pid),title,read:['CalculatorResults'],set:[],click:[
    { key:'num4Button',check:'CalculatorResults',equals:prefix+'4' },
    { key:'num2Button',check:'CalculatorResults',equals:prefix+'42' },
  ]}, 'workspace-write')
}

if (process.argv.includes('--calculator')) calculator().catch(error => {console.error(error);process.exitCode = 1})
else if (process.argv.includes('--charmap')) require('./charmap.cjs')(run, plugin).catch(error => {
  console.error(error); process.exitCode = 1
})
else if (process.argv.includes('--native')) native().catch(error => {console.error(error);process.exitCode = 1})
else if (process.argv.includes('--group')) group().catch(error => {console.error(error);process.exitCode = 1})
else run('demo','read-only')
