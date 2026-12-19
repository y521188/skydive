const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { spawnSync } = require('node:child_process')
const { configure } = require('../dist/choose')
const { choices } = require('../dist/selection')
const { apply } = require('../dist')
const { spawnWindow } = require('./window.cjs')
const { windowsFlow } = require('../dist/windows-flow')

const row = {title:'Sample',pid:1234,executable:'C:\\Sample.exe'}
const snapshot = () => ({
  scope:{title:'Sample',pid:1234,kind:'windows',read:[],set:[],click:[]},
  controls:[{id:'E1',type:'ControlType.Text',name:'pending'},
    {id:'E2',type:'ControlType.Edit',name:'Topic'},{id:'E3',type:'ControlType.Button',name:'Save'}],
})
function simulate(answers, inspect=snapshot) {
  return configure([row],async()=>answers.shift()??'',()=>{},inspect)
}

test('default grants no actions and a cancelled or changed selection produces no patch',async()=>{
  for (const answers of [[],['1'],['1','OK'],['1','OK','E1','E2','E3','E1','saved A42','cancel']])
    assert.equal(await simulate(answers),undefined)
  const [[{config}]] = JSON.parse(await simulate(['1','OK','','','SAVE'])).map(p=>p.insert)
  assert.deepEqual(config.flow,snapshot().scope)
  for (const values of [['E7'],['E1 E1'],['E1','E3'],['E1','','E3','E2'],['E1','','E3','E1','']])
    await assert.rejects(simulate(['1','OK',...values]),/invalid_/)
  let calls=0
  await assert.rejects(simulate(['1','OK','','','SAVE'],()=>{
    const s=snapshot()
    if (calls++) s.controls[0].name='different'
    return s
  }),/window_changed/)
  for (const danger of ['\x1b[2J','\u202e','\n']) await assert.rejects(simulate(['1','OK'],()=>{
    const s=snapshot()
    s.controls[0].name=danger
    return s
  }),/invalid_text/)
  const result=spawnSync(process.execPath,[require.resolve('../dist/choose')],{encoding:'utf8',input:'1\nOK\n'})
  assert.equal(result.status,1)
  assert.equal(result.stdout,'')
})

test('chosen permissions load in the plugin and reach the selected synthetic window only',async t=>{
  const signal=AbortSignal.timeout(25000)
  const child=spawnWindow()
  t.after(()=>child.kill())
  assert.equal((await once(child.stdout,'data',{signal}))[0].toString().trim(),'ready')
  const options=[{...row,title:'unselected-private'},...choices(child.pid)]
  const ids={}
  const responses=['2','OK',()=>ids.Text,()=>ids.Edit,()=>ids.Button,()=>ids.Text,'saved A42','SAVE']
  const patch=await configure(options,async()=>{
    const answer=responses.shift()
    return typeof answer==='function'?answer():answer
  },line=>{
    const parts=line.match(/^(E\d+)  (Edit|Button|Text)  /)
    if(parts) ids[parts[2]]=parts[1]
  })
  assert.ok(patch)
  assert.doesNotMatch(patch,/unselected-private|credentials|authorization|hiddenSecret|nested/)
  const [{insert:[entry]}]=JSON.parse(patch)
  assert.equal(entry.id,'skydive-search')
  let tool
  apply({get:()=>({current:()=> 'workspace-write'}),tools:{register(t) {
    if(t.name==='skydive_flow') tool=t
  }}},entry.config)
  const plan=[['set',ids.Edit,'A42'],['click',ids.Button],['read',ids.Text]].map(v=>JSON.stringify(v)).join('\n')
  const result=await tool.execute({plan},{signal,agent:{session:{}}})
  assert.deepEqual(JSON.parse(result).steps.map(r=>r.value),['A42','saved A42','saved A42'])
  const raw={kind:'windows',pid:child.pid,title:options[1].title,read:['state'],set:[],click:[]}
  assert.equal((await windowsFlow(raw,['["read","state"]\n'],signal))[0].value,'saved A42')
})
