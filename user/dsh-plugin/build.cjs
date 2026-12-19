const { execFileSync } = require('node:child_process')
const { copyFileSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } = require('node:fs')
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
copyFileSync('flow.html', 'dist/flow.html')
const { join } = require('node:path')
const framework = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319')
execFileSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize+', '/out:dist/skydive-stop.exe',
  join(__dirname, '../../execution/windows/StopKey.cs'),
], { stdio: 'inherit', windowsHide: true })
execFileSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize+', '/out:dist/skydive-uia.exe', '/r:System.Web.Extensions.dll',
  ...ocrReferences(),
  ...['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map(name =>
    '/r:' + join(framework, 'WPF', name + '.dll')),
  join(__dirname, '../../execution/windows/Uia.cs'),
  join(__dirname, '../../execution/windows/Selection.cs'),
  join(__dirname, '../../execution/windows/Actions.cs'),
], { stdio: 'inherit', windowsHide: true })

// Test fixture only. Keep it outside the published dist directory.
mkdirSync('build', { recursive: true })
function ocrReferences() {
  const root = join(process.env['ProgramFiles(x86)'], 'Windows Kits/10/UnionMetadata')
  const sdk = existsSync(root) && readdirSync(root).filter(s=>/^10\.0\.\d+\.0$/.test(s))
    .sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).map(s=>join(root,s,'Windows.winmd')).find(p=>existsSync(p))
  if (!sdk) {
    console.warn('Windows 10 SDK missing: building without region OCR')
    return []
  }
  return ['/define:REGION_OCR', '/r:System.Drawing.dll', '/r:System.Runtime.dll',
    '/r:System.Runtime.WindowsRuntime.dll','/r:'+sdk,join(__dirname,'../../execution/windows/Region.cs')]
}
execFileSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize+', '/out:build/printed.exe','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
  join(__dirname, 'test/Printed.cs'),
], { stdio: 'inherit', windowsHide: true })
execFileSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize+', '/out:build/skydive-test-window.exe', '/r:System.Xaml.dll',
  ...['PresentationCore', 'PresentationFramework', 'WindowsBase'].map(name =>
    '/r:' + join(framework, 'WPF', name + '.dll')),
  join(__dirname, 'test/Window.cs'),
], { stdio: 'inherit', windowsHide: true })
