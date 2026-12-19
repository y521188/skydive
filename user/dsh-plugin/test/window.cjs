const { join } = require('node:path')
const { spawn } = require('node:child_process')

const executable = join(__dirname, '../build/skydive-test-window.exe')
function spawnWindow(...args) {
  return spawn(executable, args, { windowsHide:true, stdio:['ignore','pipe','inherit'] })
}
module.exports = { executable, spawnWindow }
