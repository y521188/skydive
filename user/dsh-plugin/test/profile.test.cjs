const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const profile = require.resolve('../profile.cjs')

function config(...flags) {
  const patch = JSON.parse(execFileSync(process.execPath, [profile, ...flags], { stdio: 'pipe' }))
  return patch.at(-1).insert[0].config
}

test('Edge prewarm requires explicit opt-in in a resident profile', () => {
  assert.equal(config(), undefined)
  assert.throws(() => config('--prewarm'), /prewarm_requires_resident/)
  for (const mode of ['--resident', '--local-first']) {
    const localFirst = mode === '--local-first'
    assert.deepEqual(config(mode), { localFirst })
    assert.deepEqual(config(mode, '--prewarm'), { localFirst, prewarm: true })
  }
})
