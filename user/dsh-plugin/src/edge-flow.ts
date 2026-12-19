import type { Page } from 'playwright-core'
import type { EdgeHost } from './edge'
import { withPage } from './page'
import { runFlow, type Command } from './flow'

// Keys are literal DOM ids (or AutomationIds for UIA), never model-supplied selectors.
export type Scope = {
  read: string[]
  set: string[]
  click: { key: string; check: string; equals: string }[]
}
export type EdgeFlow = Scope & { kind: 'edge'; url: string }

export function permits(scope: Scope, [op, key]: Command | [Command[0],string]) {
  if (op === 'click') {
    const rules = scope.click.filter(c => c.key === key)
    return rules.length === 1 && scope.read.includes(rules[0].check)
  }
  if (op === 'set') return scope.set.includes(key)
  return ['read','watch','wait'].includes(op) && scope.read.includes(key)
}

export async function observePage(page: Page, scope: EdgeFlow) {
  const { url, read, set, click } = scope
  return page.evaluateHandle(({ url, read, set, click }) => {
    const known = new Map<string, Element>()
    function find(id: string) {
      if (location.href !== url || !/^[a-zA-Z0-9_]+$/.test(id)) throw Error('wrong_target')
      const matches = document.querySelectorAll('[id="' + id + '"]')
      const element = matches[0]
      if (matches.length > 1 || (known.has(id) && known.get(id) !== element)) throw Error('stale_control')
      if (element) known.set(id, element)
      return element
    }
    const ids = [...read, ...set, ...click.map(c => c.key)]
    ids.forEach(find)
    const visible = (el: Element) => el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    function value(key: string) {
      const el = find(key)
      if (!visible(el)) return null
      if (el instanceof HTMLInputElement && !['text', 'search'].includes(el.type)) throw Error('private_input')
      const text = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value :
        el instanceof HTMLElement ? el.innerText : ''
      if (text.length > 2048) throw Error('oversize')
      return text
    }
    function write([op, key, text]: Command) {
      const el = find(key)
      if (!visible(el) || el.matches(':disabled') || el.closest('[inert]')) throw Error('unavailable')
      if (op === 'set' && (el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLInputElement && ['text', 'search'].includes(el.type))) && !el.readOnly) {
        el.value = text!
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return
      }
      if (op === 'click' && el instanceof HTMLButtonElement) {
        el.click()
        return
      }
      throw Error('unsupported_control')
    }
    return { value, write }
  }, { url, read, set, click })
}

export async function runPage(page: Page, scope: EdgeFlow, chunks: AsyncIterable<string>, signal: AbortSignal) {
  const controls = await observePage(page, scope)
  try {
    return await runFlow(chunks, async command => {
      if (!permits(scope, command)) throw Error('not_allowed')
      const [op, key, text] = command
      const effect = scope.click.find(c => c.key === key)
      const check = op === 'click' ? effect!.check : key
      const expected = op === 'click' ? effect!.equals : text
      if (op === 'click' || op === 'set') {
        signal.throwIfAborted()
        await controls.evaluate((c, args) => {
          if (args.command[0] === 'click' && c.value(args.check) === args.expected) throw Error('already_done')
          c.write(args.command)
        }, { command, check, expected })
      }
      signal.throwIfAborted()
      const result = await page.waitForFunction(({ c, check, expected, changed }) => {
        const v = c.value(check)
        const matches = changed ? v !== expected : expected === undefined || v === expected
        return v !== null && matches && { value: v }
      }, { c: controls, check, expected, changed: op === 'watch' }, { timeout: 4000, polling: 'raf' })
      try {
        const verified = await result.jsonValue()
        if (!verified) throw Error('readback_failed')
        return verified.value
      } finally { await result.dispose() }
    }, signal)
  } finally {
    await controls.dispose()
  }
}

export function edgeFlow(scope: EdgeFlow, chunks: AsyncIterable<string>, signal: AbortSignal, host?: EdgeHost) {
  return withPage({ url: scope.url, input: '', submit: '', results: '' }, signal,
    page => runPage(page, scope, chunks, signal), undefined, host)
}
