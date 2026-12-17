const { createRequire } = require('node:module')
const assert = require('node:assert/strict')
exports.name = 'offline'
exports.inject = ['llm']
exports.apply = ctx => {
  const { LlmAdapter } = createRequire(process.argv[1])('@deepseek-ai/dsh-llm')
  class Offline extends LlmAdapter {
    async * stream({messages,tools}) {
      const last = messages.at(-1)
      const done = last.role === 'tool'
      if (!done) {
        const name = 'skydive_flow', id = 'flow-one'
        assert.ok(tools.some(t => t.name === name))
        const plan = '["set","topic","A42"]\n["click","save"]\n["read","result"]'
        const args = JSON.stringify({plan})
        yield { type:'block-start', index:0, blockType:'tool-call' }
        yield { type:'tool-call-delta', index:0, id, name, argumentsDelta:args }
        yield { type:'block-end', index:0, block:{ type:'tool-call', id, name, arguments:args } }
      } else {
        const value = last.content.filter(c=>c.type==='text').map(c=>c.text).join('')
        assert.deepEqual(JSON.parse(value).steps.map(s=>s.value), ['A42','saved','record-A42'])
        const text = 'verified-A42'
        yield { type:'block-start', index:0, blockType:'text' }
        yield { type:'text-delta', index:0, text }
        yield { type:'block-end', index:0, block:{ type:'text', text } }
      }
      yield { type:'usage', usage:{inputTokens:10,outputTokens:5} }
      yield { type:'finish', reason:{kind:done?'stop':'tool-calls'} }
    }
  }
  ctx.llm.registerAdapter(['offline'], new Offline())
}
