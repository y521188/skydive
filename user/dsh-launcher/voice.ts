import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'

function launch(key:string) {
  const python=join(homedir(),'.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe')
  const worker=fileURLToPath(new URL('../voice/worker.py',import.meta.url))
  const {SystemRoot,USERPROFILE,LOCALAPPDATA,TEMP,TMP}=process.env
  return spawn(python,['-I','-S','-B','-u',worker],{
    cwd:homedir(),windowsHide:true,stdio:'pipe',
    env:{SystemRoot,USERPROFILE,LOCALAPPDATA,TEMP,TMP,DEEPSEEK_API_KEY:key}
  })
}

// A disappearing renderer must not leave the microphone or desktop active.
export function voiceControl(start=launch,ttl=10000,grace=4000) {
  let child:ChildProcessWithoutNullStreams|undefined, owner='', state='idle'
  let expiry:NodeJS.Timeout|undefined, force:NodeJS.Timeout|undefined, boot:NodeJS.Timeout|undefined
  let disabled=false
  function stop() {
    if(!child || state==='stopping') return
    const proc=child
    clearTimeout(expiry)
    clearTimeout(boot)
    state='stopping'
    proc.stdin.end('stop\n')
    force=setTimeout(()=>{if(child===proc) proc.kill()},grace)
    force.unref()
  }
  function renew() {
    clearTimeout(expiry)
    expiry=setTimeout(stop,ttl)
    expiry.unref()
  }
  function open(token:string) {
    if(child || disabled) return 'busy'
    const key=process.env.DEEPSEEK_API_KEY || process.env.Deepseek_API
    if(!key?.trim()) return 'missingKey'
    const proc=child=start(key)
    owner=token
    state='starting'
    renew()
    boot=setTimeout(stop,60000)
    boot.unref()
    proc.stderr.resume()
    proc.stdin.on('error',()=>{if(proc===child)stop()})
    proc.on('error',()=>{if(proc===child)stop()})
    const lines=createInterface({input:proc.stdout})
    lines.on('error',()=>{if(proc===child)stop()})
    lines.on('line',line=>{
      if(proc!==child || state==='stopping') return
      if(line==='listening'||line==='working'){
        state=line
        clearTimeout(boot)
      }
    })
    proc.once('close',code=>{
      if(proc!==child) return
      clearTimeout(expiry)
      clearTimeout(boot)
      clearTimeout(force)
      child=undefined
      state=code===0?'idle':'error'
    })
    return state
  }
  return {
    get active(){return !!child},
    dispose(){disabled=true;stop()},
    call(method:string,data:unknown) {
      if(typeof data!=='string'||!/^[-0-9a-f]{36}$/i.test(data)) return 'denied'
      if(method==='voiceStart') return open(data)
      if(owner!==data) return 'denied'
      if(method==='voiceStop') stop()
      else if(method==='voicePoll' && child && state!=='stopping') renew()
      return state
    }
  }
}
