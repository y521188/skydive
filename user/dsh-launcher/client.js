window.__ModuleLoader__.load({
  id: 'dsh-skydive-launcher',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const slot = 'sidebar.footer.action'

    function apply(ctx) {
      function selected() {
        const rows=Object.values(ctx.sessions?.list?.getSnapshot()?.byId ?? {})
        const active=rows.filter(row=>row.retainedBy?.mainView>0)
        return active.length===1 ? active[0].id : true
      }
      let selectedId, ticket, timer, opening, generation=0
      let voice, poll, revision=0
      const route='/skydive-panel'
      function releaseVoice() {
        const id=voice
        voice=undefined
        clearTimeout(poll)
        if(id) void ctx.connection.rpc.call(route,'voiceStop',id,AbortSignal.timeout(2500)).catch(()=>{})
      }
      function detach() {
        generation++
        opening?.abort()
        clearInterval(timer)
        const old=ticket
        ticket=undefined
        selectedId=undefined
        if (!old) return
        void ctx.connection.rpc.call('/skydive-panel','detach',old,AbortSignal.timeout(2000)).catch(()=>{})
      }
      ctx.effect?.(()=>{
        const stop=ctx.sessions?.list?.subscribe(()=>{ if (selectedId!==selected()) detach() })
        return ()=>{stop?.();detach();releaseVoice()}
      })
      function Launcher() {
        const [anchor, setAnchor] = React.useState(null)
        const [status, setStatus] = React.useState('ready')
        const [over, hover] = React.useState(false)
        React.useEffect(()=>releaseVoice,[])
        React.useEffect(() => {
          if (!createPortal) return
          const selector = '[class*="settingsArea"] :is([class*="triggerRow"], .bt-settings-row)'
          let row
          function sync() {
            if (row?.isConnected) return
            row = document.querySelector(selector)
            setAnchor(row)
          }
          const watcher = new MutationObserver(sync)
          watcher.observe(document.body, { childList: true, subtree: true })
          sync()
          return () => watcher.disconnect()
        }, [])

        async function control(method) {
          if (method==='voiceStart') {
            if (voice || opening) return
            if (ticket) return setStatus('active')
            voice=crypto.randomUUID()
          }
          const id=voice
          if (!id) return
          clearTimeout(poll)
          const attempt=++revision
          if(method==='voiceStart') setStatus('starting')
          if(method==='voiceStop') setStatus('stopping')
          try {
            const result=await ctx.connection.rpc.call(route,method,id,AbortSignal.timeout(3000))
            if(voice!==id) return
            if(attempt!==revision) return
            const state=result.ok?result.value:'error'
            if(['starting','listening','working','stopping'].includes(state)) {
              setStatus(state)
              clearTimeout(poll)
              poll=setTimeout(()=>control('voicePoll'),1000)
              return
            }
            voice=undefined
            setStatus(state==='idle'?'ready':state==='missingKey'?'missingKey':state==='busy'?'active':'error')
          } catch {
            if(voice===id && revision===attempt) {releaseVoice();setStatus('error')}
          }
        }

        async function open(event, choose=event.shiftKey) {
          event.stopPropagation()
          if (voice) return control('voiceStop')
          if (event.altKey && !choose) return control('voiceStart')
          if (opening) return
          if (ticket && selectedId!==selected()) detach()
          if (choose && ticket) return setStatus('active')
          if (choose && selected()===true) return setStatus('session')
          setStatus('busy')
          const controller=opening=new AbortController()
          const attempt=++generation
          try {
            clearInterval(timer)
            selectedId=selected()
            const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(choose?185000:6000)])
            const method=choose?'choose':ticket?'restore':'show'
            const result=await ctx.connection.rpc.call('/skydive-panel',method,ticket??selectedId,signal)
            if (generation!==attempt || selected()!==selectedId || signal.aborted) {
              if (generation===attempt) detach()
              if (result.ok && typeof result.value==='string')
                void ctx.connection.rpc.call('/skydive-panel','detach',result.value,AbortSignal.timeout(2000)).catch(()=>{})
              return setStatus('ready')
            }
            if (ticket && (!result.ok || result.value!==ticket)) {
              detach()
              return setStatus('failed')
            }
            if(result.ok && typeof result.value==='string'){
              ticket=result.value
              timer=setInterval(async()=>{
                if(generation!==attempt) return
                if(selected()!==selectedId) return detach()
                try {
                  const pong=await ctx.connection.rpc.call('/skydive-panel','renew',ticket,AbortSignal.timeout(1800))
                  if(generation!==attempt) return
                  if(!pong.ok || selected()!==selectedId) return detach()
                  if(typeof pong.value==='string') {
                    await ctx.connection.rpc.call('/skydive-panel','confirm',pong.value,AbortSignal.timeout(1800))
                  }
                } catch { if(generation===attempt) detach() }
              },900)
            }
            setStatus(result.ok ? 'ready' : choose ? 'cancelled' : 'failed')
          } catch {
            const cancelled=controller.signal.aborted
            if (generation===attempt) detach()
            setStatus(cancelled?'ready':'failed')
          } finally {opening=undefined}
        }

        const title = ({
          ready:'打开 Skydive · 右键选窗 · Alt + 单击开启 Freefall 语音与屏幕控制',
          starting:'等待本机授权或设备启动 · 单击取消',
          listening:'Freefall 正在监听并读取屏幕 · 单击停止，或连按两次 Esc',
          working:'Freefall 正在操作桌面 · 单击停止，或连按两次 Esc',
          stopping:'正在停止 Freefall，等待进程退出',
          missingKey:'未启动。请设置 DEEPSEEK_API_KEY 环境变量并重启 DSH',
          error:'无法确认 Freefall 状态。请连按两次 Esc 并检查设备及模型配置',
          busy:'正在打开 Skydive，请查看本机窗口',
          session:'请先打开一个 DSH 会话，再右键选择窗口',
          active:'请先从托盘退出 Skydive，再右键选择窗口',
          cancelled:'未启用新授权，请检查会话是否空闲或已配置工具',
          failed:'启动失败，点击重试'
        })[status]
        const button = h('button', {
          type: 'button', title, 'aria-label': title, onClick: open,
          onContextMenu:event=>{event.preventDefault();return open(event,true)},
          onPointerDown: event => event.stopPropagation(),
          onMouseEnter: () => hover(true), onMouseLeave: () => hover(false),
          style: {
            display: 'grid', placeItems: 'center', width: 36, height: 36, flex: '0 0 36px',
            border: 0, borderRadius: 12, padding: 0, cursor: 'pointer', color: 'inherit',
            background: voice ? '#b62d38' : over ? 'color-mix(in srgb,currentColor 10%,transparent)' : 'transparent',
            opacity: status === 'busy' ? .5 : 1, WebkitAppRegion: 'no-drag'
          }
        }, voice ? h('span',{style:{background:'white',width:13,height:13,borderRadius:3}}) :
        ['active','session','failed','cancelled','missingKey','error'].includes(status) ? '!' : h('svg', {
          width: 23, height: 23, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true
        }, h('circle', {cx:12,cy:12,r:10.5,fill:'currentColor',opacity:.12}),
        h('path', {d:'M6 8l6 4 6-4M6 12l6 4 6-4',stroke:'currentColor',
          strokeWidth:1.9,strokeLinecap:'round',strokeLinejoin:'round'})))
        return anchor ? createPortal(button, anchor) : button
      }
      ctx.slots.inject(slot, () => ctx.slots.register({
        name: slot, id: 'skydive-launcher', order: 10
      }, Launcher))
    }
    return { inject: ['connection', 'slots', 'sessions'], apply }
  }
})
