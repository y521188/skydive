// Run with an explicit path to the desktop executable. No account or model.
const { spawn, execFileSync } = require('node:child_process')
const { createInterface } = require('node:readline')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { dirname, join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')

async function smoke() {
  const exe = resolve(process.argv[2])
  const loader = join(dirname(exe), 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')
  const home = mkdtempSync(join(tmpdir(), 'skydive-host-'))
  const profile = join(__dirname, '..', 'profile.cjs')
  const model = process.argv[3] === '--idle-model'
  const options = model ? ['--prewarm'] : []
  const patch = JSON.parse(execFileSync(process.execPath, [profile, '--local-first', ...options]))
    .filter(p => p.insert || p.disabled === true)
  patch.push({ id: 'agent-default-model', config: { provider: 'offline', model: 'offline' } },
    { insert: [{id: 'offline', name: join(__dirname, model ? 'stream.cjs' : 'offline.cjs').replaceAll('\\', '/')}] })
  const file = join(home, 'offline.yml')
  writeFileSync(file, JSON.stringify(patch))
  const proc = spawn(exe, ['--expose-internals', loader, 'headless', '--patch', file, '--permission-mode', 'read-only', '-'], {
    cwd: home, windowsHide: true, env: { ...process.env, DSH_HOME: home, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const exit = new Promise((resolve, reject) => { proc.once('error', reject); proc.once('exit', resolve) })
  const timer = setTimeout(() => proc.kill(), 45000)
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  const read = async () => JSON.parse((await lines.next()).value)
  try {
    assert.equal((await read()).type, 'ready')
    if (model) {
      await new Promise(resolve => setTimeout(resolve, 16000))
      const start = performance.now()
      proc.stdin.write('模型：搜索 Rust\n')
      assert.deepEqual(await read(), {type: 'answer', text: 'ok'})
      const elapsed = Math.round(performance.now() - start)
      proc.stdin.write('/quit\n')
      assert.equal(await exit, 0)
      console.log('PASS: idle model search and shutdown, reply in %d ms', elapsed)
      return
    }
    for (const [line, titles] of [
      ['搜索 Rust', 'Rust 程序设计\nRust 异步编程'],
      ['搜索 Python', null], // denied by the installed DSH guard
      ['不要搜索 Rust', null],
      ['搜索 刚才那个', null],
      ['搜索「Flutter」', 'Flutter 应用'],
      ['帮我搜一下“Rust”，返回前1本书', 'Rust 程序设计'],
      ['请搜一搜 "Python"', null],
      ['搜一下“Rust”再打开第一项', null],
    ]) {
      proc.stdin.write(line + '\n')
      const response = await read()
      if (titles === null) assert.deepEqual(response, {type: 'rejected', search: 'rejected'})
      else assert.deepEqual(response, {type: 'answer', text: titles})
    }
    proc.stdin.write('/quit\n')
    assert.equal(await exit, 0)
    console.log('PASS: three local searches, host denials, ambiguous lines and shutdown')
  } finally {
    clearTimeout(timer)
    if (proc.exitCode === null) proc.kill()
  }
}
smoke().catch(e => { console.error(e); process.exitCode = 1 })
