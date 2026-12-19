import {randomUUID} from 'node:crypto'

// A newly queued request needs a fresh client acknowledgement, not a cached selection.
export function lease(expire:()=>void, ttl=4500) {
  const id=randomUUID()
  let timer:NodeJS.Timeout|undefined, pending:(()=>void)|undefined
  let ended=false
  function close(){
    if(ended) return
    ended=true
    clearTimeout(timer)
    pending=undefined
  }
  function renew(key:string) {
    if(ended || key!==id) return false
    clearTimeout(timer)
    timer=setTimeout(()=>{close();expire()},ttl)
    timer.unref()
    const dispatch=pending
    pending=undefined
    dispatch?.()
    return true
  }
  renew(id)
  return {id,renew,close,
    defer(fn:()=>void){
      if(ended||pending) return false
      pending=fn
      return true
    },
    drop(){pending=undefined}
  }
}
