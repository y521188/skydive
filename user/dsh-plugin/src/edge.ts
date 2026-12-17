import type { Browser } from 'playwright-core'

type Mark = (name: string) => void
type Slot = Promise<Browser | undefined>

// A checked-out browser is exclusive. Cancellation can kill its entire process
// without interrupting a concurrent task. Retain at most one idle process.
export class EdgeHost {
  private spare?: Slot
  private timer?: NodeJS.Timeout
  private disposed = false
  private closing = new AbortController()
  get signal() { return this.closing.signal }
  private owned = new Set<Slot>()

  constructor(private idleMs = 15000) {}

  private start(mark?: Mark): Slot {
    try { mark?.('edge_start') } catch {}
    // Registration and rejected requests should not initialize Playwright.
    const { chromium } = require('playwright-core') as typeof import('playwright-core')
    const slot = chromium.launch({ channel: 'msedge', timeout: 10000 }).then(browser => {
      browser.once('disconnected', () => {
        if (this.spare === slot) this.take()
        this.owned.delete(slot)
      })
      try { mark?.('edge_ready') } catch {}
      return browser
    }, () => {
      this.owned.delete(slot)
      return undefined
    })
    this.owned.add(slot)
    return slot
  }

  private take() {
    clearTimeout(this.timer)
    const slot = this.spare
    this.spare = undefined
    return slot
  }

  private async close(slot: Slot, waitForExit = true) {
    const browser = await slot
    if (!browser) return
    if (waitForExit || !browser.isConnected()) {
      await browser.close()
    } else {
      // A one-shot context is already closed. Playwright can keep waiting
      // for the OS process after the browser connection is gone.
      let done!: () => void
      const disconnected = new Promise<void>(resolve => { done = resolve })
      browser.once('disconnected', done)
      try {
        await Promise.race([browser.close(), disconnected])
      } finally {
        browser.off('disconnected', done)
      }
    }
    this.owned.delete(slot)
  }

  private retain(slot: Slot) {
    this.spare = slot
    this.timer = setTimeout(() => {
      if (this.spare === slot) {
        this.take()
        void this.close(slot).catch(() => {})
      }
    }, this.idleMs).unref()
  }

  prewarm(mark?: Mark) {
    if (this.disposed) return
    if (this.spare) {
      this.timer?.refresh()
      return
    }
    const slot = this.start(mark)
    this.retain(slot)
    void slot.then(browser => {
      if (!browser && this.spare === slot) this.take()
    })
  }

  async use<T>(signal: AbortSignal, run: (browser: Browser) => Promise<T>, mark?: Mark) {
    signal.throwIfAborted()
    if (this.disposed) throw Error('host_closed')
    const slot = this.take() ?? this.start(mark)
    const browser = await slot
    if (!browser) throw Error('edge_unavailable')
    const cancel = () => { void browser.close().catch(() => {}) }
    signal.addEventListener('abort', cancel, { once: true })
    let reuse = false
    try {
      signal.throwIfAborted()
      if (this.disposed) throw Error('host_closed')
      const result = await run(browser)
      signal.throwIfAborted()
      if (this.disposed) throw Error('host_closed')
      reuse = browser.isConnected() && !browser.contexts().length && !this.spare
      return result
    } finally {
      signal.removeEventListener('abort', cancel)
      if (reuse) this.retain(slot)
      else await this.close(slot)
    }
  }

  async dispose({ waitForExit = true } = {}) {
    this.disposed = true
    this.closing.abort()
    this.take()
    await Promise.all([...this.owned].map(slot => this.close(slot, waitForExit)))
  }
}

export function attachEdge(ctx: { effect?: (setup: () => () => Promise<void>) => unknown },
                           prewarm = false, mark?: Mark) {
  if (!ctx.effect) return
  const host = new EdgeHost()
  ctx.effect(() => () => host.dispose())
  if (prewarm) host.prewarm(mark)
  return host
}
