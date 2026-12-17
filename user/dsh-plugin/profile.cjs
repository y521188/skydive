// Print a temporary patch for a dedicated, signed-in DSH headless session.
// This command does not start DSH or read credentials.
const { join } = require('node:path')
const entry = join(__dirname, 'dist', 'index.js').replaceAll('\\', '/')
const patch = [
  ...['credentials', 'authorization', 'deepseek-account'].map(id => ({ id, disabled: false })),
  { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model',
    config: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'low' } },
  { insert: [{ id: 'skydive-search', name: entry }] },
]
const flags = process.argv.slice(2)
if (flags.some(f => !['--resident', '--local-first', '--prewarm'].includes(f))) throw Error('invalid_profile_option')
const localFirst = flags.includes('--local-first')
const resident = localFirst || flags.includes('--resident')
const prewarm = flags.includes('--prewarm')
if (prewarm && !resident) throw Error('prewarm_requires_resident')
if (resident) {
  patch.pop()
  patch.push({ id: 'headless-runner', disabled: true }, { id: 'session-title-llm', disabled: true },
    { insert: [{ id: 'skydive-resident', name: join(__dirname, 'dist', 'resident.js').replaceAll('\\', '/'),
      config: prewarm ? { localFirst, prewarm } : { localFirst } }] })
}
process.stdout.write(JSON.stringify(patch).replace(/[^\x20-\x7e]/g,
  c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n')
