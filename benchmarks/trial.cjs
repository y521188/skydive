// Test-only DSH plugin. Run in a fresh headless process per trial.
const { pathToFileURL } = require('node:url')
const { join } = require('node:path')
const { SearchPage, withPage } = require('../user/dsh-plugin/dist/page')
const { execute } = require('../user/dsh-plugin/dist/engine')
const { attachEdge } = require('../user/dsh-plugin/dist/edge')
const { searchTool } = require('../user/dsh-plugin/dist')
exports.name = 'search-trial'
exports.inject = ['tools']

exports.apply = (ctx, { scene, seed, mode, query, timing, prewarm }) => {
  const mark = timing ? require('../monitoring/trace.cjs').observe(ctx) : () => {}
  const host = prewarm ? attachEdge(ctx, true, mark) : undefined
  const url = pathToFileURL(join(__dirname, 'search.html'))
  url.searchParams.set('scene', scene)
  url.searchParams.set('seed', seed)
  const site = { url: url.href, open: '#open', input: 'input', submit: 'form button', results: 'ol li' }
  const metric = async page => {
    const snapshot = await page.evaluate(() => window.readTrial())
    process.stdout.write('TRIAL ' + JSON.stringify(snapshot) + '\n')
  }
  let resume, reply, started = false
  const controller = new AbortController()
  let signal, port
  const callers = new Set()
  const abort = () => { mark('abort'); controller.abort() }
  function release() {
    resume = undefined
    for (const caller of callers) caller.removeEventListener('abort', abort)
    callers.clear()
  }
  class MeasuredPage extends SearchPage {
    async perform(action, signal) {
      await super.perform(action, signal)
      mark(action)
      await metric(this.page)
      if (mode === 'step') {
        await new Promise((resolve, reject) => {
          signal.throwIfAborted()
          const cancel = () => reject(Error('stopped'))
          signal.addEventListener('abort', cancel, { once: true })
          resume = () => { signal.removeEventListener('abort', cancel); resolve() }
          reply.resolve('CONTINUE ' + action)
        })
      }
    }
    async read() {
      const titles = await super.read()
      mark('read')
      await metric(this.page)
      return titles
    }
  }
  ctx.tools.register({
    ...searchTool(site),
    description: 'Search the local catalog. On CONTINUE call again with identical query. Stop once titles arrive.',
    async execute(args, context) {
      if (args.query !== query || Object.keys(args).length !== 1 || (started && !resume) || signal?.aborted)
        throw Error('invalid_trial')
      if (context.signal.aborted) {
        abort()
        throw Error('stopped')
      }
      // A CONTINUE response suspends this same task. Retain all cancellation
      // sources until the browser has closed, including between tool calls.
      mark('tool')
      callers.add(context.signal)
      context.signal.addEventListener('abort', abort, { once: true })
      reply = Promise.withResolvers()
      if (!started) {
        started = true
        signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000), ...(host ? [host.signal] : [])])
        withPage(site, signal, page => {
          mark('page')
          port = new MeasuredPage(page, site, query)
          return execute(port, signal, mark)
        }, mark, host)
          .then(result => {
            mark('released')
            if (signal.aborted) throw Error('stopped')
            reply.resolve(JSON.stringify(result))
          })
          .catch(() => {
            const code = signal.aborted ? 'stopped' : 'trial_failed'
            reply.reject(Error(port?.dispatched ? 'submission_outcome_unknown: do not retry' : code))
          })
          .finally(release)
      } else {
        const next = resume
        resume = undefined
        next()
      }
      return reply.promise
    },
  })
}
