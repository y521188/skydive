import { execFile, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import type { WindowsFlow } from './windows-flow'

type Choice = { pid: number; handle: number; started: string; executable: string; title: string }
type Control = { id: string; type: string; name: string }
export type Selection = Omit<Choice,'title'> & { controls: [id: string,type: string,label: string | null][] }

function clean(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
}

function valid(choice: Choice) {
  return Number.isSafeInteger(choice.pid) && choice.pid > 0 && Number.isSafeInteger(choice.handle) &&
    choice.handle !== 0 && typeof choice.started === 'string' && /^[1-9][0-9]{0,18}$/.test(choice.started) &&
    clean(choice.executable,1024) && /^[a-z]:\\[^:*?"<>|]+\.exe$/i.test(choice.executable) &&
    clean(choice.title,512) && !!choice.title.trim()
}

function supported(type: string) {
  return typeof type === 'string' && /^ControlType\.[A-Za-z]+$/.test(type) &&
    !['ControlType.Window','ControlType.TitleBar'].includes(type)
}

export function validateSelection(scope: WindowsFlow) {
  const s = scope.selection
  if (!s || scope.nativeTitle !== true || scope.pid !== undefined || scope.executable !== undefined ||
      !valid({...s,title:scope.title}) || !Array.isArray(s.controls) || s.controls.length > 128)
    throw Error('invalid_selection')
  const ids = new Set<string>()
  for (const row of s.controls) {
    if (!Array.isArray(row) || row.length !== 3 || !clean(row[0],48) || !row[0].trim() ||
        ids.has(row[0]) || !supported(row[1]) ||
        (row[1] === 'ControlType.Button' ? !clean(row[2],160) : row[2] !== null))
      throw Error('invalid_control')
    ids.add(row[0])
  }
  const keys = s.controls.map((_,i)=>'E'+(i+1))
  const actions = scope.actions?.map(a=>a[1]) ?? []
  if (![...scope.read,...scope.set,...scope.click.map(c=>c.key),...actions].every(k=>keys.includes(k)))
    throw Error('invalid_reference')
}

export function selectedBinding(s: Selection, title: string, mode: 'inspect'|'discover'|'run') {
  return ['selected',s.executable,title,mode,String(s.pid),String(s.handle),s.started,JSON.stringify(s.controls)]
}

// Local setup is deliberately not an agent tool. Never echo raw native errors or the window list.
export function choices(pid?: number): Choice[] {
  try {
    const args = pid === undefined ? ['--choices'] : ['--choices',String(pid)]
    const data = execFileSync(join(__dirname,'skydive-uia.exe'),args,{
      timeout:15000, encoding:'utf8',
      windowsHide:true, stdio:'pipe', env:{SystemRoot:process.env.SystemRoot},
    })
    return JSON.parse(data).filter(valid)
  } catch { throw Error('selection_unavailable') }
}

function inspect(binding: string[], signal?: AbortSignal): Promise<{controls:Control[];truncated:boolean}> {
  signal?.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const fail = () => reject(Error('selection_unavailable'))
    const child = execFile(join(__dirname,'skydive-uia.exe'),[],{
      timeout:15000, encoding:'utf8', signal, windowsHide:true, env:{SystemRoot:process.env.SystemRoot},
    },(error,value)=>{
      if (error || signal?.aborted) return fail()
      try { resolve(JSON.parse(value)) } catch { fail() }
    })
    if (!child.stdin) return fail()
    child.stdin.on('error',fail)
    child.stdin.end(JSON.stringify(binding)+'\n')
  })
}

export async function inspectChoice(choice: Choice, signal?: AbortSignal) {
  if (!valid(choice)) throw Error('invalid_selection')
  const {title,...identity} = choice
  const selection: Selection = {...identity,controls:[]}
  const data = await inspect(selectedBinding(selection,title,'inspect'),signal)
  if (data.truncated) throw Error('incomplete_selection')
  for (const {id,type,name} of data.controls) {
    if (!clean(id,48) || !id.trim() || !supported(type) || !clean(name,160) ||
        data.controls.filter(c=>c.id===id).length !== 1) continue
    selection.controls.push([id,type,type==='ControlType.Button' ? name : null])
  }
  const scope: WindowsFlow = {kind:'windows',title,nativeTitle:true,selection,read:[],set:[],click:[]}
  validateSelection(scope)
  const verified = await inspect(selectedBinding(selection,title,'discover'),signal)
  if (verified.truncated || verified.controls.length !== selection.controls.length) throw Error('incomplete_selection')
  return {scope,controls:verified.controls}
}
