import { openWindow, windowsFlow, type WindowsFlow, type WindowStandby } from './windows-flow'
import { runFlow, type Command } from './flow'
import { permits } from './edge-flow'

type Expected = string | { prefix: string; digits: number }
export type Group = {
  kind: 'group'
  windows: Record<string, WindowsFlow>
  transfers: [source: string, destination: string, expected: Expected][]
}

function validRule(expected: Expected, readable: boolean) {
  if (typeof expected === 'string') return expected.length > 0 && Buffer.byteLength(expected) <= 2048 &&
    !/[\p{Cc}\p{Cs}]/u.test(expected)
  return readable && expected !== null && typeof expected === 'object' &&
    Object.keys(expected).sort().join(',') === 'digits,prefix' &&
    typeof expected.prefix === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(expected.prefix) &&
    Number.isInteger(expected.digits) && expected.digits >= 1 && expected.digits <= 32
}

function matches(expected: Expected, value: string) {
  if (typeof expected === 'string') return value === expected
  return value.startsWith(expected.prefix) && value.length === expected.prefix.length + expected.digits &&
    /^[0-9]+$/.test(value.slice(expected.prefix.length))
}

function transferRules(config: Group, read: string[], set: string[]) {
  const rules = structuredClone(config.transfers)
  if (!Array.isArray(rules)) throw Error('invalid_transfer')
  const pairs = new Set<string>()
  for (const rule of rules) {
    if (!Array.isArray(rule) || rule.length !== 3) throw Error('invalid_transfer')
    const [from,to,expected] = rule
    if (!read.includes(from) || !set.includes(to) || aliasOf(from) === aliasOf(to) ||
        !validRule(expected,read.includes(to))) throw Error('invalid_transfer')
    const pair = from + ':' + to
    if (pairs.has(pair)) throw Error('invalid_transfer')
    pairs.add(pair)
  }
  return rules
}

export function routes(config: Group, validate: (scope: WindowsFlow) => unknown, standby?: WindowStandby) {
  const entries = Object.entries(structuredClone(config.windows))
  if (entries.length < 2 || entries.length > 8) throw Error('invalid_group')
  const titles = new Set<string>()
  const read: string[] = [], set: string[] = []
  const click: WindowsFlow['click'] = []
  for (const [alias, scope] of entries) {
    validate(scope)
    if (!/^[A-Za-z]{1,12}$/.test(alias) || scope.kind !== 'windows' || scope.actions !== undefined ||
        scope.region!==undefined || !(scope.executable || scope.selection) ||
        titles.has(scope.title.toUpperCase())) throw Error('invalid_window')
    titles.add(scope.title.toUpperCase())
    const qualify = (key: string) => {
      const name = alias + '_' + key
      if (name.length > 48) throw Error('invalid_key')
      return name
    }
    read.push(...scope.read.map(qualify))
    set.push(...scope.set.map(qualify))
    click.push(...scope.click.map(c => ({...c, key:qualify(c.key), check:qualify(c.check)})))
  }
  const transfers = transferRules(config,read,set)
  const windows = new Map(entries)
  const discovery = (text: string) => text.startsWith('DISCOVER ') && windows.has(text.slice(9))
  return {
    kind:'group' as const, read, set, click, discovery,
    help:' Use DISCOVER alias alone for metadata. Aliases ' + JSON.stringify([...windows.keys()]) +
      '. For set, value MUST be a source key read earlier in this plan. Allowed [source,destination] ' +
      JSON.stringify(transfers.map(([from,to]) => [from,to])) +
      '. The observed value must satisfy the host rule. Read again to refresh before writing.' +
      (transfers.some(r=>typeof r[2] !== 'string') ?
        ' Format-limited fields must be empty and filled in this plan before clicking in that window.' : ''),
    async run(text: string, chunks: AsyncIterable<string>, signal: AbortSignal, checkWrite: () => void) {
      if (discovery(text)) return windowsFlow(windows.get(text.slice(9))!, null, signal, undefined, standby)
      return execute(windows, transfers, chunks, signal, checkWrite, standby)
    },
  }
}

const aliasOf = (key: string) => key.split('_')[0]
const local = (key: string) => key.slice(key.indexOf('_') + 1)

async function execute(windows: Map<string, WindowsFlow>, transfers: Group['transfers'],
                       chunks: AsyncIterable<string>, signal: AbortSignal, checkWrite: () => void,
                       standby?: WindowStandby) {
  const sessions = new Map<string, ReturnType<typeof openWindow>>()
  const observed = new Map<string, string>()
  const dynamic = new Set(transfers.filter(r=>typeof r[2] !== 'string').map(r=>r[1]))
  const filled = new Set<string>()
  const validate = ([op,key,arg]: Command) => {
    if (op === 'click') {
      for (const field of dynamic) {
        if (aliasOf(key) === aliasOf(field) && !filled.has(field)) throw Error('missing_transfer')
      }
    }
    if (op !== 'set') return
    const value = observed.get(arg)
    if (value === undefined || !transfers.some(([from,to,rule]) => from === arg && to === key && matches(rule,value)))
      throw Error('invalid_transfer')
  }
  // A later read must not change the snapshot associated with an earlier set.
  const copied = new Map<string, { from: string; value: string }[]>()
  const session = (key: string, op: Command[0]) => {
    const alias = aliasOf(key)
    const scope = windows.get(alias)
    if (!key.includes('_') || !scope) throw Error('invalid_route')
    // Reject before binding a window or taking the one-shot standby. The
    // adapter still checks the actual localized command on every send.
    if (!permits(scope, [op,local(key)])) throw Error('not_allowed')
    if (!sessions.has(alias)) sessions.set(alias, openWindow(scope, signal, false, checkWrite, standby))
    return sessions.get(alias)!
  }
  try {
    return await runFlow(chunks, async ([op,key,arg]) => {
      const dest = session(key,op)
      if (op === 'set') {
        const value = observed.get(arg)!
        if (dynamic.has(key) && await dest.send(['read',local(key)]) !== '') throw Error('nonempty_destination')
        const written = await dest.send(['set',local(key),value], async () => {
          if (await session(arg,'read').send(['read',local(arg)]) !== value) throw Error('stale_source')
        })
        const alias = aliasOf(key)
        const inputs = copied.get(alias) ?? []
        inputs.push({from:arg,value})
        copied.set(alias,inputs)
        filled.add(key)
        return written
      }
      const inputs = copied.get(aliasOf(key))
      if (op === 'click' && inputs) {
        return dest.send(['click',local(key)], async () => {
          // Check permission before refreshing remote data. The adapter
          // checks again after the awaits, just before committing the click.
          checkWrite()
          for (const {from,value} of inputs) {
            if (await session(from,'read').send(['read',local(from)]) !== value) throw Error('stale_source')
          }
        })
      }
      if (op !== 'read' && op !== 'click' && op !== 'wait' && op !== 'watch') throw Error('invalid_route')
      const command: Command = op === 'read' || op === 'click' ? [op,local(key)] : [op,local(key),arg!]
      const value = await dest.send(command)
      if (op !== 'click') observed.set(key,value)
      return value
    }, signal, validate)
  } finally {
    for (const window of sessions.values()) window.close()
  }
}
