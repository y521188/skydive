import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {voiceControl} from './voice.js'
import {link} from './link.js'
import {pick} from './picker.js'
import {selectedHost} from './selected.js'

const exe=fileURLToPath(new URL('../runtime/skydive.exe',import.meta.url))
export const inject=['connection','webServer']
type Reply={ok:true;value:null|string}|{ok:false;error:{code:string;message:string;details:object}}
type Handler=(method:string,data:unknown,signal:AbortSignal,peer:{principal:{kind:string}})=>Promise<Reply>
type Host=Parameters<typeof link>[0] & {
  connection:{rpc:{handle(route:string,fn:Handler):void}}
  effect?(setup:()=>()=>void):void
  on?(event:string,fn:(session:{id:string},event?:{type:string})=>void):void
}
const denied:Reply={ok:false,error:{code:'skydive/denied',message:'无法启动',details:{}}}
const ok:Reply={ok:true,value:null}
export function apply(ctx:Host) {
  let current:ReturnType<typeof link>|undefined
  let setup:{session:string;cancel:AbortController}|undefined
  function clear() {
    setup?.cancel.abort()
    current?.close()
    current=undefined
  }
  const voice=voiceControl()
  ctx.effect?.(()=>()=>{voice.dispose();clear()})
  const owns=(id:string)=>id===current?.task.session || id===setup?.session
  ctx.on?.('session/disposed',s=>{if(owns(s.id)) clear()})
  ctx.on?.('session/event',(s,e)=>{
    if(owns(s.id) && e?.type==='model/selection') clear()
  })
  ctx.connection.rpc.handle('/skydive-panel',async(method,data,signal,peer)=>{
    if (peer?.principal?.kind!=='owner'||signal.aborted||process.platform!=='win32') return denied
    if(['voiceStart','voiceStop','voicePoll'].includes(method)){
      if(method==='voiceStart' && (current || setup)) return {ok:true,value:'busy'}
      try {return {ok:true,value:voice.call(method,data)}} catch {return denied}
    }
    if(voice.active) return denied
    if(method==='renew' && typeof data==='string') return current?.clientLease.renew(data)?
      {ok:true,value:current.clientLease.challenge}:denied
    if(method==='confirm' && typeof data==='string') return current?.clientLease.confirm(data)?ok:denied
    if(method==='detach' && data===current?.clientLease.id && current) { clear(); return ok }
    // A session id cannot resume a grant. A lost detach or lost first reply
    // must not let a fresh renderer obtain the previous panel's lease.
    if(method==='restore'){
      if(!current || data!==current.clientLease.id || !current.clientLease.renew(data)) return denied
      data=current.task.session
      method='show'
    } else if(method==='show' && current && data===current.task.session) {
      clear()
      return denied
    }
    if(setup || (method!=='show' && method!=='choose') ||
       (data!==true && (typeof data!=='string'||!/^[-A-Za-z0-9_.:]{1,160}$/.test(data)))) return denied
    let host:Parameters<typeof link>[0]=ctx
    if(method==='choose'){
      if(current || typeof data!=='string') return denied
      const agent=ctx.agents?.get(data)
      if(!agent || agent.status!=='idle' || ctx.tools?.get('skydive_flow',agent)) return denied
      const model=JSON.stringify(agent.model?.current())
      setup={session:data,cancel:new AbortController()}
      const stop=AbortSignal.any([signal,setup.cancel.signal,AbortSignal.timeout(180000)])
      try {
        const config=await pick(stop)
        if(!config || stop.aborted || ctx.agents.get(data)!==agent || agent.status!=='idle' ||
           model!==JSON.stringify(agent.model?.current()) || ctx.tools.get('skydive_flow',agent)) return denied
        host=selectedHost(ctx,data,config)
      } catch {return denied}
      finally {setup=undefined}
    }
    if(current && current.task.session!==data) clear()
    let child
    if(!current && typeof data==='string' && ctx.agents?.get(data) && typeof ctx.tools?.get==='function') {
      const panel=current=link(host,data)
      child=panel.child
      child.once('exit',()=>{if(current===panel)clear()})
    } else {
      child=spawn(exe,[],{detached:true,stdio:'ignore'})
      child.unref()
    }
    const id=current?.clientLease.id ?? null
    return new Promise<Reply>(resolve=>{
      child.once('error',()=>{if(current?.child===child)clear();resolve(denied)})
      child.once('spawn',()=>resolve({ok:true,value:id}))
    })
  })
}
