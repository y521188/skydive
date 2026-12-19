import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {link} from './link.js'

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
  function clear() {
    current?.close()
    current=undefined
  }
  ctx.effect?.(()=>clear)
  ctx.on?.('session/disposed',s=>{if(s.id===current?.task.session) clear()})
  ctx.on?.('session/event',(s,e)=>{
    if(s.id===current?.task.session && e?.type==='model/selection') clear()
  })
  ctx.connection.rpc.handle('/skydive-panel',async(method,data,signal,peer)=>{
    if (peer?.principal?.kind!=='owner'||signal.aborted||process.platform!=='win32') return denied
    if(method==='renew' && typeof data==='string') return current?.clientLease.renew(data)?
      {ok:true,value:current.clientLease.challenge}:denied
    if(method==='confirm' && typeof data==='string') return current?.clientLease.confirm(data)?ok:denied
    if(method==='detach' && data===current?.clientLease.id && current) { clear(); return ok }
    if(method!=='show' || (data!==true && (typeof data!=='string'||!/^[-A-Za-z0-9_.:]{1,160}$/.test(data)))) return denied
    if(current && current.task.session!==data) clear()
    let child
    if(!current && typeof data==='string' && ctx.agents?.get(data) && typeof ctx.tools?.get==='function') {
      const panel=current=link(ctx,data)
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
