const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const { runFlow } = require('../dist/flow')

for (const cancel of [false,true]) test('flow scheduler exits via EOF, cancel=' + cancel, {timeout:8000}, async t=>{
  const spawn = cp.spawn
  const controller = new AbortController()
  let child, closed, attempts = 0
  t.mock.method(cp,'spawn',(...args)=>{
    child = spawn(...args)
    closed = new Promise(resolve=>child.once('close',resolve))
    t.after(()=>child.stdin.end())
    child.kill = ()=>{
      attempts++
      if (attempts===1) child.emit('error',Object.assign(Error('kill EPERM'),{code:'EPERM'}))
      return false
    }
    return child
  })
  const log = []
  const pending = runFlow(['["read","status"]\n["click","save"]\n'], async ([op])=>{
    log.push(op)
    if (cancel) controller.abort()
    return 'ok'
  },controller.signal)
  if (cancel) await assert.rejects(pending,/cancelled/)
  else await pending
  assert.equal(child.stdin.writableEnded,true)
  assert.deepEqual(log,cancel ? ['read'] : ['read','click'])
  assert.equal(await closed,0)
  assert.equal(attempts,cancel ? 1 : 0)
})

test('flow scheduler ends a child that ignores EOF after the grace period', {timeout:6000}, async t=>{
  const spawn = cp.spawn
  let child, closed, attempts = 0
  const helper = [
    'const readline=require("node:readline")',
    'const input=readline.createInterface({input:process.stdin})',
    'input.on("line",line=>{const frame=JSON.parse(line);process.stdout.write(JSON.stringify(frame)+"\\n")})',
    'input.on("close",()=>setInterval(()=>{},1000))',
  ].join(';')
  t.mock.method(cp,'spawn',()=>{
    child=spawn(process.execPath,['-e',helper],{stdio:['pipe','pipe','ignore'],windowsHide:true})
    closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})))
    const kill=child.kill.bind(child)
    child.kill=(...args)=>{attempts++;return kill(...args)}
    t.after(()=>{if(child.exitCode===null&&!child.signalCode)kill()})
    return child
  })
  const result=await runFlow(['["read","status"]\n'],async()=> 'ok',AbortSignal.timeout(3000))
  assert.equal(result[0].value,'ok')
  const exit=await closed
  assert.equal(exit.code,null)
  assert.equal(exit.signal,'SIGTERM')
  assert.equal(attempts,1)
})
