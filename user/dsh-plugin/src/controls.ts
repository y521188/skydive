import type { Page, JSHandle } from 'playwright-core'
import type { Site } from './page'

export type SearchTarget = Site | { url: string; discover: true }

// Only the host may opt into discovery. Never mix guessed controls with
// explicit selectors or change the configured document.
export function resolveSite(target: SearchTarget): Site {
  if (!target.discover) return target as Site
  if (Object.keys(target).some(key => key !== 'url' && key !== 'discover'))
    throw Error('invalid_site')
  return {
    url: target.url, discover: true,
    input: 'form input[type="search"], form input[role="searchbox"]',
    submit: 'form button:is([type="submit"], :not([type])), form input[type="submit"]',
    open: 'button[type="button"][aria-controls][aria-expanded="false"]',
    results: ':is(ol, ul, [role="list"]) > :is(li, [role="listitem"])',
  }
}

export interface Controls {
  input: HTMLInputElement | null
  button: Element | null
  value: string | undefined
  valid: () => boolean
  list: Element | null
  form: HTMLFormElement | null
  submit: Element | null
}

// Keep the guard and element identities in the same document as the action.
export async function inspect(page: Page, site: Site, closed: boolean, previous?: JSHandle<Controls>) {
  return page.evaluateHandle(({ site, closed, previous }) => {
    const input = document.querySelector<HTMLInputElement>(site.input)
    const submit = document.querySelector(site.submit)
    const button = closed ? document.querySelector(site.open!) : submit
    const value = input?.value
    const form = input?.form ?? null
    const listSelector = 'ol, ul, [role="list"]'
    const list = site.discover ? document.querySelector(listSelector) : null
    const labelled = (el: Element, pattern: RegExp) => {
      if (el.hasAttribute('aria-labelledby')) return false
      const labels = [el.getAttribute('aria-label'),
        el instanceof HTMLInputElement ? el.value : el.textContent].filter(s => s?.trim())
      return labels.length > 0 && labels.every(s => pattern.test(s!.trim()))
    }
    const unique = (selector: string, node: Element) =>
      document.querySelectorAll(selector).length === 1 && document.querySelector(selector) === node
    const valid = () => {
      if (!site.discover) return true
      if (!input || !form || !submit || !list || !button || !list.isConnected ||
          input.readOnly || input.disabled || input.hasAttribute('form') || submit.hasAttribute('form') ||
          document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]') ||
          !unique(site.input, input) || !unique(site.submit, submit) || !unique(listSelector, list) ||
          !['search', 'text'].includes(input.type) || input.form !== form || input.closest('form') !== form ||
          // form.elements omits image submitters, even when associated by form=id.
          Array.from(document.querySelectorAll<HTMLInputElement>('input[type="image"]')).some(n => n.form === form) ||
          form.hasAttribute('action') || form.method !== 'get' || form.elements.length !== 2 ||
          !(submit instanceof HTMLButtonElement || submit instanceof HTMLInputElement) ||
          submit.type !== 'submit' || submit.form !== form || submit.closest('form') !== form ||
          submit.matches('[formaction], [formmethod], [formtarget], :disabled') || form.hasAttribute('target') ||
          !labelled(submit, /^(搜索|查找|查询|search|find)$/i) ||
          [button, submit, input].some(el => el.closest('[inert], [aria-disabled="true"]'))) return false
      if (closed) {
        const id = button.getAttribute('aria-controls')
        if (!(button instanceof HTMLButtonElement) || button.type !== 'button' || !id ||
            document.querySelectorAll('#' + CSS.escape(id)).length !== 1 ||
            !document.getElementById(id)?.contains(input) ||
            !labelled(button, /^(展开搜索|打开搜索|open search|show search)$/i)) return false
      }
      return true
    }
    if (previous && (previous.input !== input || (site.discover &&
        (previous.form !== form || previous.submit !== submit || previous.list !== list))))
      throw Error('target_changed')
    return { input, button, value, valid, form, submit, list }
  }, { site, closed, previous })
}
