import type { JSHandle, Page } from 'playwright-core'
import { EdgeHost } from './edge'
import type { Action, SearchPort, State } from './engine'

export interface Site {
  url: string
  open?: string
  input: string
  submit: string
  results: string
}

export async function withPage<T>(site: Site, signal: AbortSignal, run: (page: Page) => Promise<T>,
  mark?: (event: string) => void, shared?: EdgeHost) {
  const url = new URL(site.url)
  if (url.protocol !== 'file:' || url.host || !/^\/[a-z]:\/.*\.html$/i.test(url.pathname))
    throw Error('invalid_site')
  const host = shared ?? new EdgeHost()
  try {
    return await host.use(signal, async browser => {
      const context = await browser.newContext({
        serviceWorkers: 'block', acceptDownloads: false, offline: true,
      })
      try {
        await context.route('**/*', route =>
          route.request().url() === site.url ? route.continue() : route.abort())
        const page = await context.newPage()
        mark?.('context_ready')
        page.setDefaultTimeout(4000)
        await page.goto(site.url, { waitUntil: 'domcontentloaded' })
        signal.throwIfAborted()
        host.signal.throwIfAborted()
        if (page.url() !== site.url) throw Error('unexpected_target')
        return await run(page)
      } finally {
        await context.close()
      }
    }, mark)
  } finally {
    if (!shared) await host.dispose()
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

  // Poll once per render frame. Locator retries back off past the instant
  // delayed controls become usable. Never dispatch from this observation.
  private async visible(selector: string, unique: boolean) {
    const result = await this.page.waitForFunction(({ selector, url, unique }) => {
      if (location.href !== url) return 'target_changed'
      const nodes = document.querySelectorAll(selector)
      if (unique && nodes.length > 1) return 'ambiguous_target'
      const node = nodes[0]
      if (!node?.checkVisibility({ visibilityProperty: true })) return false
      const rect = node.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && 'ready'
    }, { selector, url: this.site.url, unique }, { polling: 'raf', timeout: 4000 })
    try {
      const status = await result.jsonValue()
      if (status !== 'ready') throw Error(String(status))
    } finally {
      await result.dispose()
    }
  }

  async observe(): Promise<State> {
    const { page, site } = this
    if (page.url() !== site.url) throw Error('target_changed')
    if (this.dispatched) {
      await this.visible(site.results, false)
      return this.state = 'results'
    }
    const input = page.locator(site.input)
    const closed = !this.controls && !!site.open && !await input.isVisible() && await page.locator(site.open).isVisible()
    if (!closed) await this.visible(site.input, true)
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
