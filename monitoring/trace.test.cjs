const assert = require('node:assert/strict')
const test = require('node:test')
const { EventEmitter } = require('node:events')
const { channel } = require('node:diagnostics_channel')
const { observe } = require('./trace.cjs')

test('one first chunk, no content or capture after disposal', () => {
  const ctx = new EventEmitter()
  ctx.effect = setup => { ctx.unload = setup() }
  const lines = []
  const mark = observe(ctx, line => lines.push(line))
  const request = { method: 'POST', path: 'private' }
  channel('undici:request:create').publish({ request })
  channel('undici:request:headers').publish({ request })
  for (const type of ['start', 'chunk', 'chunk', 'end']) {
    ctx.emit('agent/assistant-stream', { frame: { type, chunk: { type: 'text-delta', text: 'private' } } })
  }
  mark('private')
  mark('rust_reply', 'private')
  ctx.unload()
  mark('tool')
  channel('undici:request:create').publish({ request })
  assert.deepEqual(lines.map(line => line.split(' ')[1]),
    ['plugin', 'http_post', 'headers', 'attempt', 'first_chunk', 'first_output', 'settled', 'rust_reply'])
  assert.doesNotMatch(lines.join(''), /private/)
})

test('unavailable diagnostic sink cannot block dispatch', () => {
  const ctx = new EventEmitter()
  ctx.effect = setup => { ctx.unload = setup() }
  const mark = observe(ctx, () => { throw Error('closed') })
  assert.doesNotThrow(() => mark('tool'))
  ctx.unload()
})
