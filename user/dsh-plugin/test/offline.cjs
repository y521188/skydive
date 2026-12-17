const { createRequire } = require('node:module')
exports.name = 'offline'
exports.inject = ['llm', 'tools']
exports.apply = ctx => {
  const { LlmAdapter } = createRequire(process.argv[1])('@deepseek-ai/dsh-llm')
  class Offline extends LlmAdapter {
    async * stream() { throw Error('unexpected model request') }
  }
  ctx.llm.registerAdapter(['offline'], new Offline())
  ctx.tools.guard(exec => exec.name === 'skydive_search' && exec.arguments.query === 'Python'
    ? 'denied by offline fixture' : undefined)
}
