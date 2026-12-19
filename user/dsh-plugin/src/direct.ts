import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { registerFlow, type FlowHost } from './flow-tool'
import type { WindowsFlow } from './windows-flow'
import type { Dispatcher } from './local'
import { writes, type Command } from './flow'
import { permits } from './edge-flow'

export const name = 'skydive-windows-local'
export const inject = ['headlessStartup','agents','tools','permissionPresets']

const verbs = new Map<string, (key:string)=>Command>([
  ['读取',key=>['read',key]], ['点击',key=>['click',key]], ['选中',key=>['select',key]],
  ['勾选',key=>['toggle',key,'on']], ['取消勾选',key=>['toggle',key,'off']],
  ['向上滚动',key=>['scroll',key,'up']], ['向下滚动',key=>['scroll',key,'down']],
  ['向左滚动',key=>['scroll',key,'left']], ['向右滚动',key=>['scroll',key,'right']],
  ['向上翻页',key=>['navigate',key,'PageUp']], ['向下翻页',key=>['navigate',key,'PageDown']],
  ['滚到顶部',key=>['navigate',key,'Home']], ['滚到底部',key=>['navigate',key,'End']],
])

function parse(part: string): Command | undefined {
  const short = /^(\p{Script=Han}+) +([a-zA-Z0-9_]{1,48})$/u.exec(part)
  if (short) return verbs.get(short[1])?.(short[2])
  const long = /^(填写|等待|观察) +([a-zA-Z0-9_]{1,48}) +「([^「」]+)」$/u.exec(part)
  if (!long || long[3] !== long[3].trim() || Buffer.byteLength(long[3]) > 2048) return
  return [long[1]==='填写' ? 'set' : long[1]==='等待' ? 'wait' : 'watch',long[2],long[3]]
}

// The task comes from the DSH launcher, never from a rendered message, control name or tool output.
export function localPlan(task: string, flow: WindowsFlow) {
  if (!task || task.length > 8192 || /[\p{C}\p{Zl}\p{Zp}]/u.test(task)) throw Error('invalid_command')
  if (flow.region) {
    if (task==='识别区域') return 'OCR'
    throw Error('invalid_command')
  }
  if (task==='查看控件' && (flow.executable || flow.selection)) return 'DISCOVER'
  const parts = task.split(/ *， */)
  if (parts.length>32) throw Error('too_many_commands')
  const seen = new Set<string>()
  return parts.map(part=>{
    const cmd = parse(part)
    if (!cmd || (!permits(flow,cmd) && !flow.actions?.some(a=>JSON.stringify(a)===JSON.stringify(cmd))))
      throw Error('invalid_command')
    if (writes(cmd[0])) {
      if (seen.has(cmd[1])) throw Error('duplicate_write')
      seen.add(cmd[1])
    }
    const encoded = JSON.stringify(cmd)
    if (Buffer.byteLength(encoded)>4096) throw Error('invalid_command')
    return encoded
  }).join('\n')
}

type Agent = {session:{id:string};whenIdle():Promise<void>}

class LocalFault extends Error {}
function fault(signal:AbortSignal, dispatched:boolean, error?:unknown) {
  const message = error instanceof Error ? error.message : ''
  const flow = /^flow_(rejected|cancelled|timeout): (\d+) verified, (no_pending_write|write_unknown): do not retry \[(input|validation|adapter)\]$/.exec(message)
  if (flow) return new LocalFault('local_flow_'+flow[1]+': '+flow[3]+', '+flow[2]+' verified')
  if (message==='native_write_denied' || message==='stop_key_unavailable: do not retry') dispatched=false
  const kind = signal.aborted ? (signal.reason?.name==='TimeoutError' ? 'timeout' : 'cancelled') :
    dispatched ? 'unconfirmed' : 'rejected'
  return new LocalFault('local_flow_'+kind+': '+(dispatched?'write_unknown':'no_pending_write'))
}

type Startup = {task?:string;permissionMode?:string;sessionId?:string;approvalPolicy?:string;additionalWritableRoots?:string[]}
type Context = {
  headlessStartup: Startup
  agents: { create(options:object): Promise<{agent:Agent;dispose():Promise<void>}> }
  permissionPresets: {set(session:Agent['session'],mode:string):void}
  tools: Dispatcher & FlowHost['tools']
  get(key:string): any
  effect(setup:()=>()=>Promise<void>):unknown
}

