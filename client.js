/**
 * 质量平台插件 —— Client 半
 * ------------------------------------------------------------------
 * 在左侧栏注册一级入口，在主面板注册整页应用。
 * 应用本体是 Host 半在 /qip-real-workbench/ 提供的完整 Web 应用（真实 REST + SSE），
 * 这里用同源 iframe 承载：样式/脚本完全隔离，不与 Harness 抢全局，
 * 应用里的 fetch('/qip-real-workbench/api/...')、SSE、文件下载都按浏览器同源正常工作。
 */
;((bundleId) => window.__ModuleLoader__.load({
  id: bundleId,
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const BASE = '/qip-real-workbench'
    const UPDATE_CHANNEL = 'qip-workbench-update'
    const PANEL = 'qip-real-workbench'
    // One tab, one module route. The DSH Client context itself is replaced during a hot update.
    const RESUME = Symbol.for('dsh-total-quality.resume-after-update')

    // DSH 入口名与企业品牌相互独立。
    const title = '全质开源质量平台'

    const FRAME_STYLE = {
      flex: '1 1 0',
      minHeight: 0,
      width: '100%',
      height: '100%',
      border: '0',
      display: 'block',
      background: '#f2f4f8',
    }

    const HOST_STYLE = {
      flex: '1 1 0',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      background: '#f2f4f8',
    }

    async function findUpdate(manager, signal) {
      const mode = bundleId === 'dsh-total-quality' ? 'npm' : 'release'
      const staged = await fetch(BASE + '/api/plugin-update/staged', { signal })
      if (staged.ok) {
        const { update } = await staged.json()
        if (update) return { ...update, mode, status: 'restart-required' }
      }
      if (mode === 'npm') {
        const answer = await manager.listVersions(bundleId, {}, signal)
        if (!answer.ok || answer.value.status !== 'listed') return null
        const result = answer.value
        // Published 2.0.60 points its Host entry at the GitHub-only package name.
        const latest = result.versions.find(version => version.version !== '2.0.60' && version.bundle && !version.incompatible &&
          !version.prerelease && !version.deprecated)
        return latest ? { from: result.installed, to: latest.version, mode: 'npm' } : null
      }
      const response = await fetch(BASE + '/api/plugin-update/release', { signal })
      if (!response.ok) return null
      const { update } = await response.json()
      return update ? { ...update, mode: 'release' } : null
    }

    function capturePanel(manager, layout, frame) {
      if (!frame?.isConnected || !layout?.beginNavigation || !manager.setBundleEnabled ||
          layout.panelInfo.getSnapshot().activePanelId !== PANEL) return null
      return { manager, layout, frame, hash: frame.contentDocument.location.hash, navigation: layout.beginNavigation() }
    }

    async function activateUpdate(panel, to) {
      if (!panel || panel.navigation.aborted) return false
      const { manager, layout, frame, hash, navigation } = panel
      // Ask DSH to recompose the already selected bundle. Never deselect it, even temporarily.
      let live = false
      try {
        const applied = await manager.setBundleEnabled(bundleId, true)
        if (applied.ok && applied.value?.application === 'applied') {
          const health = await fetch(BASE + '/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
          live = health.ok && (await health.json()).version === to
        }
      } catch { /* The on-disk installation succeeded. Keep the restart notice if activation is uncertain. */ }
      if (navigation.aborted || (!live && frame.isConnected)) return live
      const resume = { hash: /^#[a-zA-Z][\w-]*$/.test(hash) ? hash : '', to: live ? to : null, expires: Date.now() + 15000 }
      // DSH drops the main panel selection while re-registering the updated Client.
      // Respect any navigation the user initiated in the meantime.
      for (let i = 0; i < 40 && !navigation.aborted; i++) {
        const active = layout.panelInfo.getSnapshot().activePanelId
        if (active === null) {
          window[RESUME] = resume
          try {
            layout.selectPanel(PANEL)
            return live
          } catch {
            delete window[RESUME] // The new main slot is still mounting.
          }
        } else if (active !== PANEL) return live
        else if (live && frame.isConnected && i >= 5) {
          // A Host-only reload kept the Client and the original iframe alive.
          window[RESUME] = resume
          frame.contentWindow.location.reload()
          return true
        }
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      return live
    }

    function createUpdates(getLayout) {
      const listeners = new Set()
      let session
      let state = { status: 'hidden' }

      function show(next) {
        state = next
        for (const listener of listeners) listener(state)
      }

      return {
        start(manager) {
          const controller = new AbortController()
          const current = { controller, manager }
          session = current
          void findUpdate(manager, controller.signal).then(candidate => {
            if (session !== current || !candidate || candidate.to === current.applied) return
            const { from, to, mode, status = 'available' } = candidate
            if (status === 'available') current.candidate = candidate
            show({ status, from, to, mode })
          }).catch(() => {})
          return () => {
            controller.abort()
            if (session !== current) return
            session = undefined
            show({ status: 'hidden' })
          }
        },
        applied(to) {
          // The replacement Client may have read the staged version before the Host finished reloading.
          if (session) session.applied = to
          if (state.to === to) show({ status: 'hidden' })
        },
        subscribe(listener) {
          listeners.add(listener)
          listener(state)
          return () => listeners.delete(listener)
        },
        async update(frame) {
          const current = session
          const candidate = current?.candidate
          if (!candidate || current.updating) return
          const { from, to, mode } = candidate
          if (!window.confirm(`将全质开源质量平台从 ${from} 更新到 ${to}？更新后会重新打开当前模块，请先保存正在编辑的内容。`)) return
          current.updating = true
          show({ status: 'updating', from, to, mode })
          // The Client watcher can replace this instance before the package operation resolves.
          let next = { status: 'failed', from, to, mode }
          try {
            const panel = capturePanel(current.manager, getLayout(), frame)
            const response = await fetch(BASE + '/api/plugin-update/install', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ version: to }),
            })
            const result = await response.json()
            if (response.ok && result.ok && result.update?.to) {
              current.candidate = undefined
              next = { status: 'restart-required', ...result.update, mode }
              if (await activateUpdate(panel, result.update.to)) {
                next = { status: 'hidden' }
              }
            } else if (typeof result.error === 'string') {
              next.error = result.error
            }
          } catch { /* Report the failed update in the workbench. */ }
          finally { current.updating = false }
          if (session === current) show(next)
        },
      }
    }

    function attachUpdates(frame, updates) {
      const origin = window.location.origin
      let unsubscribe
      let activeDocument
      function receive(event) {
        const child = frame.contentWindow
        const doc = frame.contentDocument
        const message = event.data
        if (event.origin !== origin || !child || event.source !== child ||
            doc?.location?.pathname !== BASE + '/' || message?.channel !== UPDATE_CHANNEL) return
        if (message.action === 'read') {
          unsubscribe?.()
          activeDocument = doc
          const resume = window[RESUME]
          delete window[RESUME]
          const updated = resume?.to && resume.expires > Date.now()
          if (updated) updates.applied(resume.to)
          unsubscribe = updates.subscribe(state => {
            if (frame.contentDocument === doc) child.postMessage({ channel: UPDATE_CHANNEL, ...state }, origin)
          })
          if (updated) {
            child.postMessage({ channel: UPDATE_CHANNEL, status: 'updated', to: resume.to }, origin)
          }
        } else if (message.action === 'update' && activeDocument === doc) {
          void updates.update(frame)
        }
      }
      window.addEventListener('message', receive)
      return () => {
        unsubscribe?.()
        window.removeEventListener('message', receive)
      }
    }

    function QipPage({ updates }) {
      const frame = React.useRef(null)
      const [src] = React.useState(() => {
        const resume = window[RESUME]
        return BASE + '/?v=' + Date.now() + (resume?.expires > Date.now() ? resume.hash : '')
      })
      React.useLayoutEffect(() => attachUpdates(frame.current, updates), [updates])
      return h(
        'div',
        { style: HOST_STYLE },
        h('iframe', {
          ref: frame,
          src,
          title,
          style: FRAME_STYLE,
          allow: 'clipboard-write; microphone',
        }),
      )
    }

    function QipIcon() {
      return h(
        'svg',
        {
          width: 20,
          height: 20,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M12 3 5.5 5.8v5.1c0 4.3 2.7 8 6.5 9.3 3.8-1.3 6.5-5 6.5-9.3V5.8L12 3Z' }),
        h('path', { d: 'm9 12 2.1 2.1L15.5 9.6' }),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const updates = createUpdates(() => ctx.get?.('layout'))
        ctx.inject(['remote', 'remote.pluginManager', 'remoteAccess'], scope =>
          scope.remoteAccess.whenAccess('pluginManager/listBundles', () => updates.start(scope.remote.pluginManager)),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL }, () => h(QipPage, { updates })),
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL,
              order: 8,
              label: () => title,
            },
            QipIcon,
          ),
        )
      },
    }
  },
}))('qip-real-workbench')


