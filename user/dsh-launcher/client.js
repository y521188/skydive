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
      let selectedId, ticket, timer, generation=0
      function detach() {
        generation++
        clearInterval(timer)
        const old=ticket
        ticket=undefined
        selectedId=undefined
        if (!old) return
        void ctx.connection.rpc.call('/skydive-panel','detach',old,AbortSignal.timeout(2000)).catch(()=>{})
      }
      ctx.effect?.(()=>{
        const stop=ctx.sessions?.list?.subscribe(()=>{ if (selectedId!==selected()) detach() })
        return ()=>{stop?.();detach()}
      })
      function Launcher() {
        const [anchor, setAnchor] = React.useState(null)
        const [status, setStatus] = React.useState('ready')
        const [over, hover] = React.useState(false)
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

        async function open(event) {
          event.stopPropagation()
          if (status === 'busy') return
          setStatus('busy')
          try {
            const attempt=++generation
            clearInterval(timer)
            selectedId=selected()
            const result = await ctx.connection.rpc.call('/skydive-panel', ticket?'restore':'show',
              ticket??selectedId, AbortSignal.timeout(6000))
            if (ticket && (!result.ok || result.value!==ticket)) {
              detach()
              return setStatus('failed')
            }
            if(result.ok && typeof result.value==='string' && generation===attempt && selected()===selectedId){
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
            setStatus(result.ok ? 'ready' : 'failed')
          } catch {
            detach()
            setStatus('failed')
          }
        }

        const title = status === 'failed' ? '启动失败，点击重试' : '打开 Skydive'
        const button = h('button', {
          type: 'button', title, 'aria-label': title, onClick: open,
          onPointerDown: event => event.stopPropagation(),
          onMouseEnter: () => hover(true), onMouseLeave: () => hover(false),
          style: {
            display: 'grid', placeItems: 'center', width: 36, height: 36, flex: '0 0 36px',
            border: 0, borderRadius: 12, padding: 0, cursor: 'pointer', color: 'inherit',
            background: over ? 'color-mix(in srgb,currentColor 10%,transparent)' : 'transparent',
            opacity: status === 'busy' ? .5 : 1, WebkitAppRegion: 'no-drag'
          }
        }, status === 'failed' ? '!' : h('svg', {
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
