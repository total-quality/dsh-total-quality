/**
 * 质量平台插件 —— Client 半
 * ------------------------------------------------------------------
 * 在左侧栏注册一级入口，在主面板注册整页应用。
 * 应用本体是 Host 半在 /qip-real-workbench/ 提供的完整 Web 应用（真实 REST + SSE），
 * 这里用同源 iframe 承载：样式/脚本完全隔离，不与 Harness 抢全局，
 * 应用里的 fetch('/qip-real-workbench/api/...')、SSE、文件下载都按浏览器同源正常工作。
 */
window.__ModuleLoader__.load({
  id: 'qip-real-workbench',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const BASE = '/qip-real-workbench'
    const UPDATE_CHANNEL = 'qip-workbench-update'
    const NPM_PACKAGE = 'dsh-total-quality'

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
      const answer = await manager.listVersions(NPM_PACKAGE, {}, signal)
      if (!answer.ok) return null
      const result = answer.value
      if (result.status === 'listed') {
        const latest = result.versions.find(version => version.bundle && !version.incompatible &&
          !version.prerelease && !version.deprecated)
        return latest ? { from: result.installed, to: latest.version, registry: result.registry, mode: 'npm' } : null
      }
      if (result.problem !== 'not-updatable') return null
      const response = await fetch(BASE + '/api/plugin-update/release', { signal })
      if (!response.ok) return null
      const { update } = await response.json()
      return update ? { ...update, mode: 'release' } : null
    }

    function createUpdates() {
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
          const current = { manager, controller }
          session = current
          void findUpdate(manager, controller.signal).then(candidate => {
            if (session !== current || !candidate) return
            current.candidate = candidate
            const { from, to, mode } = candidate
            show({ status: 'available', from, to, mode })
          }).catch(() => {})
          return () => {
            controller.abort()
            if (session !== current) return
            session = undefined
            show({ status: 'hidden' })
          }
        },
        subscribe(listener) {
          listeners.add(listener)
          listener(state)
          return () => listeners.delete(listener)
        },
        async update() {
          const current = session
          const candidate = current?.candidate
          if (candidate?.mode !== 'npm' || current.updating) return
          const { from, to, registry, mode } = candidate
          if (!window.confirm(`将全质开源质量平台从 ${from} 更新到 ${to}？请先保存正在编辑的内容。`)) return
          current.updating = true
          show({ status: 'updating', from, to, mode })
          let status = 'failed'
          try {
            const answer = await current.manager.updateBundle(NPM_PACKAGE, to, { registry })
            const application = answer.ok && answer.value.result?.application
            if (['applied', 'restart-required', 'overridden'].includes(application)) {
              current.candidate = undefined
              status = application
            }
          } catch { /* Report the failed update in the workbench. */ }
          finally { current.updating = false }
          if (session === current) show({ status, from, to, mode })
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
          unsubscribe = updates.subscribe(state => {
            if (frame.contentDocument === doc) child.postMessage({ channel: UPDATE_CHANNEL, ...state }, origin)
          })
        } else if (message.action === 'update' && activeDocument === doc) {
          void updates.update()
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
      const [src] = React.useState(() => BASE + '/?v=' + Date.now())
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
        const updates = createUpdates()
        ctx.inject(['remote', 'remote.pluginManager', 'remoteAccess'], scope =>
          scope.remoteAccess.whenAccess('pluginManager/listBundles', () => updates.start(scope.remote.pluginManager)),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: 'qip-real-workbench' }, () => h(QipPage, { updates })),
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: 'qip-real-workbench',
              order: 8,
              label: () => title,
            },
            QipIcon,
          ),
        )
      },
    }
  },
})


