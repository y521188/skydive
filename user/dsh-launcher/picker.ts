import {spawn} from 'node:child_process'
import {mkdtemp,readdir,readFile,rm,rmdir} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {tmpdir} from 'node:os'
import {basename,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const setup=fileURLToPath(new URL('../setup.cjs',import.meta.url))

// Use the desktop host's bundled Node. No user text or paths are interpolated into the command.
function terminal(folder:string, signal:AbortSignal) {
  const {SystemRoot}=process.env
  if (!SystemRoot) throw Error('missing_system_root')
  const node=basename(process.execPath).toLowerCase()==='node.exe'?process.execPath:
    join(dirname(process.execPath),'resources/runtime/primary-runtime/dependencies/node/bin/node.exe')
  return new Promise<void>((resolve,reject)=>{
    const child=spawn(join(SystemRoot,'System32/cmd.exe'),[
      '/d','/v:off','/s','/c','"start "Skydive" /wait "%SKYDIVE_NODE%" "%SKYDIVE_SETUP%""',
    ],{cwd:dirname(setup),windowsVerbatimArguments:true,windowsHide:true,stdio:'ignore',
       env:{SystemRoot,SKYDIVE_NODE:node,SKYDIVE_SETUP:setup,SKYDIVE_FOLDER:folder}})
    const cancel=()=>child.kill()
    signal.addEventListener('abort',cancel,{once:true})
    child.once('error',reject)
    child.once('close',code=>{
      signal.removeEventListener('abort',cancel)
      if (code===0 || signal.aborted) resolve()
      else reject(Error('setup_failed'))
    })
  })
}

async function choiceDir(root:string) {
  const items=await readdir(root,{withFileTypes:true})
  if (!items.length) return
  if (items.length!==1 || !items[0].isDirectory() || !/^skydive-choice-\w{6}$/.test(items[0].name))
    throw Error('invalid_folder')
  return join(root,items[0].name)
}

async function cleanup(root:string) {
  const folder=await choiceDir(root)
  if (folder) {
    for (const file of ['writing','window.yml']) await rm(join(folder,file),{force:true})
    await rmdir(folder)
  }
  await rmdir(root)
}

// Consume only the existing wizard's temporary JSON patch, never load a module from it.
export async function pick(signal:AbortSignal, run=terminal) {
  signal.throwIfAborted()
  const root=await mkdtemp(join(tmpdir(),'skydive-panel-'))
  try {
    signal.throwIfAborted()
    await run(root,signal)
    signal.throwIfAborted()
    const folder=await choiceDir(root)
    if (!folder) return
    const file=join(folder,'window.yml')
    const patch=JSON.parse(await readFile(file,{encoding:'utf8',signal}))
    if (patch?.length!==1 || patch[0]?.insert?.length!==1 || patch[0].insert[0]?.id!=='skydive-search')
      throw Error('invalid_patch')
    return patch[0].insert[0].config
  } finally {
    try {await cleanup(root)}
    catch (error) {
      // A cancelled SAVE can still be closing its draft or unlinking it.
      if (!signal.aborted) throw error
      await delay(150)
      await cleanup(root)
    }
  }
}
