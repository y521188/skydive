// One opt-in headless diagnostic process owns one timeline. Never serialize a
// frame, request, URL, error, tool argument or host-provided identifier.
const { channel } = require('node:diagnostics_channel')
const { performance } = require('node:perf_hooks')
const stages = new Set(('plugin attempt first_chunk first_output settled ' +
  'http_get http_post headers sent tool page expand fill submit read released abort ' +
  'edge_start edge_ready context_ready rust_start rust_reply').split(' '))

function observe(ctx, output = line => process.stdout.write(line)) {
  if (!ctx.effect) return () => {}
  const origin = performance.now()
  let count = 0, active = true, next = 0, first = false, content = false
  const stop = []
  function mark(stage, id = 0) {
    if (!active || count >= 160 || !stages.has(stage)) return
    const ms = (performance.now() - origin).toFixed(3)
    const number = Number.isSafeInteger(id) && id >= 0 ? id : 0
    count++
    try { output('TIMING ' + stage + ' ' + ms + ' ' + number + '\n') } catch {}
  }
  mark('plugin')
  function listen(name, callback) {
    const bus = channel('undici:' + name)
    bus.subscribe(callback)
    stop.push(() => bus.unsubscribe(callback))
  }
  const ids = new WeakMap()
  listen('request:create', ({ request }) => {
    if (!request || !['POST', 'GET'].includes(request.method)) return
    ids.set(request, ++next)
    mark(request.method === 'GET' ? 'http_get' : 'http_post', next)
  })
  for (const [name, label] of [['request:bodySent', 'sent'], ['request:headers', 'headers']]) {
    listen(name, ({ request }) => {
      const id = ids.get(request)
      if (id) mark(label, id)
    })
  }
  ctx.on('agent/assistant-stream', ({ frame }) => {
    if (frame.type === 'start') {
      first = content = false
      mark('attempt')
    } else if (frame.type === 'chunk') {
      if (!first) mark('first_chunk')
      first = true
      if (!content && ['text-delta', 'tool-call-start', 'tool-call-delta'].includes(frame.chunk?.type)) {
        content = true
        mark('first_output')
      }
    } else if (frame.type === 'end') mark('settled')
  })
  ctx.effect(() => () => {
    active = false
    for (const unregister of stop) unregister()
  })
  return mark
}
module.exports = { observe }