export function directGate(ctx: Context, scope: WindowsFlow, stopKey: boolean, plan: string) {
  const id = randomUUID()
  let owner: Agent | undefined, active: AbortSignal | undefined, used = false, raw: string | undefined
  let failure: LocalFault | undefined
  registerFlow({
    effect: setup => ctx.effect(setup),
    get: key => ctx.get(key),
    tools:{register(tool) {
      ctx.tools.register({...tool,async execute(args,call: Parameters<typeof tool.execute>[1] & {callId?:string}) {
        if (!owner || !active || call.agent!==owner || call.callId!==id || args.plan!==plan || used) throw Error('denied')
        active.throwIfAborted()
        used = true
        const signal=AbortSignal.any([call.signal,active])
        try {
          raw = await tool.execute(args,{...call,agent:owner,signal})
          return raw
        } catch (error) {
          failure=fault(signal,true,error)
          throw failure
        }
      }})
    }},
  },scope,undefined,false,stopKey)
  return async (agent:Agent, signal:AbortSignal) => {
    signal.throwIfAborted()
    if (owner || used) throw Error('not_repeatable')
    owner = agent
    active = signal
    try {
      const batch = await ctx.tools.execute({agent,signal,calls:[
        {type:'tool-call',id,name:'skydive_flow',arguments:JSON.stringify({plan})},
      ]})
      signal.throwIfAborted()
      const [entry] = batch.results
      if (!raw || batch.results.length!==1 || entry.callId!==id || entry.result.isError!==false ||
          entry.result.value!==raw) throw Error('unconfirmed')
      return raw
    } catch {
      throw failure ?? fault(signal,used)
    } finally { owner=undefined; active=undefined; used=true }
  }
}

async function serve(ctx:Context, run:ReturnType<typeof directGate>, signal:AbortSignal, mode:string) {
  await ctx.get('loader').await()
  signal.throwIfAborted()
  const {installModelSelection} = createRequire(process.argv[1])('@deepseek-ai/dsh-agent')
  const handle = await ctx.agents.create({
    sessionId:'session-'+randomUUID(),meta:{cwd:process.cwd()},agentOptions:{},
    setup(scope:{tools:{restrict(filter:{allow:string[]}):void}}) {
      installModelSelection(scope)
      scope.tools.restrict({allow:['skydive_flow']})
    },
  })
  try {
    await handle.agent.whenIdle()
    ctx.permissionPresets.set(handle.agent.session,mode)
    return await run(handle.agent,signal)
  } finally {
    try { await handle.dispose() } catch { throw fault(signal,true) }
  }
}

export function apply(ctx:Context, config:{flow:WindowsFlow;stopKey?:boolean}) {
  const exit = ctx.get('appExit')
  const stop = new AbortController()
  const cancel = () => stop.abort()
  const signal = AbortSignal.any([stop.signal,AbortSignal.timeout(30000)])
  const fail = (error?: unknown) => {
    const info = error instanceof LocalFault ? error : fault(signal,false)
    process.stderr.write(info.message+'; check target, do not retry\n')
    exit(1)
  }
  const {task,permissionMode,sessionId,approvalPolicy,additionalWritableRoots} = ctx.headlessStartup
  if (!task || !['read-only','workspace-write'].includes(permissionMode ?? '') || sessionId ||
      approvalPolicy || additionalWritableRoots?.length || config.flow?.kind!=='windows') return fail()
  let gate
  try {
    const plan = localPlan(task,config.flow)
    gate = directGate(ctx,config.flow,config.stopKey===true,plan)
  } catch { return fail() }
  process.once('SIGINT',cancel)
  const run = serve(ctx,gate,signal,permissionMode!)
  ctx.effect(()=>async()=>{ cancel(); process.off('SIGINT',cancel); await run.catch(()=>{}) })
  void run.then(text=>{
    // Cancellation can arrive after dispatch while the host disposes the session.
    if (signal.aborted) return fail(fault(signal,true))
    process.stdout.write(text+'\n')
    exit(0)
  },fail)
}
