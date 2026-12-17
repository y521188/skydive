const assert = require('node:assert/strict')
const { apply } = require('./trial.cjs')

async function check(scene, mode, seed) {
  let tool
  const query = '王菲'
  apply({ tools: { register(t) { tool = t } } }, { scene, mode, seed, query })
  const ctx = { signal: AbortSignal.timeout(22000) }
  const expected = [...(scene === 'delayed' ? ['expand'] : []), 'fill', 'submit']
  if (mode === 'step') {
    for (const action of expected)
      assert.equal(await tool.execute({ query }, ctx), 'CONTINUE ' + action)
  }
  const result = JSON.parse(await tool.execute({ query }, ctx))
  assert.deepEqual(result, { actions: expected, titles: ['红豆', '如愿'] })
  await assert.rejects(tool.execute({ query }, ctx), /invalid_trial/)
}

async function run() {
  for (const scene of ['visible', 'delayed']) {
    for (const seed of [0, 1, 2]) {
      for (const mode of seed % 2 ? ['batch', 'step'] : ['step', 'batch']) {
        await check(scene, mode, seed)
        console.log('PASS', scene, mode, seed)
      }
    }
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
