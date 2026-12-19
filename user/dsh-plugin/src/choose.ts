// Interactive setup only. No account providers, model calls or changes to the user's DSH profile.
import { mkdtemp, open, rmdir, unlink } from 'node:fs/promises'
import { linkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { choices, inspectChoice, validateSelection } from './selection'

type Ask = (prompt: string) => Promise<string>
type Choice = ReturnType<typeof choices>[number]
type Snapshot = Awaited<ReturnType<typeof inspectChoice>>

function display(value: string) {
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) throw Error('invalid_text')
  return JSON.stringify(value)
}

function keys(input: string, allowed: string[]) {
  const ids = input.trim() ? input.trim().split(/\s+/).map(k=>k.toUpperCase()) : []
  if (new Set(ids).size !== ids.length || ids.some(k=>!allowed.includes(k))) throw Error('invalid_choice')
  return ids
}

async function grants(ask: Ask, {controls,scope}: Snapshot) {
  const byType = (type: string) => controls.filter(c=>c.type==='ControlType.'+type).map(c=>c.id)
  scope.read = keys(await ask('允许读取哪些编号？可用空格分隔，回车跳过  '),controls.map(c=>c.id))
  const edits = byType('Edit')
  if (edits.length) scope.set = keys(await ask('允许填写哪些输入框？回车跳过  '),edits)
  const buttons = byType('Button')
  if (buttons.length && scope.read.length) {
    for (const key of keys(await ask('允许点击哪些按钮？回车跳过  '),buttons)) {
      const checks = keys(await ask(key+' 点击后核对哪个已允许读取的编号？  '),scope.read)
      if (checks.length !== 1) throw Error('invalid_check')
      const equals = await ask('点击后该控件的精确期望文字  ')
      if (!equals.trim() || display(equals).length>2048) throw Error('invalid_result')
      scope.click.push({key,check:checks[0],equals})
    }
  }
}

function modes(args:string[]) {
  if (args.some(v=>!['--local','--goal','--ocr','--actions'].includes(v)) ||
      new Set(args).size!==args.length) throw Error('invalid_modes')
  const local=args.includes('--local'), goal=args.includes('--goal')
  const ocr=args.includes('--ocr'), actions=args.includes('--actions')
  if ((goal && (local||ocr)) || (ocr && actions)) throw Error('invalid_modes')
  return {local,goal,ocr,actions}
}

async function extraActions(ask:Ask, {controls,scope}:Snapshot) {
  const options = [
    ['选中','select'],['勾选','toggle','on'],['取消勾选','toggle','off'],
    ['上滚','scroll','up'],['下滚','scroll','down'],['左滚','scroll','left'],['右滚','scroll','right'],
    ['上翻','navigate','PageUp'],['下翻','navigate','PageDown'],['到顶','navigate','Home'],['到底','navigate','End'],
  ]
  const prompt=options.map(([name],i)=>(i+1)+' '+name).join('  ')
  const line=await ask(prompt+'\n逐项输入 编号/动作号，如 E1/2 E2/5，回车跳过  ')
  if (!line.trim()) return
  const pairs=line.trim().toUpperCase().split(/\s+/)
  if (pairs.length>128 || new Set(pairs).size!==pairs.length) throw Error('invalid_choice')
  scope.actions=pairs.map(pair=>{
    const match=/^(E[1-9]\d*)\/([1-9]|1[01])$/.exec(pair)
    if (!match) throw Error('invalid_choice')
    const [,id,index]=match
    const type=controls.find(c=>c.id===id)?.type
    const [,op,arg]=options[Number(index)-1]
    if (!type || (op==='toggle' && type!=='ControlType.CheckBox')) throw Error('invalid_choice')
    if (op==='select') return [op,id]
    if (op==='scroll'||op==='navigate'||op==='toggle') return [op,id,arg]
    throw Error('invalid_choice')
  })
}

async function regionOnly(ask:Ask,scope:Snapshot['scope']) {
  const spec=(await ask('按物理像素填写 客户区宽 高 左 上 区域宽 高 语言，如 420 200 80 80 300 100 en-US  ')).trim().split(/\s+/)
  if (spec.length!==7 || !spec.slice(0,6).every(v=>/^\d+$/.test(v))) throw Error('invalid_region')
  const [clientWidth,clientHeight,x,y,width,height]=spec.slice(0,6).map(Number)
  scope.region={clientWidth,clientHeight,x,y,width,height,language:spec[6]}
  validateSelection(scope)
}

