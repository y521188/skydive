const { createRequire } = require('node:module')
const assert = require('node:assert/strict')

exports.name = 'offline'
exports.inject = ['llm']
exports.apply = ctx => {
  const { LlmAdapter } = createRequire(process.argv[1])('@deepseek-ai/dsh-llm')
  class Stream extends LlmAdapter {
    async * stream({ messages }) {
      const last = messages.at(-1)
      const done = last.role === 'tool'
      if (!done) {
        const id = 'call-1', name = 'skydive_search', args = JSON.stringify({query: 'Rust'})
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args.slice(0, 6) }
        await new Promise(resolve => setTimeout(resolve, 1200))
        yield { type: 'tool-call-delta', index: 0, id, argumentsDelta: args.slice(6) }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      } else {
        const result = last.content.filter(block => block.type === 'text').map(block => block.text).join('')
        assert.deepEqual(JSON.parse(result).titles, ['Rust 程序设计', 'Rust 异步编程'])
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
      }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
      yield { type: 'finish', reason: { kind: done ? 'stop' : 'tool-calls' } }
    }
  }
  ctx.llm.registerAdapter(['offline'], new Stream())
}
