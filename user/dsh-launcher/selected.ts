import {createRequire} from 'node:module'
import type {bind} from './session.js'

type Host=Parameters<typeof bind>[0]
type Batch=Parameters<Host['tools']['execute']>[0]
type Exec={agent:Batch['agent'];signal:AbortSignal;callId:string}
type Tool={name:string;parameters:{required:string[]};execute(args:object,call:Exec):Promise<string>}
type Listener=(session:{id:string},event?:{type:string})=>void
type Config={flow:{kind:string;selection?:unknown;set:string[];click:unknown[];actions?:unknown;region?:unknown}
  windowsGoal?:{observe:string[]}}
type Register=(ctx:{get(key:string):unknown;on(event:string,fn:Listener):void;tools:{register(t:Tool):void}},
  flow:object,edge:undefined,goal:object|false)=>void
type Services=Host & {
  get?(key:string):unknown
  on?(event:string,listener:Listener):unknown
  tools:Host['tools'] & {register?(tool:Tool):()=>void}
}
const require=createRequire(import.meta.url)

// Register only during this call. Preserve host visibility rules and check the original
// call identity and arguments again inside the registered tool, after DSH middleware.
async function dispatch(ctx:Services,tool:Tool,batch:Batch) {
  const {agent,calls:[{id,arguments:input}],signal}=batch
  const model=JSON.stringify(agent.model?.current()), session=agent.session.id
  let reserved=true, raw:string|undefined
  if (!ctx.tools.register || ctx.tools.get(tool.name,agent)) throw Error('conflict')
  const gated={...tool,description:'Reserved for the local Skydive panel. Do not call.',
    async execute(args:object,call:Exec) {
      if (!reserved || agent!==call.agent || call.callId!==id || JSON.stringify(args)!==input ||
          agent.status!=='idle' || agent.session.id!==session || ctx.agents.get(session)!==agent ||
          JSON.stringify(agent.model?.current())!==model) throw Error('denied')
      reserved=false
      signal.throwIfAborted()
      raw=await tool.execute(args,{...call,agent,signal:AbortSignal.any([signal,call.signal])})
      return raw
    }}
  const release=ctx.tools.register(gated)
  try {
    if (ctx.tools.get(tool.name,agent)!==gated) throw Error('unavailable')
    const response=await ctx.tools.execute(batch)
    if (typeof raw!=='string' || response.results[0]?.result.value!==raw) throw Error('unconfirmed')
    return response
  } finally {
    reserved=false
    release()
  }
}

export function selectedHost(ctx:Services,id:string,config:Config,register?:Register):Host {
  const {flow,windowsGoal}=config
  const agent=ctx.agents.get(id)
  if (!agent || flow?.kind!=='windows' || !flow.selection || !ctx.tools.register ||
      (windowsGoal===undefined && (flow.set.length || flow.click.length || flow.actions)) ||
      (windowsGoal!==undefined && (!windowsGoal?.observe || flow.region))) throw Error('invalid_setup')
  const install:Register=register ?? require('../engine/dist/flow-tool.js').registerFlow
  const listeners:[string,Listener][]=[]
  const local:Tool[]=[]
  install({get:key=>ctx.get?.(key),on:(event,fn)=>listeners.push([event,fn]),
    tools:{register:t=>local.push(t)}},flow,undefined,windowsGoal??false)
  const [tool]=local
  if (local.length!==1 || tool.name!=='skydive_flow' ||
      tool.parameters.required[0]!== (windowsGoal?'goal':'plan')) throw Error('invalid_tool')
  return {agents:ctx.agents,tools:{
    get(name,owner) {
      if (owner===agent && name===tool.name && !ctx.tools.get(name,agent)) return tool
    },
    async execute(batch) {
      if (batch.agent!==agent || ctx.agents.get(id)!==agent || batch.calls.length!==1 ||
          batch.calls[0].name!=='skydive_flow') throw Error('wrong_agent')
      const cleanup:(()=>void)[]=[]
      try {
        for (const [event,fn] of listeners) {
          const off=ctx.on?.(event,fn)
          if (typeof off!=='function') throw Error('missing_session_events')
          cleanup.push(()=>off())
        }
        return await dispatch(ctx,tool,batch)
      } finally {for (const off of cleanup) off()}
    }
  }}
}
