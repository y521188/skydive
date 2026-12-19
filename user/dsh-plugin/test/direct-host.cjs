// Isolated DSH headless. The offline provider throws on a model call.
const {spawnSync}=require('node:child_process')
const {once}=require('node:events')
const {join,dirname,resolve}=require('node:path')
const {mkdtempSync,writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const {spawnWindow}=require('./window.cjs')
const exe=resolve(process.argv[2])
const cli=join(dirname(exe),'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')
const plugin=resolve(process.argv[3]||join(__dirname,'..'))
const {choices,inspectChoice}=require(join(plugin,'dist/selection'))
const {windowsFlow}=require(join(plugin,'dist/windows-flow'))

async function run(){
  const app=spawnWindow()
  try {
    const signal=AbortSignal.timeout(10000)
    assert.equal((await once(app.stdout,'data',{signal}))[0].toString().trim(),'ready')
    const {scope,controls}=await inspectChoice(choices(app.pid)[0],signal)
    const key=type=>controls.find(c=>c.type==='ControlType.'+type).id
    const topic=key('Edit'),save=key('Button'),state=key('Text')
    scope.read=[state]
    scope.set=[topic]
    scope.click=[{key:save,check:state,equals:'saved A42'}]
    const path=file=>file.replaceAll('\\','/')
    const home=mkdtempSync(join(tmpdir(),'skydive-local-'))
    const file=join(home,'local.yml')
    const bare=process.argv.includes('--bare')
    const wizard=process.argv.includes('--wizard')
    if (wizard && !bare) throw Error('use --bare with --wizard')
    const answers=['1','OK',state,topic,save,state,'saved A42','SAVE']
    const patch=wizard && await require(join(plugin,'dist/choose')).configure(choices(app.pid),
      async()=>answers.shift(),()=>{},inspectChoice,signal,['--local'])
    writeFileSync(file,wizard?patch:JSON.stringify([
      {id:'headless-runner',disabled:true},{id:'session-title-llm',disabled:true},
      ...bare ? [] : [{id:'agent-default-model',config:{provider:'offline',model:'offline'}}],
      {insert:[...bare ? [] : [{id:'offline',name:path(join(__dirname,'offline.cjs'))}],
        {id:'skydive-windows-local',name:path(join(plugin,'dist/direct.js')),config:{flow:scope}}]},
    ]))
    const task='填写 '+topic+' 「A42」，点击 '+save+'，读取 '+state
    const invoke=(text,permission)=>spawnSync(exe,['--expose-internals',cli,'headless','--patch',file,
      '--permission-mode',permission,text],{cwd:home,env:{...process.env,DSH_HOME:home,ELECTRON_RUN_AS_NODE:'1'},
      timeout:45000,windowsHide:true,encoding:'utf8'})
    const check=async expected=>{
      const raw={kind:'windows',pid:app.pid,title:scope.title,nativeTitle:true,read:['topic','state'],set:[],click:[]}
      const result=await windowsFlow(raw,['["read","topic"]\n["read","state"]\n'],AbortSignal.timeout(6000))
      assert.deepEqual(result.map(s=>s.value),expected)
    }
    const denied=invoke(task,'read-only')
    assert.equal(denied.status,1,denied.stderr)
    assert.match(denied.stderr,/local_flow_rejected: no_pending_write/)
    await check(['','pending'])
    console.log('PASS read-only rejected, application unchanged')
    const bad=invoke(task+'，随便操作','workspace-write')
    assert.equal(bad.status,1,bad.stderr)
    assert.match(bad.stderr,/local_flow_rejected: no_pending_write/)
    await check(['','pending'])
    console.log('PASS invalid suffix rejected before first write')
    const result=invoke(task,'workspace-write')
    assert.equal(result.status,0,result.stderr)
    assert.deepEqual(JSON.parse(result.stdout).steps.map(s=>s.value),['A42','saved A42','saved A42'])
    await check(['A42','saved A42'])
    console.log('PASS direct DSH Windows form with independent readback, bare = '+bare)
  } finally { app.kill() }
}
run().catch(e=>{console.error(e);process.exitCode=1})
