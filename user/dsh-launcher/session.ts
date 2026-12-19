import {randomUUID} from 'node:crypto'

export type PanelRequest = {v:1; op:'run'|'stop'; id:number; text?:string}
type Event = {v:1; id:number; state:string; detail:string}
type Agent = {status:string; session:{id:string};model?:{current():{provider?:string;model?:string}|undefined}}
type Tool = {parameters?:{required?:string[]};description?:string}
type Call = {agent:Agent; signal:AbortSignal;calls:{id:string;type:'tool-call';name:string;arguments:string}[]}
type Batch = {results:{callId:string;result:{isError:boolean;value:unknown}}[]}
interface Host {
  agents: {get(id:string):Agent|undefined}
  tools: {get(name:string,agent:Agent):Tool|undefined; execute(options:Call):Promise<Batch>}
}

// The panel has no authority of its own. It can only call the scoped DSH tool.
export function bind(host:Host, session:string, emit:(event:Event)=>void) {
  const agent = host.agents.get(session)
  const tool = agent && host.tools.get('skydive_flow',agent)
  const field = tool?.parameters?.required?.[0]
  const chosen = agent?.model?.current()
  const mode = field==='goal' ? (chosen?.provider && chosen.model ? 'goal' : 'needsModel') :
    field==='plan' ? 'plan' : 'offline'
  const model = JSON.stringify(agent?.model?.current())
  let last=0, activeId=0, closed=false
  let active:AbortController|undefined
  const send=(id:number,state:string,detail='')=>emit({v:1,id,state,detail})
  function valid() {
    return !closed && agent && agent.session.id===session && host.agents.get(session)===agent &&
      tool && host.tools.get('skydive_flow',agent)===tool && JSON.stringify(agent.model?.current())===model
  }
  function close() {
    closed=true
    active?.abort()
  }
  async function receive(request:PanelRequest) {
    const {id,op,text}=request
    if (closed || request.v!==1 || !Number.isSafeInteger(id) || id<1) return
    if (op==='stop') {
      if (id===activeId && active) active.abort()
      return
    }
    if (op!=='run' || id<=last) return
    last=id
    if (active) return send(id,'denied')
    activeId=id
    if (!agent || !valid() || agent.status!=='idle' || (mode!=='goal' && mode!=='plan') ||
        typeof text!=='string' || !text.trim() || text.length>8192) return send(id,'denied')
    const args = argumentsFor(mode,text)
    if (!args) return send(id,'invalid')
    const callId=randomUUID()
    const controller=active=new AbortController()
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])
    let interrupted!:()=>void
    const cancelled=new Promise<undefined>(resolve=>{interrupted=()=>resolve(undefined)})
    const notify=()=>{interrupted(); if(!closed) send(id,'stopping')}
    let pending=false
    signal.addEventListener('abort',notify,{once:true})
    try {
      send(id,'running')
      signal.throwIfAborted()
      const execution=host.tools.execute({agent,signal,calls:[{
        id:callId,type:'tool-call',name:'skydive_flow',arguments:JSON.stringify(args),
      }]})
      pending=true
      const release=()=>{ if(active===controller) active=undefined }
      void execution.then(release,release)
      const batch=await Promise.race([execution,cancelled])
      if (closed) return
      if (!batch) return send(id,'unknown')
      const [entry]=batch.results
      if (!valid() || signal.aborted || batch.results.length!==1 || entry.callId!==callId ||
          entry.result.isError!==false || typeof entry.result.value!=='string') return send(id,'unknown')
      const result=receipt(entry.result.value,args)
      send(id,result.state,result.detail)
    } catch {
      if (!closed) send(id,'unknown')
    } finally {
      signal.removeEventListener('abort',notify)
      if (!pending) active=undefined
    }
  }
  return {receive,close,session,agent,mode}
}

function argumentsFor(mode:string,text:string) {
  if (mode==='goal') return {goal:text}
  if (text==='查看控件') return {plan:'DISCOVER'}
  if (text==='识别区域') return {plan:'OCR'}
  const lines=text.split(/ *， */)
  if (lines.length>32) return
  const result:string[]=[]
  for (const line of lines) {
    const match=/^(读取|等待|观察) +([a-zA-Z0-9_]{1,48})(?: +「([^「」\p{C}]+)」)?$/u.exec(line)
    if (!match || (match[1]==='读取') !== !match[3]) return
    const action=match[1]==='读取'?['read',match[2]]:[match[1]==='等待'?'wait':'watch',match[2],match[3]]
    result.push(JSON.stringify(action))
  }
  return {plan:result.join('\n')}
}

function receipt(raw:string,args:{plan?:string;goal?:string}) {
  const data=JSON.parse(raw)
  const unknown={state:'unknown',detail:''}
  if (args.plan==='OCR') {
    if (typeof data?.untrustedText!=='string' || !data.untrustedText.trim()) return unknown
    return {state:'observed',detail:excerpt(data.untrustedText)}
  }
  if (args.plan==='DISCOVER') {
    if (!Array.isArray(data?.controls)) return unknown
    return {state:'observed',detail:excerpt(JSON.stringify(data))}
  }
  if (!Array.isArray(data?.steps)) return unknown
  const commands=args.plan?.split('\n').map(s=>JSON.parse(s))
  if (commands && commands.length!==data.steps.length) return unknown
  const values:string[]=[]
  const reads=new Map<string,string>()
  for (const [i,step] of data.steps.entries()) {
    if (typeof step?.value!=='string' || typeof step.key!=='string') return unknown
    const cmd=commands?.[i]
    if (cmd && (step.op!==cmd[0] || step.key!==cmd[1] ||
       (step.op==='wait' && step.value!==cmd[2]) || (step.op==='watch' && step.value===cmd[2]))) return unknown
    // Only collapse unchanged planner reads. Preserve every write and explicit query.
    if (!commands && step.op==='read') {
      if (reads.get(step.key)===step.value) continue
      reads.set(step.key,step.value)
    }
    if (step.op!=='read') reads.delete(step.key)
    values.push(step.key+' · '+step.value)
  }
  const state=commands?'verified':data.planner?.status==='observation_changed'?'changed':'unverified'
  return {state,detail:excerpt(values.join('\n'))}
}

function excerpt(text:string) {
  const chars=Array.from(text)
  return chars.length<=1800 ? text : '…（前文已省略）\n'+chars.slice(-1780).join('')
}