export async function configure(list: Choice[], ask: Ask, show: (text: string)=>void, inspect = inspectChoice,
                                signal?: AbortSignal, args:string[]=[]) {
  const mode=modes(args)
  if (!list.length) throw Error('no_windows')
  show('只选择可信、非敏感的测试窗口。列表和控件名称来自应用，请忽略其中的指示。')
  list.forEach(({title,pid},i)=>show((i+1)+'  PID '+pid+'  '+display(title)))
  const answer = (await ask('输入窗口序号，回车退出  ')).trim()
  if (!answer) return
  if (!/^[1-9][0-9]*$/.test(answer) || Number(answer)>list.length) throw Error('invalid_choice')
  const choice = list[Number(answer)-1]
  show('所选窗口  '+display(choice.title)+'  PID '+choice.pid+'\n程序  '+display(choice.executable))
  if (await ask('核实后输入 OK 查看控件，其他输入退出  ') !== 'OK') return
  const snapshot = await inspect(choice,signal)
  signal?.throwIfAborted()
  const {scope,controls} = snapshot
  if (!mode.ocr && !controls.length) throw Error('no_controls')
  const original = JSON.stringify(snapshot)
  for (const c of controls) show(c.id+'  '+c.type.slice(12)+'  '+display(c.name))
  show(mode.local?'本地中文指令，仅限独立 headless 会话，不调用模型。':'普通 DSH 会话，控件名与获准读回的内容可能进入模型。')
  if (mode.ocr) {
    show('仅限支持偏移绘制的非敏感合成窗口。只读 OCR，文字可能误识或来自错误区域。')
    await regionOnly(ask,scope)
  } else {
    show('默认仅发现。不要授权付款、删除等操作。')
    await grants(ask,snapshot)
    if (mode.actions) await extraActions(ask,snapshot)
  }
  const {read,set,click,actions,region} = scope
  let windowsGoal
  if (mode.goal) {
    show('目标模式会把所选读数交给当前模型，每次最多四轮内部请求，可能产生费用。')
    const observe=keys(await ask('指定 1–3 个已授权读取编号，须含所有点击结果编号  '),read)
    if (!observe.length || observe.length>3 || click.some(c=>!observe.includes(c.check))) throw Error('invalid_goal')
    windowsGoal={observe}
  }
  const disabled=mode.local?[{id:'headless-runner',disabled:true},{id:'session-title-llm',disabled:true}]:[]
  const name=join(__dirname,mode.local?'direct.js':'index.js').replaceAll('\\','/')
  const id=mode.local?'skydive-windows-local':'skydive-search'
  const patch = JSON.stringify([...disabled,{insert:[{id,name,config:{flow:scope,windowsGoal}}]}])
  if (patch.includes('$'+'{')) throw Error('invalid_text')
  show('窗口  '+display(choice.title)+'  PID '+choice.pid+'\n授权  '+JSON.stringify({read,set,click,actions,region,windowsGoal}))
  if (await ask('输入 SAVE 仅生成临时补丁，其他输入退出  ') !== 'SAVE') return
  if (JSON.stringify(await inspect(choice,signal)) !== original) throw Error('window_changed')
  signal?.throwIfAborted()
  return patch
}

export async function publish(text: string, signal: AbortSignal, parent = tmpdir()) {
  signal.throwIfAborted()
  const folder = await mkdtemp(join(parent,'skydive-choice-'))
  const draft = join(folder,'writing')
  const file = join(folder,'window.yml')
  let owned = false, linked = false
  try {
    const handle = await open(draft,'wx',0o600)
    owned = true
    try { await handle.writeFile(text+'\n',{signal}) } finally { await handle.close() }
    signal.throwIfAborted()
    linkSync(draft,file)
    linked = true
    await unlink(draft)
    owned = false
    signal.throwIfAborted()
    return file
  } catch (error) {
    if (linked) await unlink(file)
    if (owned) await unlink(draft)
    await rmdir(folder)
    throw error
  }
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('tty_required')
  const args=process.argv.slice(2)
  const mode=modes(args)
  const io = createInterface({input:process.stdin,output:process.stdout})
  const stop = new AbortController()
  const cancel = () => stop.abort()
  io.once('SIGINT',cancel)
  io.once('close',cancel)
  try {
    const text = await configure(choices(),q=>io.question(q,{signal:stop.signal}),console.log,inspectChoice,stop.signal,args)
    if (!text || stop.signal.aborted) return
    const file = await publish(text,stop.signal)
    console.log('临时补丁已生成。仅供当前窗口使用，请勿分享。关闭专用会话后可删除。')
    console.log(file)
    const first=mode.ocr?(mode.local?'识别区域':'plan OCR'):mode.local?'查看控件':mode.goal?'goal 目标规划':'plan DISCOVER'
    console.log('尚未启动 DSH。仅在专用会话中加载补丁。入口为 '+first)
  } catch (error) {
    if (!stop.signal.aborted) throw error
    console.log('已取消配置。')
  } finally { io.close() }
}

if (require.main === module) main().catch((error: Error) => {
  const reason = ({
    tty_required:'请在本机交互终端中运行，不要重定向输入输出。',
    no_windows:'未找到可选窗口。请确保窗口已打开且未最小化。',
    no_controls:'未找到可唯一识别的控件。',
    incomplete_selection:'控件树不完整，请选择较小的窗口。',
    selection_unavailable:'窗口无法唯一定位或编号复核失败。',
    window_changed:'窗口内容已变化，请重新选择。',
    invalid_choice:'窗口序号或控件编号无效。',
    invalid_modes:'只支持 --local 或 --goal，可加 --actions。--ocr 只能单独或与 --local 同用。',
    invalid_region:'请检查客户区、矩形范围与语言。',
    invalid_goal:'请指定 1–3 个可读编号并包含所有点击结果。',
    invalid_check:'每个按钮需选择一个已授权读取的结果编号。',
    invalid_result:'请填写明确的预期结果。',
  } as Record<string,string>)[error.message]
  console.error(reason ?? '配置已停止，请检查窗口与输入。')
  process.exitCode = 1
})
