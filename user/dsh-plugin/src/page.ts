import { chromium, type JSHandle, type Page } from 'playwright-core'
import type { Action, SearchPort, State } from './engine'

export interface Site {
  url: string
  open?: string
  input: string
  submit: string
  results: string
}

export async function withPage<T>(site: Site, signal: AbortSignal, run: (page: Page) => Promise<T>,
  mark?: (event: string) => void) {
  const url = new URL(site.url)
  if (url.protocol !== 'file:' || url.host || !/^\/[a-z]:\/.*\.html$/i.test(url.pathname))
    throw Error('invalid_site')
  signal.throwIfAborted()
  mark?.('edge_start')
  const browser = await chromium.launch({ channel: 'msedge', timeout: 10000 })
  mark?.('edge_ready')
  const close = () => { void browser.close().catch(() => {}) }
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const context = await browser.newContext({
      serviceWorkers: 'block', acceptDownloads: false, offline: true,
    })
    await context.route('**/*', route =>
      route.request().url() === site.url ? route.continue() : route.abort())
    const page = await context.newPage()
    mark?.('context_ready')
    page.setDefaultTimeout(4000)
    await page.goto(site.url, { waitUntil: 'domcontentloaded' })
    if (page.url() !== site.url) throw Error('unexpected_target')
    return await run(page)
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close()
  }
}

interface Controls {
  input: HTMLInputElement | null
  button: Element | null
  value: string | undefined
}

export class SearchPage implements SearchPort {
  private state?: State
  private controls?: JSHandle<Controls>
  private filled?: JSHandle<Controls>
  dispatched = false

  constructor(private page: Page, private site: Site, private query: string) {
    if (!query.trim() || query.length > 128) throw Error('invalid_query')
  }

  async observe(): Promise<State> {
    const { page, site } = this
    if (page.url() !== site.url) throw Error('target_changed')
    if (this.dispatched) {
      await page.locator(site.results).first().waitFor()
      return this.state = 'results'
    }
    const input = page.locator(site.input)
    const closed = !!site.open && !await input.isVisible() && await page.locator(site.open).isVisible()
    if (!closed) await input.waitFor()
    this.controls = await page.evaluateHandle(({ site, closed, filled }) => {
      const input = document.querySelector<HTMLInputElement>(site.input)
      if (filled && input !== filled.input) throw Error('target_changed')
      const button = document.querySelector(closed ? site.open! : site.submit)
      return { input, button, value: input?.value }
    }, { site, closed, filled: this.filled })
    if (closed) return this.state = 'closed'
    const filled = await this.controls.evaluate((c, query) => c.value === query, this.query)
    return this.state = filled ? 'filled' : 'ready'
  }

  async perform(action: Action, signal: AbortSignal) {
    const { controls, site, query } = this
    if (!controls || this.dispatched || this.state !== { expand: 'closed', fill: 'ready', submit: 'filled' }[action])
      throw Error('invalid_action')
    signal.throwIfAborted()
    if (this.page.url() !== site.url) throw Error('target_changed')
    this.state = undefined
    if (action === 'fill') this.filled = controls
    if (action === 'submit') this.dispatched = true
    // No auto-retry or asynchronous gap between DOM checks and the action.
    const ok = await controls.evaluate(({ input, button, value }, { action, site, query }) => {
      const selector = action === 'expand' ? site.open! : action === 'fill' ? site.input : site.submit
      const node = action === 'fill' ? input : button
      if (location.href !== site.url || !(node instanceof HTMLElement) || !node.checkVisibility() ||
          node.matches(':disabled') || document.querySelectorAll(selector).length !== 1 ||
          document.querySelector(selector) !== node) return false
      if (action === 'expand') {
        if (document.querySelector(site.input)?.checkVisibility()) return false
      } else {
        if (!(input instanceof HTMLInputElement) || input.readOnly || input.disabled ||
            !input.checkVisibility() || document.querySelector(site.input) !== input ||
            input.value !== value || document.querySelector(site.results)) return false
        if (action === 'fill') {
          input.value = query
          input.dispatchEvent(new Event('input', { bubbles: true }))
          return true
        }
        if (input.value !== query) return false
      }
      node.click()
      return true
    }, { action, site, query })
    if (!ok) {
      this.dispatched = false
      throw Error('target_changed')
    }
  }

  async read() {
    if (this.state !== 'results' || !this.dispatched || !this.controls) throw Error('missing_result')
    const rows = await this.controls.evaluate((_, site) => {
      if (location.href !== site.url) return null
      return Array.from(document.querySelectorAll(site.results)).slice(0, 20)
        .map(n => (n.textContent || '').trim().slice(0, 256))
    }, this.site)
    if (!rows) throw Error('target_changed')
    if (!rows.length || rows.some(row => !row)) throw Error('empty_result')
    return rows
  }
}
