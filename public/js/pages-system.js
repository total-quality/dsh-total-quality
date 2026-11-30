/* ==================================================================
   系统页面：审批中心 / 系统设置 / 审计日志
   ================================================================== */
(function (global) {
  'use strict';
  const { esc, act, card, kpi, table, tag, dt, day, num, empty, infoGrid, input, readForm, toast, modal, brand } = UI;
  const Pages = global.Pages;
  const SetState = global.SetState = { steps: null, testing: false, initDraft: null, aiSuggestion: null, aiNoteText: '' };

  /* ================= 初始设置（已合并到右上角「我」页面顶部） ================= */


  /* ================= 审批中心与待办 ================= */
  Pages.approval = {
    title: '审批中心与待办', sub: 'OA 审批流 · 派工任务 · 人工确认拦截的动作',
    async render() {
      if (global.Workbench.employee()) {
        const { rows } = await API.get('/qip-real-workbench/api/workflows', { sort:'createdAt', limit:200 });
        return '<div data-live-region="employee-approvals">'+card('审批与进度', '', table(['单号 / 标题','提交人','状态','提交时间',''], rows.map((w) => [
          '<b>' + esc(w.title) + '</b><div class="tz-mini">' + esc(w.id) + '</div>', esc(w.applicant),
          tag(w.status === 'pending' ? '待审批' : w.status === 'approved' ? '已批准' : w.status === 'rejected' ? '已退回' : w.status,
            w.status === 'pending' ? 'orange' : w.status === 'approved' ? 'green' : 'gray'), esc(dt(w.createdAt)),
          act('查看详情','wfDetail',{id:w.id},'btn btn-sm'),
        ]), {empty:'暂无与您相关的审批单'}), act('＋ 发起临时措施审批','newWorkflow',{},'btn btn-primary'))+'</div>';
      }
      const [wfRes, todoRes] = await Promise.all([API.get('/qip-real-workbench/api/workflows', { limit: 200 }), API.get('/qip-real-workbench/api/todos', { limit: 300 })]);
      const wfs = wfRes.rows || [];
      const todos = todoRes.rows || [];
      const pending = wfs.filter((w) => w.status === 'pending');
      const openTodos = todos.filter((t) => !t.done);
      return `
      <div data-live-region="supervisor-approvals">
      <div class="ai-strip">
        <div class="ai-ico">✅</div>
        <div class="ai-txt"><b>审批与派工：</b>审批分派给指定复核人，审批决定和退回意见会保存到历史。对外承诺类动作由智能体挂起为「待确认项」，人工确认后才真正执行。当前待审批 <b>${pending.length}</b> 单，未完成待办 <b>${openTodos.length}</b> 项。</div>
        ${act('＋ 发起审批', 'newWorkflow', {}, 'btn btn-ai')}
      </div>
      <div class="grid g4" style="margin-bottom:14px;">
        ${kpi({ ico: '⏳', label: '待审批', value: pending.length, color: '#c8620a', icoBg: '#fff3e0', delta: '其中加急 ' + pending.filter((w) => w.urgent).length })}
        ${kpi({ ico: '✅', label: '已批准', value: wfs.filter((w) => w.status === 'approved').length, color: '#18a058', icoBg: '#e8f7ee' })}
        ${kpi({ ico: '📌', label: '未完成待办', value: openTodos.length, color: '#1a56db', delta: 'A 级 ' + openTodos.filter((t) => t.priority === 'A').length })}
        ${kpi({ ico: '🔒', label: '待人工确认动作', value: (global.State.bootstrap.pendingActions || []).length, color: '#e5484d', icoBg: '#feece8', delta: '智能体已挂起', act: 'openXiaozhi', args: {} })}
      </div>
      ${card('OA 审批流', '共 ' + wfs.length + ' 单',
        table(['单号', '类型', '标题', '申请人', '关联', '状态', '审批人', '提交时间', ''],
          wfs.map((w) => ({
            cells: ['<b>' + esc(w.id) + '</b>' + (w.urgent ? ' ' + tag('加急', 'red') : ''), tag(w.type, 'blue'), esc(w.title), esc(w.applicant), esc(w.relatedId || '—'),
              w.status === 'pending' ? tag('待审批', 'orange') : w.status === 'approved' ? tag('已批准', 'green') : tag(w.status, 'gray'),
              (w.approvers || []).map((a) => esc(a.name) + (a.status === 'approved' ? tag('已批', 'green') : tag('待批', 'gray'))).join(' '), dt(w.createdAt),
              act('详情', 'wfDetail', { id: w.id }, 'btn btn-sm') + (w.canApprove ? act('批准', 'approveWf', { id: w.id }, 'btn btn-sm btn-primary') : '')],
          })), { empty: '暂无审批单' }))}
      ${card('待办清单', '共 ' + openTodos.length + ' 项未完成',
        table(['级别', '事项', '责任人', '来源', '期限', ''],
          openTodos.map((t) => ({
            cells: [tag(t.priority, t.priority === 'A' ? 'red' : t.priority === 'B' ? 'orange' : 'gray'), '<b>' + esc(t.title) + '</b>', esc(t.user || ''), esc(t.source || ''), dt(t.dueAt), t.source === 'OA 审批' ? act('查看审批', 'wfDetail', { id: t.link }, 'btn btn-sm') : act('完成', 'todoDone', { id: t.id }, 'btn btn-sm')],
          })), { empty: '暂无待办' }))}
      </div><div class="footer-note">${brand()} · 审批中心</div>`;
    },
  };

  /* ================= 系统设置 ================= */
  const PRESETS = {
    deepseek: { label: 'DeepSeek 官方 API', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', reasonerModel: 'deepseek-reasoner', note: '在 platform.deepseek.com 创建 API Key。按量计费。' },
    onprem: { label: '厂内私有化部署（vLLM / TGI）', baseUrl: 'http://10.0.0.100:8000/v1', model: 'deepseek-r1-32b', reasonerModel: 'deepseek-r1-32b', note: '数据不出厂。需填写自建 OpenAI 兼容端点，末尾一般带 /v1。' },
    ollama: { label: '本机 Ollama（离线）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'deepseek-r1:14b', reasonerModel: 'deepseek-r1:14b', note: '需先安装 Ollama 并 pull 模型；可留空 API Key。' },
    gateway: { label: '企业网关 / 中转', baseUrl: 'https://your-gateway.example.com/v1', model: 'deepseek-chat', reasonerModel: 'deepseek-reasoner', note: '适用于公司统一网关（注意其是否允许浏览器/本机直连）。' },
  };

  Pages.settings = {
    title: '系统设置', sub: '模型接入 · 插件总线 · 审计明细',
    async render() {
      if (global.Workbench.employee()) {
        return global.Workbench.settingsCard() + (global.Signing.state.configured ? global.Signing.cards() : global.Workbench.employeeLoginCard());
      }
      const boot = global.State.bootstrap;
      const s = boot.settings || {};
      const llm = s.llm || {}, plugins = s.plugins || {}, org = s.org || {};
      const auditRes = await API.get('/qip-real-workbench/api/audit', { limit: 10 });
      return `
      ${global.Workbench.settingsCard()}
      <div class="ai-strip">
        <div class="ai-ico">⚙️</div>
        <div class="ai-txt"><b>模型接入</b>由 DeepSeek Harness 管理。业务台账和资料保存在当前服务器。启用模型处理后，问题和匹配的业务片段可能发送给 Harness 配置的模型服务。</div>
        ${act('测试连通性', 'testLlm', {}, 'btn btn-ai')}
      </div>

      ${card('模型数据权限', '', '<p>当前模式 · '+(s.modelDataMode==='approved'?'已允许模型处理企业数据':'仅发送提问')+
        '</p><p>小质及各助手可以正常回答提问。允许模型处理企业数据后，助手可结合权限范围内的台账和资料作答，资料识别和文件编制也可使用相应原件。</p>',
        '<button type="button" class="btn" data-act="configureModelData">设置权限</button>')}

      ${card('① 模型接入（真实 DeepSeek · 由 Harness 提供）', llm.hasApiKey ? tag('已连接真实模型', 'green') : tag('Harness 未接入模型', 'red'),
        `<div class="form-row"><div class="fl">当前模型<small>插件默认锁定 DeepSeek-V4.1-Flash；不可用时自动回落 Harness 当前模型，也可用环境变量 QIP_LLM_MODEL 覆盖</small></div><div class="fc"><b>${esc(llm.modelLabel || '未连接')}</b></div></div>
        <div class="form-row"><div class="fl">调用链路<small>真实模型调用，不是预设话术</small></div><div class="fc"><code>页面 → 插件 Host 半 → ctx.llm → ${esc(llm.provider || 'DeepSeek')} / ${esc(llm.model || '')}</code></div></div>
        <div class="form-row"><div class="fl">说明</div><div class="fc" style="color:#5e6b85;line-height:1.9;">${esc(llm.description || '')}<br>本插件不需要单独填写 API Key 或 Base URL：模型接入、密钥与账号统一由 Harness 管理，插件只负责调用。</div></div>
        <div style="margin-top:12px;display:flex;gap:8px;">${act('🔌 测试连通性（真实调用一次模型）', 'testLlm', {}, 'btn btn-ai')}</div>
        ${SetState.testing ? '<div class="test-steps"><div class="empty"><span class="spin"></span>　正在测试（会真实调用模型，约 5~20 秒）…</div></div>' : ''}
        ${SetState.steps ? '<div class="test-steps">' + SetState.steps.map((st) => `<div class="test-step"><span class="${st.ok ? 'ts-ok' : 'ts-fail'}">${st.ok ? '✓' : '✗'}</span><div><b>${esc(st.name)}</b><div style="color:#5e6b85;margin-top:2px;">${esc(st.detail)}</div><div style="color:#8791a5;font-size:11px;">${st.ms}ms</div></div></div>`).join('') + '</div>' : ''}`)}

      ${card('② 插件总线配置', '本地数据仓 ↔ HTTP 直连 可切换',
        table(['插件', '说明', '模式', '启用', '接口地址', ''],
          Object.keys(plugins).map((k) => {
            const p = plugins[k];
            return {
              cells: ['<b>' + esc(p.name) + '</b><br><span style="font-size:10.5px;color:#8791a5;">' + esc(p.desc) + '</span>',
                esc(p.desc), p.mode === 'http' ? tag('HTTP 直连', 'purple') : tag('本地数据仓', 'blue'),
                p.enabled === false ? tag('已停用', 'gray') : tag('运行中', 'green'),
                p.baseUrl ? esc(p.baseUrl) : '<span style="color:#8791a5;">（未配置）</span>',
                act('配置', 'pluginConfig', { key: k }, 'btn btn-sm')],
            };
          })) +
        `<div style="font-size:11.5px;color:#5e6b85;margin-top:10px;line-height:1.9;">
          <b>如何接入真实系统？</b>把对应插件的模式切到「HTTP 直连」并填入接口地址与鉴权信息，平台即按统一协议调用真实系统；未配置时使用本地数据仓（可用「助手与工具 → 报表中心 → 数据导入」导入 Excel）。
          当前六大业务插件的核心接口：<code>getMeasureData / getControlChart / getRuleViolations / getCpk / getBOM / getBatch / getSupplier / startWorkflow / pushTodo / submitBenefit / getDefects</code>。</div>`)}

      ${global.Signing.cards()}

      ${card('③ 审计明细', '最近 10 条 · 按时间倒序', UI.recentAudit(auditRes, 'settings-audit', true))}

      <div class="footer-note">${brand()} · 系统设置 · 以 MIT 许可开源（可自由修改、私有化部署与二次开发）</div>`;
    },
  };

  /* ================= 审计日志 ================= */
  Pages.audit = {
    title: '审计日志', sub: '谁 · 何时 · 用了哪个插件 · 取了什么 · 用于什么',
    async render() {
      const res = await API.get('/qip-real-workbench/api/audit', { limit: 300 });
      const rows = res.rows || [];
      const byPlugin = {}; rows.forEach((r) => { byPlugin[r.plugin] = (byPlugin[r.plugin] || 0) + 1; });
      const byUser = {}; rows.forEach((r) => { byUser[r.user] = (byUser[r.user] || 0) + 1; });
      return `
      <div class="ai-strip">
        <div class="ai-ico">🔍</div>
        <div class="ai-txt"><b>全程审计：</b>每次工具调用都留痕（操作人、时间、插件、参数、结果摘要、用途），到期记录按设置转入归档。这是「数据不出厂 + 可追溯」的核心机制。</div>
        ${act('导出审计日志', 'exportAudit', {}, 'btn')}
      </div>
      <div class="grid g4" style="margin-bottom:14px;" data-live-region="audit-stats">
        ${kpi({ ico: '📋', label: '审计记录', value: rows.length, delta: '最近 300 条' })}
        ${kpi({ ico: '🔌', label: '覆盖插件', value: Object.keys(byPlugin).length, color: '#0a9e8f', icoBg: '#e0f6f2', delta: Object.keys(byPlugin).slice(0, 4).join(' / ') })}
        ${kpi({ ico: '👤', label: '活跃操作人', value: Object.keys(byUser).length, color: '#7a5af8', icoBg: '#f0ebff', delta: Object.keys(byUser).slice(0, 3).join(' / ') })}
        ${kpi({ ico: '🤖', label: '智能体调用', value: rows.filter((r) => (r.purpose || '').indexOf('智能体') >= 0).length, color: '#1a56db' })}
      </div>
      ${card('审计明细', '在「帮助 → 系统设置 → ③ 审计明细」展开最近 10 条',
        `<div style="font-size:12.5px;color:#5e6b85;line-height:1.9;">
          审计留痕本身没有关闭：每次工具调用仍会记录操作人、时间、插件、参数、结果摘要与用途（到期记录按设置转入归档）。<br>
          为了把「日常要改的东西」放在一处，明细表挪到了系统设置；这里保留总量统计与导出。
        </div>
        <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
          ${act('去「系统设置 → ③ 审计明细」', 'goto', { page: 'settings' }, 'btn btn-primary')}
          ${act('导出审计日志', 'exportAudit', {}, 'btn')}
        </div>`)}
      <div class="footer-note">${brand()} · 审计日志</div>`;
    },
  };
})(window);




