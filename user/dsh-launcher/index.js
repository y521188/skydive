import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const executable = fileURLToPath(new URL('./runtime/skydive.exe', import.meta.url))
export const inject = ['connection', 'webServer']

export function apply(ctx) {
  ctx.connection.rpc.handle('/skydive-panel', async (method, payload, signal, peer) => {
    if (method !== 'show' || peer?.principal?.kind !== 'owner' || signal.aborted ||
        payload !== true || process.platform !== 'win32') {
      return { ok: false, error: { code: 'skydive/denied', message: '无法启动', details: {} } }
    }
    return new Promise(resolve => {
      const child = spawn(executable, [], { detached: true, stdio: 'ignore', windowsHide: false })
      child.once('error', () => resolve({
        ok: false, error: { code: 'skydive/missing', message: '请检查输入条安装包', details: {} }
      }))
      child.once('spawn', () => {
        child.unref()
        resolve({ ok: true, value: null })
      })
    })
  })
}
