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

    function QipPage() {
      return h(
        'div',
        { style: HOST_STYLE },
        h('iframe', {
          src: BASE + '/?v=' + Date.now(),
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
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: 'qip-real-workbench' }, QipPage),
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


