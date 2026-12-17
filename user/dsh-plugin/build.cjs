const { execFileSync } = require('node:child_process')
const { copyFileSync, readFileSync, writeFileSync, mkdirSync } = require('node:fs')
execFileSync('cargo', ['build', '--locked', '--release', '-p', 'skydive-exec'], { cwd: '../..', stdio: 'inherit' })
mkdirSync('dist', {recursive: true})
copyFileSync('../../target/release/skydive-exec.exe', 'dist/skydive-exec.exe')

// Generate the binding for this small, flat Rust contract. Unknown types fail the build.
const source = ['search', 'flow'].map(name => readFileSync('../../contracts/' + name + '.rs', 'utf8')).join('\n')
const version = Number(source.match(/pub const VERSION: u8 = (\d+);/)[1])
const types = { u8: 'number', u32: 'number', String: 'string' }
let declarations = 'export const VERSION: ' + version + '\n'
for (const [, name, body] of source.matchAll(/pub enum (\w+) \{([^}]+)\}/g)) {
  const values = body.split(',').map(v => v.trim()).filter(Boolean)
  types[name] = name
  declarations += 'export type ' + name + ' = ' + values.map(value =>
    JSON.stringify(value.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase())).join(' | ') + '\n'
}
for (const [, name, body] of source.matchAll(/pub struct (\w+) \{([^}]+)\}/g)) {
  declarations += 'export interface ' + name + ' {\n'
  for (const field of body.split(',').map(v => v.trim()).filter(Boolean)) {
    const [, key, type] = field.match(/^pub (\w+): (\w+)$/)
    if (!types[type]) throw Error('Unsupported contract type ' + type)
    declarations += '  ' + key + ': ' + types[type] + '\n'
  }
  declarations += '}\n'
}
writeFileSync('dist/protocol.d.ts', declarations)
writeFileSync('dist/protocol.js', 'exports.VERSION = ' + version + '\n')
copyFileSync('sample.html', 'dist/sample.html')
