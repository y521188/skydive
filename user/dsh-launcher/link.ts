import {lease} from './lease.js'
import {connect, type Socket} from 'node:net'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {bind} from './session.js'

type Host = Parameters<typeof bind>[0]
const exe=fileURLToPath(new URL('../runtime/skydive.exe',import.meta.url))

export function link(ctx:Host,session:string) {
  const token=randomBytes(32).toString('hex')
  let socket:Socket|undefined, closed=false, connected=false
  let timer:NodeJS.Timeout|undefined
  const clientLease=lease(close)
  let waiting=0, highest=0
  const task=bind(ctx,session,send)
  function send(event:object) {
    if (!closed && connected) socket?.write(JSON.stringify(event)+'\n')
  }
  function close() {
    if (closed) return
    closed=true
    clearTimeout(timer)
    clientLease.close()
    task.close()
    socket?.destroy()
  }
  const child=spawn(exe,[],{detached:true,stdio:'ignore',env:{
    ...process.env,SKYDIVE_LINK:token,SKYDIVE_PARENT:String(process.pid)
  }})
  child.once('exit',close)
  child.once('error',close)
  child.unref()
  const end=performance.now()+8000
  function attempt() {
    if (closed || performance.now()>end) return close()
    const client=socket=connect('\\\\.\\pipe\\skydive-'+token.slice(0,32))
    let pending='',opened=false
    client.setEncoding('utf8')
    client.setTimeout(4000,close)
    client.once('connect',()=>{opened=true})
    client.once('error',()=>{if(opened) close()})
    client.once('close',()=>{
      if (opened || closed) return close()
      timer=setTimeout(attempt,100)
    })
    client.on('data',chunk=>{
      pending+=chunk
      if (Buffer.byteLength(pending)>65536) return close()
      while (!closed && pending.includes('\n')) {
        const i=pending.indexOf('\n')
        const line=pending.slice(0,i)
        pending=pending.slice(i+1)
        if (Buffer.byteLength(line)>32768) return close()
        if (!connected) {
          if (line!==token.slice(32)) return close()
          connected=true
          client.setTimeout(0)
          send({v:1,id:0,state:task.mode,detail:session.slice(-12)})
          continue
        }
        try {
          const msg=JSON.parse(line)
          if(msg.v!==1 || !Number.isSafeInteger(msg.id) || msg.id<1) return close()
          if(msg.op==='stop' && msg.id===waiting){
            clientLease.drop()
            waiting=0
            send({v:1,id:msg.id,state:'denied',detail:''})
          } else if(msg.op==='stop'){
            void task.receive(msg).catch(close)
          } else if(msg.op==='run' && msg.id>highest) {
            highest=msg.id
            if(!clientLease.defer(()=>{
              waiting=0
              void task.receive(msg).catch(close)
            })) return close()
            waiting=msg.id
          }
        }
        catch { return close() }
      }
    })
  }
  child.once('spawn',attempt)
  return {close,child,task,clientLease}
}
