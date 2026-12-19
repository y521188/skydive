import {randomUUID} from 'node:crypto'

// A newly queued request needs a fresh client acknowledgement, not a cached selection.
export function lease(expire:()=>void, ttl=4500) {
  const id=randomUUID()
  let timer:NodeJS.Timeout|undefined, pending:(()=>void)|undefined
  let ended=false, challenge=''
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

    return true
  }
  renew(id)
  return {id,renew,close,
    get challenge(){return challenge||null},
    confirm(key:string) {
      if(ended || !challenge || key!==challenge || !pending) return false
      const dispatch=pending
      pending=undefined
      challenge=''
      dispatch()
      return true
    },
    defer(fn:()=>void){
      if(ended||pending) return false
      challenge=randomUUID()
      pending=fn
      return true
    },
    drop(){pending=undefined;challenge=''}
  }
}
