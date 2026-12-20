// Local terminal only. Do not forward the window list or the patch to the renderer.
const {createInterface}=require('node:readline/promises')
const {existsSync}=require('node:fs')
const {configure,publish}=require('./engine/dist/choose.js')
const {choices,inspectChoice}=require('./engine/dist/selection.js')

async function main() {
  const folder=process.env.SKYDIVE_FOLDER
  if (!folder || !process.stdin.isTTY || !process.stdout.isTTY) throw Error('tty_required')
  const io=createInterface({input:process.stdin,output:process.stdout})
  const stop=new AbortController()
  // The waiting cmd process belongs to this invocation. Check again on each answer
  // in case input was queued before the next liveness poll.
  function check() {
    try {process.kill(process.ppid,0)} catch {stop.abort()}
    if (!existsSync(folder)) stop.abort()
  }
  const monitor=setInterval(check,100)
  const timer=setTimeout(()=>stop.abort(),170000)
  io.once('SIGINT',()=>stop.abort())
  io.once('close',()=>stop.abort())
  const ask=async q=>{
    check()
    stop.signal.throwIfAborted()
    const answer=await io.question(q,{signal:stop.signal})
    check()
    stop.signal.throwIfAborted()
    return answer
  }
  try {
    console.log('Skydive  ·  临时授权给刚才选中的空闲 DSH 会话，退出悬浮窗后失效。')
    console.log('1  查看控件和读取文字    2  模型规划与操作（可能计费）    3  合成窗口区域识别')
    const mode=await ask('输入模式编号，回车取消  ')
    if (!['1','2','3'].includes(mode)) return
    const args=mode==='2'?['--goal','--actions']:mode==='3'?['--ocr']:[]
    if (mode==='1') console.log('只读模式。填写、点击两项请按回车跳过。')
    console.log('输入 SAVE 会加载本次临时授权。请在 170 秒内完成，避免选择敏感窗口。')
    const patch=await configure(choices(),ask,text=>{
      check()
      stop.signal.throwIfAborted()
      console.log(text)
    },inspectChoice,stop.signal,args)
    if (!patch) return
    const {flow}=JSON.parse(patch)[0].insert[0].config
    if (mode==='1' && (flow.set.length || flow.click.length)) throw Error('read_only')
    check()
    await publish(patch,stop.signal,folder)
  } catch (error) {
    if (!stop.signal.aborted) {
      console.log(error.message==='read_only'?'只读模式不能授权填写或点击。':'配置失败，请检查窗口是否可访问、编号和授权是否有效。')
      await ask('没有启用授权。按回车关闭  ')
    }
  } finally {
    clearInterval(monitor)
    clearTimeout(timer)
    io.close()
  }
}
main().catch(()=>{process.exitCode=1})
