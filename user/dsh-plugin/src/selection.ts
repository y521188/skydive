import { execFileSync } from 'node:child_process'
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
  if (![...scope.read,...scope.set,...scope.click.map(c=>c.key)].every(k=>keys.includes(k)))
    throw Error('invalid_reference')
}

export function selectedBinding(s: Selection, title: string, mode: 'inspect'|'discover'|'run') {
  return ['selected',s.executable,title,mode,String(s.pid),String(s.handle),s.started,JSON.stringify(s.controls)]
}

// Local setup is deliberately not an agent tool. Never echo raw native errors or the window list.
function setup(args: string[], binding?: string[]) {
  try {
    const data = execFileSync(join(__dirname,'skydive-uia.exe'),args,{
      input:binding && JSON.stringify(binding)+'\n', timeout:15000, encoding:'utf8',
      windowsHide:true, stdio:'pipe', env:{SystemRoot:process.env.SystemRoot},
    })
    return JSON.parse(data)
  } catch { throw Error('selection_unavailable') }
}

export function choices(pid?: number): Choice[] {
  const list: Choice[] = setup(pid === undefined ? ['--choices'] : ['--choices',String(pid)])
  return list.filter(valid)
}

export function inspectChoice(choice: Choice) {
  if (!valid(choice)) throw Error('invalid_selection')
  const {title,...identity} = choice
  const selection: Selection = {...identity,controls:[]}
  const data: {controls:Control[];truncated:boolean} = setup([],selectedBinding(selection,title,'inspect'))
  if (data.truncated) throw Error('incomplete_selection')
  for (const {id,type,name} of data.controls) {
    if (!clean(id,48) || !id.trim() || !supported(type) || !clean(name,160) ||
        data.controls.filter(c=>c.id===id).length !== 1) continue
    selection.controls.push([id,type,type==='ControlType.Button' ? name : null])
  }
  const scope: WindowsFlow = {kind:'windows',title,nativeTitle:true,selection,read:[],set:[],click:[]}
  validateSelection(scope)
  const verified = setup([],selectedBinding(selection,title,'discover'))
  if (verified.truncated || verified.controls.length !== selection.controls.length) throw Error('incomplete_selection')
  return {scope,controls:verified.controls as Control[]}
}
