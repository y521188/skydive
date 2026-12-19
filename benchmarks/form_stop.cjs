// Local synthetic stop-button event. No desktop input, accounts, or live requests.
// Usage: node benchmarks/form_stop.cjs <installed plugin> <new evidence directory>
const {join,resolve}=require('node:path')
const fs=require('node:fs')
const cp=require('node:child_process')
const {once}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const assert=require('node:assert/strict')
const pkg=resolve(process.argv[2]), root=resolve(process.argv[3])
const {spawnWindow}=require('../user/dsh-plugin/test/window.cjs')
const {apply}=require(join(pkg,'dist'))
const now=()=>process.hrtime.bigint().toString()

async function trial(i){
  const app=spawnWindow(), signal=AbortSignal.timeout(15000)
  const record={i,kind:'synthetic_button',dispatch:[],confirmed:false}
  const spawn=cp.spawn
  try{
    assert.equal((await once(app.stdout,'data',{signal}))[0].toString().trim(),'ready')
    let tool
    const flow={kind:'windows',nativeTitle:true,pid:app.pid,title:'Skydive test '+app.pid,
      read:['topic','state'],set:['topic'],click:[]}
    apply({get:()=>({current:()=> 'workspace-write'}),tools:{register(t){
      if(t.name==='skydive_flow')tool=t
    }}},{flow,reuse:false})
    const agent={session:{}},stop=new AbortController(),watch=Promise.withResolvers()
    const helpers=[]
    cp.spawn=(file,...args)=>{
      const child=spawn(file,...args)
      if(file.endsWith('skydive-uia.exe')||file.endsWith('skydive-exec.exe')){
        helpers.push(once(child,'close',{signal}))
        const write=child.stdin.write.bind(child.stdin)
        child.stdin.write=(line,...rest)=>{
          const at=now()
          const kind=file.endsWith('skydive-exec.exe')?'scheduler':'uia'
          const op=line==='commit\n'?'commit':kind==='uia'?JSON.parse(line)[0]:JSON.parse(JSON.parse(line).command)[0]
          const bind=kind==='uia' && op==='win32' && JSON.parse(line)[2]===String(app.pid)
          record.dispatch.push({at,kind,op:bind?'bind':op})
          const result=write(line,...rest)
          if(kind==='uia'&&op==='watch')watch.resolve()
          return result
        }
      }
      return child
    }
    const button=new EventTarget()
    button.addEventListener('click',()=>{record.stop=now();stop.abort()},{once:true})
    const pending=tool.execute({plan:'["read","state"]\n["watch","state","pending"]\n["set","topic","late"]'},
      {agent,signal:AbortSignal.any([signal,stop.signal])})
    await Promise.race([watch.promise,pending.then(()=>assert.fail('unexpected success'))])
    button.dispatchEvent(new Event('click'))
    await assert.rejects(pending,error=>{
      record.ack=now()
      return /^flow_cancelled: 1 verified, no_pending_write:/.test(error.message)
    })
    await Promise.all(helpers)
    assert.equal(helpers.length,2)
    cp.spawn=spawn
    await delay(100)
    const check=await tool.execute({plan:'["read","topic"]'},{signal,agent})
    record.empty=JSON.parse(check).steps[0].value===''
    record.confirmed=true
  }finally{
    cp.spawn=spawn
    app.kill()
    fs.writeFileSync(join(root,i+'.json'),JSON.stringify(record)+'\n',{flag:'wx'})
  }
}
async function main(){
  fs.mkdirSync(root)
  for(let i=1;i<=30;i++)await trial(i)
}
main().catch(e=>{console.error(e);process.exitCode=1})
