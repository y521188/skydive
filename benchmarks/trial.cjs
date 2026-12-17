// Test-only DSH plugin. Run in a fresh headless process per trial.
const { pathToFileURL } = require('node:url')
const { join } = require('node:path')
const { SearchPage, withPage } = require('../user/dsh-plugin/dist/page')
const { execute } = require('../user/dsh-plugin/dist/engine')
const { searchTool } = require('../user/dsh-plugin/dist')
exports.name = 'search-trial'
exports.inject = ['tools']

exports.apply = (ctx, { scene, seed, mode, query }) => {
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
  const abort = () => controller.abort()
  function release() {
    resume = undefined
    for (const caller of callers) caller.removeEventListener('abort', abort)
    callers.clear()
  }
  class MeasuredPage extends SearchPage {
    async perform(action, signal) {
      await super.perform(action, signal)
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
      callers.add(context.signal)
      context.signal.addEventListener('abort', abort, { once: true })
      reply = Promise.withResolvers()
      if (!started) {
        started = true
        signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)])
        withPage(site, signal, page => {
          port = new MeasuredPage(page, site, query)
          return execute(port, signal)
        })
          .then(result => {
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
