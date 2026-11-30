/* ==================================================================
   应用入口：路由、状态、动作分发、智能体对话
   ================================================================== */
(function (global) {
  'use strict';
  const { esc, act, toast, modal, closeModal, table, tag, infoGrid, md, dt, day, num, empty, loadingBlock } = UI;

  const State = global.State = { bootstrap: null, page: 'today', loading: false };
// 本发行版只提供「中小企业版」：页面统一走 SME 口径（文案/栏目/指标叫法）
global.Scale = {
  isSme: () => true,
  scale: () => 'sme',
  label: () => '中小企业版',
};
  const Pages = global.Pages = global.Pages || {};

  /** 当前命名（「我 → 企业基础信息」保存的车间/产品名）；未连接时用内置默认 */
  function namingNow() {
    const n = (State.bootstrap || {}).naming || {};
    return {
      workshops: (Array.isArray(n.workshops) && n.workshops.length) ? n.workshops : ['一车间', '二车间', '三车间', '四车间', '五车间'],
      products: (Array.isArray(n.products) && n.products.length) ? n.products : ['产品A', '产品B', '产品C'],
    };
  }
  const WS = () => namingNow().workshops;
  const PD = () => namingNow().products;

  /* ==================================================================
     路由
     ================================================================== */
  /** 每个页面底部小字右侧补一个「致谢」入口（点进去看致谢名单与联系方式） */
  function decorateFooter() {
    if (State.page === 'thanks') return;   // 致谢页自身不再放入口
    const note = document.querySelector('#content .footer-note');
    if (!note || note.querySelector('.footer-thanks')) return;
    const a = document.createElement('span');
    a.className = 'footer-thanks';
    a.setAttribute('data-act', 'openThanks');
    a.textContent = '致谢';
    note.appendChild(a);
  }

  let pageRequest = 0;
  let liveRefreshRunning = false;
  async function refreshLive() {
    const content = document.getElementById('content');
    if (liveRefreshRunning || document.hidden || content.dataset.page !== State.page ||
        document.querySelector('.dm-overlay.show')) return;
    const sections = [...content.querySelectorAll('[data-live-region]')];
    if (!sections.length) return;
    const request = pageRequest;
    liveRefreshRunning = true;
    try {
      const updated = document.createElement('template');
      updated.innerHTML = await Pages[State.page].render();
      if (request !== pageRequest) return;
      for (const section of sections) {
        if (section.contains(document.activeElement)) continue;
        const fresh = updated.content.querySelector('[data-live-region="' + section.dataset.liveRegion + '"]');
        if (fresh && section.innerHTML !== fresh.innerHTML) section.replaceChildren(...fresh.childNodes);
      }
    } catch (error) {
      // 保留上次取到的数据，恢复连接后继续更新。
    } finally {
      liveRefreshRunning = false;
    }
  }
  global.AppRefreshLive = refreshLive;
  document.addEventListener('visibilitychange', refreshLive);
  window.addEventListener('focus', refreshLive);
  window.addEventListener('online', refreshLive);
  setInterval(refreshLive, 15000);
  async function go(page, opts) {
    opts = opts || {};
    if (!global.Workbench.ready()) return;
    if (!global.Workbench.permitted(page)) page = 'today';
    if (page === 'xiaozhi') {
      if (location.hash === '#xiaozhi') history.replaceState(null, '', '#' + State.page);
      global.XiaoZhi.open();
      return;
    }
    if (!Pages[page]) page = 'today';
    const request = ++pageRequest;
    State.page = page;
    document.querySelectorAll('.nav-item[data-page]').forEach((el) => el.classList.toggle('active', el.getAttribute('data-page') === page));
    document.querySelectorAll('.nav-menu').forEach((m) => m.classList.toggle('has-active', !!m.querySelector('.nav-item.active')));
    const content = document.getElementById('content');
    delete content.dataset.page;
    content.innerHTML = '<div class="empty" style="padding-top:80px;"><span class="spin"></span>　正在加载数据…</div>';
    const def = Pages[page];
    const employeeTitle = global.Workbench.employee() && { today:'我的工作', approval:'审批与进度', settings:'个人设置' }[page];
    document.getElementById('pgTitle').textContent = employeeTitle || def.title || page;
    const guideIds = new Set(['today','matters','rdq','sqm','qtools','report','qmsSurvey','qmsManual','qmsProc',
      'companyLibrary','qualityQuestions','growth','settings','spc','benefit','market','arch','mobile','init','aiwb','qrqc','approval']);
    const guide = page === 'projects' ? 'eightd' : page === 'issues' ? 'problem' : guideIds.has(page) ? page : '';
    document.getElementById('moduleHelp').href = page==='remoteKnowledge' ? 'remote-knowledge-help.html' : 'platform-help.html#'+(guide ? 'guide-'+guide : 'guides');
    global.XiaoZhi.setPage(employeeTitle || def.title || page);
    document.getElementById('pgSub').textContent = employeeTitle ? '' : def.sub || '';
    if (location.hash.slice(1) !== page) history[opts.replace ? 'replaceState' : 'pushState'](null,'','#'+page);
    try {
      const html = await def.render();
      if (request !== pageRequest) return;
      content.innerHTML = html;
      content.dataset.page = page;
      content.scrollTop = 0;
      decorateFooter();
      if (def.mount) def.mount();
      void global.WorkbenchNotices?.refresh();
      if (page === 'aiwb' && window.renderChat) window.renderChat();
    } catch (e) {
      if (request !== pageRequest) return;
      console.error(e);
      content.innerHTML = `<div class="card"><div class="card-hd"><span class="t">页面加载失败</span></div>
        <div style="color:#e5484d;font-size:12.5px;line-height:1.9;">${esc(e.message)}</div>
        <div style="margin-top:10px;">${act('重试', 'refreshPage', {}, 'btn btn-primary')}${act('检查服务状态', 'healthCheck', {}, 'btn')}</div></div>`;
    }
  }
  async function refresh() { await loadBootstrap(); await go(State.page); }
  global.AppRefresh = refresh;
  global.AppGo = go;

  function dataCounts(counts, labels) {
    return Object.entries(counts).filter(([, count]) => count > 0).map(([key, count]) => [labels[key], count + ' 条']);
  }

  /** 确认弹窗：返回 Promise<boolean>（rows 为 [label, value] 列表，便于核对要点） */
  function askConfirm(title, rows, note, options = {}) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (done) return; done = true; resolve(v); };
      const dialog = modal({
        width: 'narrow',
        title: '确认 · ' + title,
        sub: options.sub ?? '请核对下面这套设置',
        onClose: () => finish(false),
        body: (rows || []).map(([k, v]) =>
          `<div style="display:flex;gap:10px;font-size:12.5px;line-height:2;border-bottom:1px dashed #eef1f6;">
             <div style="width:64px;flex:0 0 64px;color:#8791a5;">${esc(k)}</div>
             <div style="flex:1;color:#16233c;font-weight:600;word-break:break-all;">${esc(v)}</div>
           </div>`).join('') +
          (note ? `<div style="font-size:11.5px;color:#8791a5;line-height:1.9;margin-top:10px;">${esc(note)}</div>` : ''),
        footer: `<button class="btn" data-confirm="0">取消</button><button class="btn ${options.danger ? 'qms-confirm-remove' : 'btn-primary'}" data-confirm="1">${esc(options.label || '确认应用')}</button>`,
      });
      dialog.addEventListener('click', (e) => {
        const b = e.target.closest('[data-confirm]');
        if (!b) return;
        finish(b.getAttribute('data-confirm') === '1');
        closeModal();
      });
      dialog.querySelector('[data-confirm="0"]')?.focus();
    });
  }

  async function loadBootstrap() {
    try {
      State.bootstrap = await API.bootstrap();
      const cfg = (State.bootstrap.settings || {}).llm || {};
      const chip = document.getElementById('chipModel');
      chip.textContent = cfg.hasApiKey ? (cfg.model || '模型已配置') : '模型未配置';
      chip.className = 'ds-chip' + (cfg.hasApiKey ? '' : ' err');
      const st = document.getElementById('chipStatus');
      st.textContent = '服务正常';
      st.className = 'ds-chip';
      const counts = State.bootstrap.counts || {};
      const badge = document.getElementById('badgeTodo');
      const todos = (State.bootstrap.todos || []).length;
      if (badge) { if (todos) { badge.style.display = ''; badge.textContent = todos; } else badge.style.display = 'none'; }
      const pinfo = Object.entries(counts).map(([k, v]) => k + ' ' + v).join(' · ');
      document.getElementById('pgSub').title = pinfo;
      const org = State.bootstrap.org || {};
      const navOrg = document.getElementById('navOrg');
      if (navOrg) navOrg.textContent = [org.company, org.dept].filter(Boolean).join(' · ') || '未设置组织名称';
      const brandNow = (typeof State.bootstrap.brand === 'string' && State.bootstrap.brand.trim()) || '全质开源质量平台';
      const brandEl = document.getElementById('brandName');
      if (brandEl) { brandEl.textContent = brandNow; brandEl.title = brandNow; }
      const initials = Array.from(brandNow)[0] || '全';
      const iconEl = document.querySelector('.logo-icon');
      if (iconEl) iconEl.textContent = initials;
      const favicon = document.getElementById('brandIcon');
      if (favicon && favicon.dataset.initials !== initials) {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="20" fill="#0b3ea8"/><text x="50" y="68" font-size="58" text-anchor="middle" fill="white" font-family="sans-serif">' + esc(initials) + '</text></svg>';
        favicon.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
        favicon.dataset.initials = initials;
      }
      if (document.title !== brandNow) document.title = brandNow;
      try { window.localStorage.setItem('qip-real-workbench.brand', brandNow); } catch (e) { /* 隐私模式忽略 */ }
      // 本发行版固定为中小企业版：不再有版式切换
      SetState.scale = 'sme';
      const navA = document.getElementById('navAnalysis');
      const navQ = document.getElementById('navQms');
      if (navA) navA.style.display = 'none';
      if (navQ) navQ.style.display = '';
    } catch (e) {
      const st = document.getElementById('chipStatus');
      st.textContent = '服务不可用';
      st.className = 'ds-chip err';
      toast('无法连接本地服务：' + e.message, 'err', 9000);
    }
  }

  /* ==================================================================
     对话（智能体）
     ================================================================== */
  global.AskConfirm = askConfirm;
  const Chat = global.Chat;


  function updateChatMeta() {
    const meta = document.getElementById('chatMeta');
    if (meta) meta.textContent = Chat.messages.length ? Chat.messages.length + ' 条消息' : '新会话';
  }

  let renderTimer = null;
  function scheduleChatRender() {
    if (renderTimer) return;
    renderTimer = requestAnimationFrame(() => { renderTimer = null; const b = document.getElementById('chatBody'); if (b && global.renderChat) global.renderChat(); });
  }
  function scrollBottom(force) {
    const b = document.getElementById('chatBody');
    if (!b) return;
    const near = b.scrollHeight - b.scrollTop - b.clientHeight < 160;
    if (force || near) b.scrollTop = b.scrollHeight;
  }

  async function send(text) {
    if (Chat.busy) { toast('正在生成中，请先等待或点击停止', 'warn'); return; }
    const q = String(text || '').trim();
    if (!q) return;
    if (!State.bootstrap || !(State.bootstrap.settings.llm || {}).hasApiKey) {
      toast('尚未配置大模型 API Key，正在跳转设置页…', 'warn');
      setTimeout(() => go('settings'), 600);
      return;
    }
    if (State.page !== 'aiwb') { await go('aiwb'); }
    const input = document.getElementById('chatInput');
    if (input) { input.value = ''; input.style.height = 'auto'; }

    const history = Chat.messages.filter((m) => m.content && m.state !== 'incomplete').map(({ role, content }) => ({ role, content }));
    Chat.messages.push({ role: 'user', content: q, ts: Date.now() });
    const am = { role: 'assistant', content: '', pending: [], ts: Date.now() };
    Chat.messages.push(am);
    await deliverWorkbench(am, (options) => API.answer('/qip-real-workbench/api/chat/stream', {
      text: q, sessionId: Chat.sessionId, history,
    }, am, options));
  }

  async function deliverWorkbench(message, run) {
    if (Chat.busy) return;
    Chat.busy = true;
    const controller = new AbortController();
    Chat.ctrl = controller;
    const render = () => { scheduleChatRender(); scrollBottom(); };
    updateChatMeta();
    try {
      await run({
        field: 'content', signal: controller.signal, render,
        onAction: ({ id, name, label, plugin, args }) => {
          message.pending.push({ id, tool: name, label, plugin, args });
          toast('有一个动作需要您确认：' + label, 'warn', 6000);
        },
      });
    } finally {
      Chat.busy = false;
      Chat.ctrl = null;
      render();
      updateChatMeta();
      loadBootstrap().catch(() => {});
    }
  }

  /* ==================================================================
     动作表
     ================================================================== */
  /** 把纯文本（Markdown）下载成文件 */
  function downloadText(filename, text) {
    const blob = new Blob(['\ufeff' + String(text || '')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = String(filename || 'export.md').replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('已下载：' + a.download, 'ok');
  }

  async function showEmployeeIssue(row) {
    const attachment = row.assigned || row.submitted ? await API.get('/qip-real-workbench/api/workbench/attachments',{issueId:row.id}) : null;
    const entries = [
      ['状态', esc(row.status || '—')], ['责任人', esc(row.owner || '待指派')],
      ['车间 / 工位', esc([row.workshop, row.station].filter(Boolean).join(' / ') || '—')],
      [row.warning && !row.assigned && !row.submitted ? '预警内容' : '异常描述', esc(row.description || '—'), true],
    ];
    if (row.reporterName) entries.splice(2,0,['上报人',esc(row.reporterName)]);
    if (row.containment) entries.push(['临时措施', esc(row.containment), true]);
    if (row.verifyResult) entries.push(['验证结果', esc(row.verifyResult), true]);
    const notes = (row.history || []).slice().reverse().map((item) => '<div class="qip-business-event"><div><b>' +
      esc(item.action) + '</b><p class="wb-history-note">' + esc(item.note || '') + '</p></div><small>' +
      esc(item.user) + ' · ' + esc(dt(item.ts)) + '</small></div>').join('');
    modal({
      title: row.title, sub: row.id,
      body: infoGrid(entries) + QualityWorkflow.caseReviewMarkup(row) + (attachment ? global.EmployeeData.issueFiles(row,attachment.files) : '') + (notes ? '<h4>处理记录</h4>' + notes : ''),
      footer: act('问小质','issueRootCause',{id:row.id},'btn') +
        (row.canAddNote ? act(row.canUpdateProgress ? '更新整改进度' : '补充处理记录','employeeIssueProgress',{id:row.id},'btn btn-primary') : '') +
        (row.canRequestReview ? act('提交验收','caseReviewRequest',{id:row.id},'btn btn-primary') : '') +
        act('关闭','__closeModal',{},'btn'),
    });
  }

  const Actions = global.Actions = {
    configureModelData: async () => {
      const api = '/qip-real-workbench/api/settings/model-data';
      const {mode} = await API.get(api);
      const dialog=modal({width:'narrow',title:'模型数据权限',
        body:'<form id="qip-model-policy"><p>只在企业允许配置的模型处理工单、文件和客户资料时启用。服务由 DSH 选择，可能在企业网络之外。</p>'+
          '<label>处理模式<select class="inp" name="mode"><option value="local">仅本地检索和台账</option><option value="approved">允许配置的模型处理企业数据</option></select></label>'+
          '<label>启用时输入「允许模型处理」<input class="inp" name="confirm" autocomplete="off"></label>'+
          '<button type="submit" class="btn btn-primary">保存</button><p role="status"></p></form>'});
      const form=dialog.querySelector('form');
      form.elements.mode.value=mode;
      form.onsubmit=async(event)=>{
        event.preventDefault();
        const button=form.querySelector('button');
        button.disabled=true;
        try {
          await API.put(api,{mode:form.elements.mode.value,confirm:form.elements.confirm.value.trim()});
          closeModal(); await refresh();
        } catch(error) { form.querySelector('[role="status"]').textContent=error.message; }
        finally { button.disabled=false; }
      };
    },
    ...QualityWorkflow.actions,
    ...RemoteKnowledge.actions,
    switchWorkbench: () => global.Workbench.switchDialog(),
    openCompanyEntry: () => go('employeeLogin'),
    employeeUpload: (a) => global.EmployeeData.upload(a),
    employeeResumeUpload: () => global.EmployeeData.resumeUpload(),
    employeeDataFromModal: () => {closeModal();return go('employeeData');},
    employeeApi: () => global.EmployeeData.showApi(),
    employeeApiRotate: () => global.EmployeeData.rotate(),
    employeeApiRevoke: () => global.EmployeeData.revoke(),
    employeeFeatures: () => global.EmployeeData.showFeatures(),
    employeeMatters: ({ view }) => {
      global.Workbench.setView(view);
      Object.assign(global.MatterFilter, { status: view === 'assigned' ? 'open' : '', sev:'', ws:'', q:'', page:1 });
      return go('matters');
    },
    /* ---------- 今天 / 小质 / 事项 ---------- */
    toggleXiaozhi: () => global.XiaoZhi.toggle(),
    openXiaozhi: () => global.XiaoZhi.open(),
    tdAsk: (a) => global.XiaoZhi.ask(a.q),
    tdFilter: (a) => { if (global.TodayApi) global.TodayApi.filter(a || {}); },

    /* ---------------- 质量工具台（初学者友好版） ---------------- */
    qtoolsGrp: (a) => { if (global.QToolsViewApi) global.QToolsViewApi.grp((a && a.grp) || 'all'); },
    qtoolsSearch: () => { if (global.QToolsViewApi) global.QToolsViewApi.search(); },
    qtoolsRun: (a) => { if (global.QToolsViewApi) global.QToolsViewApi.run(a.key, a.name); },
    qtoolsAsk: (a) => { if (global.QToolsViewApi) global.QToolsViewApi.ask(a.name); },
    tdSearch: () => { if (global.TodayApi) global.TodayApi.search(); },
    tdBrief: async () => {
      modal({ width: 'wide', title: '🤖 今天的完整晨报', sub: '全部数字来自本机数据库实时计算', body: loadingBlock('正在汇总…') });
      try {
        const r = await API.get('/qip-real-workbench/api/kpi/morning');
        modal({ width: 'wide', title: '🤖 今天的完整晨报', sub: '数据截至 ' + ((r.snapshot && r.snapshot.dataAt) || ''), body: '<div style="font-size:12.5px;line-height:1.9;">' + md(r.markdown || '（暂无内容）') + '</div>', footer: act('关闭', '__closeModal', {}, 'btn') });
      } catch (e) { modal({ width: 'narrow', title: '生成失败', body: esc(e.message) }); }
    },
    cockpitKb: async (a) => {
      try {
        const r = await API.get('/qip-real-workbench/api/knowledge/' + encodeURIComponent(a.id)).catch(async () => {
          const list = await API.get('/qip-real-workbench/api/knowledge', { limit: 300 });
          const row = (list.rows || []).filter((x) => x.id === a.id)[0];
          return { ok: true, row: row };
        });
        const d = (r && (r.row || r.knowledge)) || {};
        if (!d.title) return toast('没找到这条知识', 'warn');
        UI.modal({
          title: UI.esc(d.title),
          sub: (d.type || '经验卡') + ' · ' + UI.esc(d.author || '') + ' · ' + UI.dt(d.createdAt),
          width: 'dm-wide',
          body: '<pre class="md-pre">' + UI.esc(d.content || d.summary || '') + '</pre>',
          footer: (d.tags || []).length ? (d.tags || []).map((t) => UI.tag(t, 'blue')).join(' ') : '',
        });
      } catch (e) { toast('打开失败：' + e.message, 'err'); }
    },
    cockpitSampleCsv: () => {
      const head = '特性编号,测量值,批次,时间\n';
      const rows = [];
      for (let i = 0; i < 20; i++) rows.push('CT-A01,' + (12 + (Math.random() - 0.5) * 0.1).toFixed(3) + ',B' + (2611 + i) + ',' + new Date(Date.now() - i * 3600e3).toISOString());
      downloadText('示例测量数据.csv', head + rows.join('\n'));
    },
    refreshPage: async () => { await refresh(); },
    __closeModal: () => closeModal(),
    goto: (a) => go(a.page),
    openThanks: () => {
      if (!global.Thanks || !global.Thanks.modalHtml) return;
      UI.modal({
        title: '致谢',
        body: global.Thanks.modalHtml(),
        width: 'narrow',
        footer: UI.act('关闭', '__closeModal', {}, 'btn'),
      });
    },
    refreshPage: () => refresh(),
    healthCheck: async () => {
      try { const h = await API.health(); modal({ width: 'narrow', title: '服务状态', body: infoGrid(Object.entries(h.counts).map(([k, v]) => [k, v]).concat([['服务', h.service], ['版本', h.version], ['运行时长', h.uptime], ['数据目录', h.dataDir], ['模型已配置', h.llmConfigured ? '是' : '否']])) }); }
      catch (e) { toast('服务不可用：' + e.message, 'err'); }
    },
    openSearch: () => {
      modal({
        width: 'narrow', title: '🔍 全局 AI 提问', sub: '输入自然语言或 @插件 定向查询',
        body: `<input class="inp" id="gsInput" placeholder="例如：@MES 查昨日二车间报废 / 分析充电口盖间隙超差" style="font-size:13px;padding:10px 12px;" onkeydown="if(event.key==='Enter')Actions.gsGo()"/>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('去提问', 'gsGo', {}, 'btn btn-primary')}`,
      });
      setTimeout(() => { const el = document.getElementById('gsInput'); if (el) el.focus(); }, 50);
    },
    gsGo: () => {
      const el = document.getElementById('gsInput');
      const q = el ? el.value.trim() : '';
      if (!q) return toast('请输入内容', 'warn');
      closeModal(); send(q);
    },
    profile: async () => {
      const s = State.bootstrap || (await API.bootstrap());
      const push = (s.settings || {}).push || {};
      const org = s.org || {};
      const orgName = org.company || '某制造型企业';
      const deptName = org.dept || '质量改进部门';
      modal({
        width: 'narrow', title: '当前用户', sub: orgName + ' · ' + deptName,
        body: infoGrid([
          ['身份', '我（本机使用者）'], ['部门', deptName],
          ['权限', '质量改进工程师（可发起审批、发现问题、推进 8D）'],
          ['AI 晨报推送', '每日 07:30 · ' + ((push.channels || []).join(' + ') || '企微 + 邮件')],
          ['判异预警', 'ABC 级质量问题实时推送'],
          ['报告草稿默认汇报', '质量部部长'],
          ['数据范围', Object.entries(s.counts || {}).map(([k, v]) => k + ' ' + v).join(' · '), true],
        ]),
        footer: `${act('个性化设置', 'goto', { page: 'settings' }, 'btn btn-primary')}${act('企业基础信息', 'goto', { page: 'init' }, 'btn')}${act('关闭', '__closeModal', {}, 'btn')}`,
      });
    },

    /* ---------- 质量工具 ---------- */
    qtOpen: () => { global.QWizard.menu(); document.getElementById('qtOverlay').classList.add('show'); },
    qtClose: () => document.getElementById('qtOverlay').classList.remove('show'),
    qtPick: (a) => {
      document.getElementById('qtOverlay').classList.remove('show');
      if (a.w) global.QWizard.open(a.w);
      else Actions.aiQuick({ q: a.ai || ('请用「' + a.name + '」方法帮我分析当前的质量问题。') });
    },
    wzRun: (a) => global.QWizard.run(a.key),
    wzSample: (a) => { if (global.QWizard && global.QWizard.open) global.QWizard.open(a.key); },
    wzAi: (a) => {
      const w = global.QWizard.defs[a.key];
      closeModal();
      Actions.aiQuick({ q: '请用「' + (w ? w.title : a.key) + '」帮我分析：先查平台真实数据，再给出结论与下一步动作。' });
    },
    wzInterpret: (a) => {
      closeModal();
      Actions.aiQuick({ q: '这是我刚用工具 ' + a.tool + ' 算出的结果参数：' + a.args + '。请解读这个结果在质量改进上的含义，指出是否可判定，并给出下一步动作。' });
    },
    wzExport: () => { if (global.QWizard && global.QWizard.exportLast) global.QWizard.exportLast(); else toast('先点「▶ 计算」跑一次，再导出', 'warn'); },

    /* ---------- 对话 ---------- */
    chatSend: () => { const el = document.getElementById('chatInput'); send(el ? el.value : ''); },
    chatStop: () => { if (Chat.ctrl) { Chat.ctrl.abort(); toast('已请求停止生成', 'warn'); } else toast('当前没有正在生成的内容', 'warn'); },
    chatClear: () => { Chat.ctrl?.abort(); Chat.messages = []; Chat.sessionId = 's-' + Date.now(); renderChat(); updateChatMeta(); toast('已开始新会话', 'ok'); },
    chatHistory: async () => {
      const r = await API.get('/qip-real-workbench/api/chats');
      const rows = r.rows || [];
      modal({
        width: 'narrow', title: '历史会话', sub: '共 ' + rows.length + ' 个',
        body: rows.length ? rows.map((c) => `<div class="list-row" data-act="chatLoad" data-args='${esc(JSON.stringify({ id: c.id }))}'><div style="flex:1;"><b>${esc(c.title || c.id)}</b><div style="font-size:11px;color:#8791a5;">${c.count} 条消息 · ${dt(c.updatedAt)}</div></div><span style="color:#1a56db;font-size:11px;">载入 ›</span></div>`).join('') : empty('暂无历史会话'),
      });
    },
    chatLoad: async (a) => {
      const r = await API.get('/qip-real-workbench/api/chats/' + encodeURIComponent(a.id));
      if (!r.row) return toast('会话不存在', 'err');
      Chat.sessionId = a.id;
      Chat.messages = r.row.messages || [];
      closeModal(); renderChat(); updateChatMeta(); toast('已载入历史会话', 'ok');
    },
    quickAsk: async (a) => { await go('aiwb'); send(a.q); },
    aiQuick: async (a) => { await go('aiwb'); send(a.q); },
    xzDecision: (args) => global.XiaoZhi.decide(args),
    chatResume: ({ i }) => {
      const message = Chat.messages[i];
      if (message?.answerId) return deliverWorkbench(message, (options) => API.resumeAnswer(message, options));
    },
    confirmAction: async (a) => {
      try {
        const r = await API.post('/qip-real-workbench/api/chat/confirm', { id: a.id });
        const m = Chat.messages[a.i];
        if (m) { m.pending = (m.pending || []).filter((p) => p.id !== a.id); m.content += `\n\n> ✅ 已人工确认并执行「${r.label || ''}」：${r.summary || (r.ok ? '执行成功' : '执行失败')}`; }
        toast(r.ok ? '已确认执行：' + (r.summary || '') : '执行失败：' + (r.error || ''), r.ok ? 'ok' : 'err');
        renderChat(); loadBootstrap();
      } catch (e) { toast('执行失败：' + e.message, 'err'); }
    },
    rejectAction: async (a) => {
      try {
        await API.post('/qip-real-workbench/api/chat/reject', { id: a.id, reason: '用户拒绝' });
        const m = Chat.messages[a.i];
        if (m) { m.pending = (m.pending || []).filter((p) => p.id !== a.id); m.content += `\n\n> ⛔ 已拒绝执行该动作。`; }
        toast('已拒绝该动作', 'warn'); renderChat();
      } catch (e) { toast(e.message, 'err'); }
    },

    /* ---------- 驾驶舱 ---------- */
    morningReport: async () => {
      modal({ width: 'wide', title: '🤖 AI 质量晨报', sub: '全部数字来自平台插件实时查询', body: loadingBlock('正在汇总…') });
      try {
        const r = await API.get('/qip-real-workbench/api/kpi/morning');
        modal({ width: 'wide', title: '🤖 AI 质量晨报', sub: '数据截至 ' + (r.snapshot && r.snapshot.dataAt || ''), body: `<div style="font-size:12.5px;line-height:1.9;">${md(r.markdown)}</div>`, footer: `${act('让 AI 深入分析', 'morningAi', {}, 'btn btn-ai')}${act('关闭', '__closeModal', {}, 'btn')}` });
      } catch (e) { modal({ width: 'narrow', title: '生成失败', body: esc(e.message) }); }
    },
    morningAi: () => { closeModal(); Actions.aiQuick({ q: '请基于晨报数据做深入分析：指出今天最该处理的 3 件事，每件给出责任人、时限和验证方式' }); },
    todoDone: async (a) => {
      await API.put('/qip-real-workbench/api/todos/' + encodeURIComponent(a.id), { done: true });
      toast('已完成', 'ok'); refresh();
    },

    /* ---------- 问题库 ---------- */
    issueDetail: async (a) => {
      const r = await API.get('/qip-real-workbench/api/issues/' + encodeURIComponent(a.id));
      const x = r.row; if (!x) return toast('问题不存在', 'err');
      if (global.Workbench.employee()) return showEmployeeIssue(x);
      // 工位串里可能已带车间名前缀（如「四车间三线·充电口盖安装」），避免重复拼
      const wsName = x.workshop || '';
      const stName = x.station || '';
      const stClean = wsName && stName.indexOf(wsName) === 0 ? stName.slice(wsName.length).replace(/^[·\-\s/]+/, '') : stName;
      modal({
        width: 'wide', title: '⚠️ ' + esc(x.id) + '　' + esc(x.title), sub: esc((x.model || '') + ' · ' + wsName + (stClean ? ' · ' + stClean : '')),
        body: infoGrid([
          ['产品', esc(x.model || '—')], ['车间 / 工位', esc(wsName + (stClean ? ' / ' + stClean : ''))],
          ['来源', tag(x.source || '—', 'purple')], ['等级', tag(x.severity, x.severity === 'A' ? 'red' : 'orange')],
          ['状态', esc(x.status || '—')], ['责任人', esc(x.owner || '—')],
          ['上报人', esc(x.reporterName || '—')],
          ['关联项目', x.projectId ? tag(x.projectId, 'blue') : '—'], ['AI 相似度', Number.isFinite(x.aiSimilarity) ? x.aiSimilarity.toFixed(2) : '—'],
          ['批次',esc(x.batch || '—')],['发生时间',esc(dt(x.occurredAt || x.createdAt))],['关闭时间', x.closedAt ? dt(x.closedAt) : '—'],
          ['问题描述', esc(x.description || '—'), true],
          ['检测方式', esc(x.detectMethod || '—'), true],
          ...(x.sourceFiles?.length ? [['原件依据', x.sourceFiles.map((file) =>
            '<a href="/qip-real-workbench/api/enterprise-kb/files/'+encodeURIComponent(file.id)+'" download>'+esc(file.name)+'</a>' +
            esc([file.sheet,file.line && '第 '+file.line+' 行',file.part && '片段 '+file.part].filter(Boolean).map((part)=>' · '+part).join(''))).join('<br>'),true]] : []),
        ]) + QualityWorkflow.caseReviewMarkup(x,true),
        footer: `${act('AI 根因分析', 'issueRootCause', { id:x.id }, 'btn btn-ai')}
                 ${act('升级为 8D 项目', 'projectFromIssue', { id: x.id }, 'btn btn-primary')}
                 ${x.projectId ? act('查看项目', 'projectDetail', { id: x.projectId }, 'btn') : ''}
                 ${x.review?.state==='pending' ? act('处理验收','caseReviewDecision',{id:x.id},'btn btn-primary') : ''}
                 ${x.status!=='已关闭' && x.review?.state!=='pending' ? act('更新状态','issueUpdateDlg',{id:x.id},'btn') + act('指派与预警','issueAssignment',{id:x.id},'btn') : ''}
                 ${act('关闭', '__closeModal', {}, 'btn')}`,
      });
    },
    issueAssignment: async ({ id }) => {
      const base = '/qip-real-workbench/api/';
      const [{ row }, { accounts }] = await Promise.all([API.get(base+'issues/'+encodeURIComponent(id)), API.get(base+'signing/accounts')]);
      const options = [{ value:'', label:'待指派' }, ...(!global.Signing.state.configured ? [{value:'local',label:'本机使用者'}] : []),
        ...accounts.map((p)=>({value:p.memberId,label:p.name+' · '+(p.workshop||p.username)}))];
      const canPublish = ['A','B'].includes(row.severity) && row.status !== '已关闭' && !!row.workshop;
      modal({
        title: '指派与车间预警', sub: row.title,
        body: '<div class="qip-business-form"><label class="qip-business-field full">指派给员工' +
          UI.input('ownerMemberId', row.ownerMemberId || '', { type:'select', options }) + '</label>' +
          '<label class="qip-business-field full">整改截止日期'+UI.input('dueAt',String(row.dueAt||'').slice(0,10),{type:'date'})+'</label>' +
          (canPublish ? '<div class="full">' + UI.input('workshopWarning', !!row.workshopWarning, { type:'checkbox', label:'向'+row.workshop+'发布 A/B 级预警' }) + '</div>' +
          '<label class="qip-business-field full">预警内容（与事项标题一起公开）' + UI.input('warningMessage', row.warningMessage || '',
            { type:'textarea', rows:3, placeholder:'写清需知晓的风险和现场处理要求' }) + '</label>' : '') + '</div>',
        footer: act('取消','__closeModal',{},'btn') + act('保存','issueAssignmentSave',{id,owner:row.owner},'btn btn-primary'),
      });
    },
    issueAssignmentSave: async ({ id, owner }) => {
      const values = UI.readForm(document.querySelector('.dm-panel'));
      await API.put('/qip-real-workbench/api/issues/'+encodeURIComponent(id), {...values, owner:values.ownerMemberId ? owner : '待指派'});
      closeModal(); toast('指派与预警已保存','ok'); await refresh();
    },
    employeeIssueProgress: async ({ id }) => {
      const { row } = await API.get('/qip-real-workbench/api/issues/'+encodeURIComponent(id));
      if (!row.canAddNote) return;
      const options = ['整改中', 'QRQC 跟踪', '监控中'];
      const progress = row.canUpdateProgress
        ? '<label class="qip-business-field full">在办状态' + UI.input('status', options.includes(row.status) ? row.status : '整改中', { type:'select', options }) + '</label>' +
          '<label class="qip-business-field full">临时措施' + UI.input('containment', row.containment || '', { type:'textarea', rows:2 }) + '</label>' +
          '<label class="qip-business-field full">验证结果' + UI.input('verifyResult', row.verifyResult || '', { type:'textarea', rows:2 }) + '</label>'
        : '';
      modal({
        title:row.canUpdateProgress ? '更新整改进度' : '补充处理记录', sub:row.title,
        body:'<div class="qip-business-form">'+progress+'<label class="qip-business-field full">补充说明' +
          UI.input('note','',{type:'textarea',rows:3,placeholder:'记录现场进展、证据编号或待确认事项'})+'</label></div>',
        footer: act('取消','__closeModal',{},'btn') + act('保存','employeeIssueSave',{id},'btn btn-primary'),
      });
    },
    employeeIssueSave: async ({ id }) => {
      const values = UI.readForm(document.querySelector('.dm-panel'));
      await API.put('/qip-real-workbench/api/issues/'+encodeURIComponent(id), values);
      closeModal(); toast('处理记录已保存','ok'); await refresh();
    },
    issueRootCause: ({id}) => {
      closeModal();
      const instruction = global.Workbench.employee() ? '请根据我可见的记录，给出待核实的根因、验证方法和临时措施。'
        : '请结合事项原件、真实数据和相关案例，给出按证据排序的根因假设、验证办法和临时围堵建议。';
      return global.XiaoZhi.ask('分析事项 '+id+' 的根因。'+instruction,{issueId:id});
    },
    issueUpdateDlg: async (a) => {
      const { row } = await API.get('/qip-real-workbench/api/issues/'+encodeURIComponent(a.id));
      closeModal();
      modal({
        width: 'narrow', title: '更新问题', sub: a.id,
        body: `<div class="form-row"><div class="fl">状态</div><div class="fc">${UI.input('status', row.status, { type: 'select', options: [...new Set([row.status,'整改中','QRQC 跟踪','监控中', ...(row.reviewRequired?[]:['已关闭'])].filter(Boolean))] })}</div></div>
               <div class="form-row"><div class="fl">责任人</div><div class="fc">${UI.input('owner', row.owner || '', {})}</div></div>
               <div class="form-row"><div class="fl">等级</div><div class="fc">${UI.input('severity',row.severity || 'B',{type:'select',options:['A','B','C']})}</div></div>
               <div class="form-row"><div class="fl">根因</div><div class="fc">${UI.input('rootCause', row.rootCause || '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">围堵/临时措施</div><div class="fc">${UI.input('containment', row.containment || '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">验证结果</div><div class="fc">${UI.input('verifyResult', row.verifyResult || '', { type: 'textarea', rows: 2 })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('保存', 'issueSave', { id: a.id }, 'btn btn-primary')}`,
      });
    },
    issueSave: async (a) => {
      const body = UI.readForm(document.querySelector('.dm-panel'));
      await API.put('/qip-real-workbench/api/issues/' + encodeURIComponent(a.id), body);
      closeModal(); toast('已保存', 'ok'); refresh();
    },
    newIssue: async (options = {}) => {
      const employee = global.Workbench.employee();
      const fromChat = employee && options.fromChat === true;
      if (employee && !await global.EmployeeOutbox.beforeIssue()) return;
      const workshop = employee && global.Signing.state.actor?.workshop;
      const products = fromChat ? [{value:'',label:'请选择涉及产品'},...PD(),{value:'__pending_product__',label:'待确认'}] : PD();
      const dialog = modal({
        width: 'narrow', title: fromChat ? '小质 · 核对异常上报' : employee ? '上报异常' : '发现问题',
        sub: fromChat ? '核对异常现象、车间和产品，照片随事项提交' : employee ? '' : '保存时会自动做同构去重与相似案例匹配',
        body: `${employee ? global.EmployeeOutbox.markup() : ''}<div class="form-row"><div class="fl">问题简述 *</div><div class="fc">${UI.input('title', '', { placeholder: '一句话描述' })}</div></div>
               <div class="form-row"><div class="fl">详细描述</div><div class="fc">${UI.input('description', '', { type: 'textarea', rows: 3, placeholder: '现象、量化数据、发生时间、涉及批次/台数' })}</div></div>
               <div class="form-row"><div class="fl">产品${fromChat?' *':''}</div><div class="fc">${UI.input('model', fromChat ? '' : PD()[0], { type: 'select', options: products })}</div></div>
               <div class="form-row"><div class="fl">车间</div><div class="fc">${workshop ? esc(workshop) : UI.input('workshop', employee ? '' : WS()[3], { type: 'select', options: employee ? [{value:'',label:'请选择车间'},...WS()] : WS() })}</div></div>
               <div class="form-row"><div class="fl">工位</div><div class="fc">${UI.input('station', '', {})}</div></div>
               <div class="form-row"><div class="fl">批次</div><div class="fc">${UI.input('batch','',{})}</div></div>
               <div class="form-row"><div class="fl">发生时间</div><div class="fc">${UI.input('occurredAt','',{type:'datetime-local'})}</div></div>
               <div class="form-row"><div class="fl">来源</div><div class="fc">${UI.input('source', '现场', { type: 'select', options: ['现场', 'MES', 'AI 质检', '检验', '市场'] })}</div></div>
               <div class="form-row"><div class="fl">等级</div><div class="fc">${UI.input('severity', 'B', { type: 'select', options: [{ value: 'A', label: 'A（安全/法规/已流出）' }, { value: 'B', label: 'B（批量风险）' }, { value: 'C', label: 'C（个案）' }] })}</div></div>
               ${employee ? '' : `<div class="form-row"><div class="fl">责任人</div><div class="fc">${UI.input('owner', '', {})}</div></div>
               <div class="imp-hint" style="margin:14px 0 0;">
                 <span class="big">📱 可以手机拍拍拍导入问题</span>
                 <span class="imp-sub">批量时也可直接用 Excel / CSV 一键导入，表头写「问题描述、产品、车间、工位、来源、等级、责任人」即可。</span>
               </div>`}`,
          footer: `${act('取消', '__closeModal', {}, 'btn')}${fromChat?'':act('批量导入问题', 'importFile', { target: 'issues' }, 'btn')}${act(fromChat?'确认上报':employee?'提交上报':'保存并查重', 'issueCreate', {}, 'btn btn-primary')}`,
          onClose: fromChat ? () => global.XiaoZhi.syncReportPhotos() : undefined,
      });
      if (fromChat) {
        dialog.dataset.xiaozhiReport='true';
        await global.EmployeeOutbox.mount(dialog,{key:global.EmployeeOutbox.chatKey,initial:options.initial,requireScope:true});
      } else if (employee) await global.EmployeeOutbox.mount(dialog);
    },
    issueCreate: async () => {
      if (global.Workbench.employee()) {
        const dialog = document.querySelector('.dm-overlay.show');
        const result = await global.EmployeeOutbox.submitIssue(dialog);
        if (!result) return;
        const stillOpen = dialog.isConnected;
        if (stillOpen) closeModal();
        toast('已写入'+result.receipt.destination+' · '+result.row.id,'ok',6000);
        if (dialog.dataset.xiaozhiReport==='true') {
          global.XiaoZhi.reportReceipt(result);
          void global.WorkbenchNotices?.refresh();
          return;
        }
        await refresh();
        if (stillOpen) return showEmployeeIssue(result.row);
        return;
      }
      const body = UI.readForm(document.querySelector('.dm-panel'));
      if (!body.title) return toast('请填写问题简述', 'warn');
      try {
        const r = await API.post('/qip-real-workbench/api/issues', body);
        closeModal();
        const res = { 同构问题: r.去重检测?.疑似同构, 重复发生判定: r.定级建议, 知识库匹配: r.知识库匹配 };
        const dups = (res.同构问题 || []).filter((x) => x.相似度 >= 0.45);
        modal({
          width: 'wide', title: '✅ 已发现问题 ' + r.row.id, sub: '问题已写入质量问题库',
          body: (dups.length ? `<div style="border:1px solid #ffdcd9;background:#fff5f4;border-radius:8px;padding:10px 12px;margin-bottom:12px;">
              <b style="color:#e5484d;">⚠ 检测到 ${dups.length} 起同构问题（可能重复发生）</b>
              <div style="font-size:12px;color:#5e6b85;margin-top:6px;line-height:1.9;">${dups.map((d) => '· ' + esc(d.编号) + ' ' + esc(d.问题) + '（相似度 ' + d.相似度 + '，' + esc(d.状态) + '）').join('<br>')}</div>
              <div style="margin-top:6px;">${esc(res.重复发生判定 || '')}</div></div>` : '<div style="font-size:12.5px;color:#18a058;margin-bottom:10px;">✓ 未发现明显同构问题</div>') +
            (res.知识库匹配 && res.知识库匹配.length ? `<div style="font-size:12.5px;margin-bottom:6px;"><b>知识库匹配：</b></div>` + res.知识库匹配.map((k) => `<div class="list-row" data-act="kbDetail" data-args='${esc(JSON.stringify({ id: k.编号 }))}'><div style="flex:1;"><b>${esc(k.标题)}</b><div style="font-size:11px;color:#8791a5;margin-top:3px;">${esc((k.对策摘要 || '').slice(0, 100))}</div></div></div>`).join('') : ''),
          footer: `${act('升级为 8D 项目', 'projectFromIssue', { id: r.row.id }, 'btn btn-primary')}${act('让 AI 分析', 'issueAi', { id: r.row.id, title: body.title }, 'btn btn-ai')}${act('关闭', '__closeModal', {}, 'btn')}`,
        });
        refresh();
      } catch (e) { toast('发现问题失败：' + e.message, 'err'); }
    },
    issueAi: (a) => { closeModal(); Actions.aiQuick({ q: '针对新发现的问题 ' + a.id + '（' + a.title + '），请给出：①同构问题与重复发生判断 ②按置信度排序的根因假设与验证方法 ③临时围堵措施 ④是否需要升级为 8D 项目' }); },
    filterIssues: () => toast('列表已按条件显示全部问题', 'ok'),
    /* 问题清单：A/B/C 分类筛选与分组折叠 */
    issueSev: (a) => {
      if (global.issueView) { global.issueView.sev = a.sev || 'all'; if (a.sev && a.sev !== 'all') global.issueView.open[a.sev] = true; }
      refresh();
    },
    issueOpenAll: (a) => {
      if (global.issueView) ['A', 'B', 'C'].forEach((s) => { global.issueView.open[s] = !!a.open; });
      refresh();
    },

    /* ---------- 项目 ---------- */
    projectFromIssue: (a) => {
      closeModal();
      Actions.newProject({ issueId: a.id });
    },
    projectFromGroup: (a) => Actions.newProject({ issueId: a.ids[0], title: a.title + '（重复发生专项）', workshop: a.workshop, model: a.model }),
    newProject: async (pre) => {
      pre = pre || {};
      let issue = null;
      if (pre.issueId) { try { const r = await API.get('/qip-real-workbench/api/issues/' + encodeURIComponent(pre.issueId)); issue = r.row; } catch (e) {} }
      const members = (State.bootstrap && State.bootstrap.settings) ? null : null;
      modal({
        width: 'narrow', title: '创立改进项目（8D）', sub: '平台会按技能图谱自动推荐团队并生成阶段 SLA',
        body: `<div class="form-row"><div class="fl">项目名称 *</div><div class="fc">${UI.input('title', pre.title || (issue ? issue.title : ''), {})}</div></div>
               <div class="form-row"><div class="fl">来源问题</div><div class="fc">${UI.input('issueId', pre.issueId || '', { placeholder: '如 #QI-2026-0411' })}</div></div>
               <div class="form-row"><div class="fl">产品</div><div class="fc">${UI.input('model', pre.model || (issue && issue.model) || PD()[0], { type: 'select', options: PD() })}</div></div>
               <div class="form-row"><div class="fl">车间</div><div class="fc">${UI.input('workshop', pre.workshop || (issue && issue.workshop) || WS()[3], { type: 'select', options: WS() })}</div></div>
               <div class="form-row"><div class="fl">组长</div><div class="fc">${UI.input('owner', (issue && issue.owner) || '李雪', {})}</div></div>
               <div class="form-row"><div class="fl">等级</div><div class="fc">${UI.input('severity', (issue && issue.severity) || 'B', { type: 'select', options: ['A', 'B', 'C'] })}</div></div>
               <div class="form-row"><div class="fl">项目背景与目标</div><div class="fc">${UI.input('description', (issue && issue.description) || '', { type: 'textarea', rows: 3, placeholder: '含量化指标，如"超差率由 3.4% 降至 0.5% 以内"' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('立项（自动推荐团队）', 'projectCreate', {}, 'btn btn-primary')}`,
      });
    },
    projectCreate: async () => {
      const body = UI.readForm(document.querySelector('.dm-panel'));
      if (!body.title) return toast('请填写项目名称', 'warn');
      try {
        const r = await API.tool('project_create', body);
        const res = r.result || {};
        if (!r.ok) return toast(res.error || '立项失败', 'err');
        closeModal();
        modal({
          width: 'wide', title: '✅ 已立项 ' + res.项目编号, sub: '已生成阶段 SLA 并推送 D1–D3 待办',
          body: `<div style="font-size:12.5px;font-weight:700;margin-bottom:8px;">推荐团队（按技能图谱与车间经验匹配）</div>` +
            table(['姓名', '角色', '部门', '推荐理由'], res.团队推荐.map((t) => [t.姓名, t.角色, t.部门, t.推荐理由])) +
            `<div style="font-size:12.5px;font-weight:700;margin:14px 0 8px;">阶段 SLA 计划</div>` +
            table(['阶段', 'SLA', '交付物', '计划完成'], res.阶段SLA.map((s) => [s.阶段, s.SLA, s.交付物, s.计划完成])) +
            `<div style="font-size:12.5px;font-weight:700;margin:14px 0 8px;">已推送待办</div>` + res.已推送待办.map((t) => '· ' + esc(t)).join('<br>'),
          footer: `${act('AI 起草 D2（5W2H）', 'aiQuick', { q: '为项目 ' + res.项目编号 + ' 起草 D2 问题描述（5W2H），要求包含平台真实量化数据，并写入项目' }, 'btn btn-ai')}${act('关闭', '__closeModal', {}, 'btn')}`,
        });
        refresh();
      } catch (e) { toast('立项失败：' + e.message, 'err'); }
    },
    projectDetail: async (a) => {
      const r = await API.get('/qip-real-workbench/api/projects/' + encodeURIComponent(a.id));
      const p = r.row; if (!p) return toast('项目不存在', 'err');
      const STAGE_DEF = global.STAGE_DEF;
      const cur = STAGE_DEF.find((s) => s[0] === p.stage) || [];
      modal({
        width: 'wide', title: '🧩 ' + p.id + '　' + p.title, sub: '阶段 ' + p.stage + ' ' + (cur[1] || '') + ' · SLA ' + (cur[2] || '') + ' · 责任人 ' + p.owner,
        body: `<div class="stepper">${STAGE_DEF.map(([k, n]) => { const idx = STAGE_DEF.findIndex((x) => x[0] === p.stage); const i2 = STAGE_DEF.findIndex((x) => x[0] === k); return `<div class="st ${i2 < idx ? 'done' : i2 === idx ? 'on' : ''}" data-n="${i2 + 1}">${k}<br>${n}</div>`; }).join('')}</div>` +
          infoGrid([
            ['产品 / 车间', esc((p.model || '') + ' / ' + (p.workshop || ''))], ['等级', tag(p.severity, p.severity === 'A' ? 'red' : 'orange')],
            ['进度', p.progress + '%'], ['截止日期', day(p.dueAt) + (p.overdue ? '　' + tag('逾期 ' + p.overdueDays + ' 天', 'red') : '')],
            ['来源问题', esc(p.issueId || '—')], ['预估收益', (p.benefitEstimate || 0) + ' 万元'],
            ['验证进度', (p.verifyCount || 0) + '/' + (p.verifyTotal || 3)], ['AI 起草占比', Math.round((p.aiDraftRatio || 0) * 100) + '%'],
            ['项目描述', esc(p.description || '—'), true],
          ]) +
          (p.team && p.team.length ? `<div style="font-size:12.5px;font-weight:700;margin:14px 0 8px;">项目团队</div>` + table(['姓名', '角色', '部门', '推荐理由'], p.team.map((t) => [t.姓名, t.角色, t.部门, t.推荐理由 || ''])) : '') +
          ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'].filter((k) => p[k]).map((k) => `<div style="margin-top:12px;"><div style="font-size:12.5px;font-weight:700;">${k.toUpperCase()} 交付物</div><div style="font-size:12px;color:#33415c;line-height:1.9;margin-top:4px;white-space:pre-wrap;">${esc(String(p[k]).slice(0, 3000))}</div></div>`).join('') +
          (p.history && p.history.length ? `<div style="font-size:12.5px;font-weight:700;margin:14px 0 8px;">历史记录</div>` + table(['时间', '操作人', '动作', '说明'], p.history.slice(-10).reverse().map((h) => [dt(h.ts), esc(h.user), esc(h.action), esc(h.note || '')])) : ''),
        footer: `${p.closedAt ? '' : act('填写阶段交付物', 'projectAdvance', { id: p.id, stage: p.stage }, 'btn btn-primary')}
                 ${!p.closedAt && p.stage !== 'D8' ? act('推进下一阶段', 'projectAdvanceNext', { id: p.id }, 'btn') : ''}
                 ${act('AI 根因分析（D4）', 'aiQuick', { q: '针对项目 ' + p.id + '（' + p.title + '）做 D4 根因分析，给出因果图、5Why、按置信度排序的假设与 DOE 验证方案' }, 'btn btn-ai')}
                 ${!p.closedAt && p.stages?.D5?.done ? act('提交 D5 对策审批','newWorkflow',{projectId:p.id},'btn') : ''}
                 ${!p.closedAt && p.stage === 'D8' ? act('关闭项目（需确认）', 'projectCloseAsk', { id: p.id }, 'btn') : ''}
                 ${act('关闭', '__closeModal', {}, 'btn')}`,
      });
    },
    projectAdvance: (a) => {
      modal({
        width: 'narrow', title: '填写阶段交付物', sub: a.id,
        body: `<div class="form-row"><div class="fl">目标阶段</div><div class="fc">${UI.input('stage', a.stage, { type: 'select', options: global.STAGE_DEF.slice(0, global.STAGE_DEF.findIndex(([k]) => k === a.stage) + 1).map(([k, n]) => ({ value: k, label: k + ' ' + n })) })}</div></div>
               <div class="form-row"><div class="fl">该阶段交付物</div><div class="fc">${UI.input('content', '', { type: 'textarea', rows: 6, placeholder: '根因结论 / 对策内容 / 验证数据 …' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('保存交付物', 'projectAdvanceDo', { id: a.id }, 'btn btn-primary')}`,
      });
    },
    projectAdvanceNext: async (a) => {
      const r = await API.tool('project_advance', { id: a.id });
      if (!r.ok) return toast(r.result?.error || r.error || '推进失败', 'err');
      closeModal();
      toast('已推进至 ' + r.result.新阶段, 'ok');
      await Actions.projectDetail(a);
    },
    projectAdvanceDo: async (a) => {
      const body = UI.readForm(document.querySelector('.dm-panel'));
      if (!String(body.content || '').trim()) return toast('请填写交付物', 'warn');
      const r = await API.tool('project_advance', Object.assign({ id: a.id }, body));
      if (!r.ok) return toast(r.result.error || '推进失败', 'err');
      toast('阶段交付物已保存', 'ok');
      closeModal(); await Actions.projectDetail(a);
    },
    projectCloseAsk: (a) => {
      modal({
        width: 'narrow', title: '关闭改进项目', sub: '属于三类强制人工确认动作',
        body: `<div style="background:#fffbf2;border:1px solid #ffe0b2;border-radius:8px;padding:10px 12px;font-size:12px;line-height:1.8;color:#c8620a;margin-bottom:12px;">⚠ 关闭操作会：请先完成 D1 至 D7 并推进到 D8。结案会同时关闭来源问题，并归档为知识库历史案例。请填写关闭总结后确认。</div>` +
          `<div class="form-row"><div class="fl">关闭总结</div><div class="fc">${UI.input('summary', '', { type: 'textarea', rows: 4, placeholder: '根因、对策、验证效果（含量化数据）' })}</div></div>
           <div class="form-row"><div class="fl">核定收益（万元）</div><div class="fc">${UI.input('benefit', '', { type: 'number' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('确认关闭并归档', 'projectCloseDo', { id: a.id, requestId: crypto.randomUUID() }, 'btn btn-primary')}`,
      });
    },
    projectCloseDo: async (a) => {
      const body = UI.readForm(document.querySelector('.dm-panel'));
      const r = await API.post('/qip-real-workbench/api/actions/project_close', { requestId: a.requestId, args: { ...body, id: a.id } });
      if (!r.ok) return toast(r.result?.error || r.error || '关闭失败', 'err');
      closeModal(); toast('项目已关闭并归档案例 ' + (r.result.归档案例 || ''), 'ok'); refresh();
    },

    /* ---------- QRQC ---------- */
    newQrqc: () => {
      modal({
        width: 'narrow', title: '发起 QRQC', sub: 'A 级问题 2h 内必须响应',
        body: `<div class="form-row"><div class="fl">层级</div><div class="fc">${UI.input('level', '车间', { type: 'select', options: ['班组', '车间', '厂级'] })}</div></div>
               <div class="form-row"><div class="fl">车间</div><div class="fc">${UI.input('workshop', WS()[3], { type: 'select', options: WS() })}</div></div>
               <div class="form-row"><div class="fl">产品</div><div class="fc">${UI.input('model', PD()[0], { type: 'select', options: PD() })}</div></div>
               <div class="form-row"><div class="fl">议题 *</div><div class="fc">${UI.input('topic', '', {})}</div></div>
               <div class="form-row"><div class="fl">问题描述 *</div><div class="fc">${UI.input('problem', '', { type: 'textarea', rows: 3, placeholder: '含量化数据' })}</div></div>
               <div class="form-row"><div class="fl">临时措施</div><div class="fc">${UI.input('tempAction', '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">责任人</div><div class="fc">${UI.input('owner', '', {})}</div></div>
               <div class="form-row"><div class="fl">闭环期限（小时）</div><div class="fc">${UI.input('dueHours', 24, { type: 'number' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('发起并派工', 'qrqcCreate', {}, 'btn btn-primary')}`,
      });
    },
    qrqcCreate: async () => {
      const body = UI.readForm(document.querySelector('.dm-panel'));
      if (!body.topic || !body.problem) return toast('请填写议题与问题描述', 'warn');
      const r = await API.tool('qrqc_create', body);
      if (!r.ok) return toast(r.result.error || '发起失败', 'err');
      closeModal(); toast('已发起 ' + r.result.QRQC编号, 'ok'); refresh();
    },
    qrqcMinutes: async (a) => {
      const r = await API.get('/qip-real-workbench/api/qrqc/' + encodeURIComponent(a.id));
      const q = r.row; if (!q) return toast('记录不存在', 'err');
      modal({
        width: 'narrow', title: '生成 QRQC 纪要', sub: a.id + ' ' + (q.topic || ''),
        body: `<div style="font-size:12px;color:#5e6b85;line-height:1.9;margin-bottom:10px;">AI 将把会议内容结构化为「问题 / 临时措施 / 责任人 / 期限」四要素，并自动派工到个人待办。</div>
               <div class="form-row"><div class="fl">议题/问题</div><div class="fc">${UI.input('problem', q.problem || q.topic || '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">临时措施</div><div class="fc">${UI.input('tempAction', q.tempAction || '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">责任人</div><div class="fc">${UI.input('owner', q.owner || '', {})}</div></div>
               <div class="form-row"><div class="fl">期限（小时）</div><div class="fc">${UI.input('dueHours', q.dueHours || 24, { type: 'number' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('生成纪要并派工', 'qrqcMinutesDo', { id: a.id }, 'btn btn-primary')}`,
      });
    },
    qrqcMinutesDo: async (a) => {
      const f = UI.readForm(document.querySelector('.dm-panel'));
      const r = await API.tool('qrqc_minutes', { id: a.id, items: [{ problem: f.problem, tempAction: f.tempAction, owner: f.owner, dueHours: Number(f.dueHours) || 24 }] });
      if (!r.ok) return toast('生成失败', 'err');
      closeModal(); toast('纪要已生成并派工 ' + r.result.生成任务数 + ' 项', 'ok'); refresh();
    },
    voiceReport: (a) => {
      modal({
        width: 'narrow', title: '🎤 现场语音报问题', sub: '一句话 → 结构化问题单',
        body: `<div style="font-size:12px;color:#5e6b85;line-height:1.9;margin-bottom:10px;">直接口述或输入现场情况，平台自动识别产品/车间/工位/缺陷类别/等级，并匹配相似历史案例。</div>
               <div class="form-row"><div class="fl">现场描述 *</div><div class="fc">${UI.input('text', (a && a.text) || '', { type: 'textarea', rows: 3, placeholder: '例如：四车间三线右后门关门声发闷，连续第三台' })}</div></div>
               <div class="form-row"><div class="fl">报告人</div><div class="fc">${UI.input('reporter', '现场', {})}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('识别并录入', 'voiceDo', {}, 'btn btn-primary')}`,
      });
    },
    voiceDo: async () => {
      const f = UI.readForm(document.querySelector('.dm-panel'));
      if (!f.text) return toast('请输入现场描述', 'warn');
      const r = await API.tool('qrqc_voice_report', f);
      if (!r.ok) return toast('识别失败', 'err');
      const res = r.result;
      closeModal();
      modal({
        width: 'wide', title: '✅ 已发现问题 ' + res.问题编号, sub: 'AI 结构化提取结果',
        body: infoGrid(Object.entries(res.结构化结果).map(([k, v]) => [k, esc(v)])) +
          `<div style="font-size:12.5px;font-weight:700;margin:14px 0 8px;">相似历史案例</div>` +
          (res.相似历史案例 && res.相似历史案例.length ? res.相似历史案例.map((k) => `<div class="list-row" data-act="kbDetail" data-args='${esc(JSON.stringify({ id: k.编号 }))}'><div style="flex:1;"><b>${esc(k.标题)}</b></div><span style="font-size:11px;color:#1a56db;">相关度 ${k.相关度}</span></div>`).join('') : empty('暂无匹配案例')),
        footer: `${act('让 AI 分析', 'aiQuick', { q: '针对刚发现的现场问题 ' + res.问题编号 + '，结合相似案例给出临时围堵与根因排查方案' }, 'btn btn-ai')}${act('关闭', '__closeModal', {}, 'btn')}`,
      });
      refresh();
    },

    /* ---------- 收益 ---------- */
    benefitCalc: () => {
      modal({
        width: 'narrow', title: '收益测算', sub: '按财务核定口径（仅计直接损失）',
        body: `<div class="form-row"><div class="fl">平台特性（自动取改善前超差率）</div><div class="fc"><input class="inp" data-field="charId" placeholder="如 CT-0378（留空则手填）"/></div></div>
               <div class="form-row"><div class="fl">改善前损失率</div><div class="fc">${UI.input('baselineRate', '', { type: 'number', placeholder: '如 0.034' })}</div></div>
               <div class="form-row"><div class="fl">改善后目标损失率</div><div class="fc">${UI.input('targetRate', 0.005, { type: 'number' })}</div></div>
               <div class="form-row"><div class="fl">年产量（台）</div><div class="fc">${UI.input('annualVolume', 120000, { type: 'number' })}</div></div>
               <div class="form-row"><div class="fl">单件损失（元）</div><div class="fc">${UI.input('unitLoss', 180, { type: 'number' })}</div></div>
               <div class="form-row"><div class="fl">一次性投入（元）</div><div class="fc">${UI.input('oneTimeCost', '', { type: 'number' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('测算', 'benefitCalcDo', {}, 'btn btn-primary')}`,
      });
    },
    benefitCalcDo: async () => {
      const f = UI.readForm(document.querySelector('.dm-panel'));
      const args = {};
      Object.keys(f).forEach((k) => { if (f[k] !== '' && f[k] !== null && f[k] !== undefined) args[k] = f[k]; });
      const r = await API.tool('fin_benefit_calc', args);
      if (!r.ok) return toast(r.result.error || '测算失败', 'err');
      closeModal();
      modal({
        width: 'wide', title: '💰 收益测算结果', sub: '财务核定口径',
        body: `<div style="text-align:center;padding:6px 0 14px;"><div class="score-ring" style="font-size:34px;color:#7a5af8;">¥${r.result.结果.年化收益万元}<span style="font-size:14px;color:#8791a5;">万/年</span></div>
            <div style="font-size:12px;color:#8791a5;margin-top:4px;">投资回收期 ${r.result.结果.投资回收期月 === null ? '—' : r.result.结果.投资回收期月 + ' 个月'}　|　月度收益 ¥${r.result.结果.月度收益万元} 万</div></div>` +
          `<div style="font-size:12px;color:#33415c;background:#f8fafc;border-radius:8px;padding:10px 12px;line-height:1.9;margin-bottom:12px;">${esc(r.result.测算过程)}</div>` +
          infoGrid(Object.entries(r.result.输入).map(([k, v]) => [k, esc(v)])) +
          `<div style="font-size:12px;font-weight:700;margin:14px 0 6px;">财务口径说明</div><div style="font-size:12px;line-height:1.9;color:#33415c;">${r.result.财务口径说明.map((x) => '· ' + esc(x)).join('<br>')}</div>` +
          (r.result.数据说明 && r.result.数据说明.length ? `<div style="font-size:11.5px;color:#8791a5;margin-top:10px;">数据说明：${r.result.数据说明.map(esc).join('；')}</div>` : ''),
        footer: `${act('提交财务核定', 'benefitSubmitDo', { amount: r.result.结果.年化收益万元, note: '由 AI 测算提交' }, 'btn btn-primary')}${act('关闭', '__closeModal', {}, 'btn')}`,
      });
    },
    benefitSubmitDo: async (a) => {
      const r = await API.tool('fin_submit_benefit', { amount: a.amount, note: a.note || '', type: '报废降损', period: new Date().toISOString().slice(0, 7) });
      if (!r.ok) return toast('提交失败', 'err');
      closeModal(); toast('已提交财务核定：' + r.result.收益单号, 'ok'); refresh();
    },
    submitBenefit: async (a) => {
      const r = await API.put('/qip-real-workbench/api/benefits/' + encodeURIComponent(a.id), { status: 'verified' });
      toast('已提交（本地环境可直接置为已核定）', 'ok'); refresh();
    },

    /* ---------- 报表与导出 ---------- */
    genReport: async (a) => {
      modal({ width: 'narrow', title: '正在生成报告…', body: loadingBlock('智能体正在汇总真实数据并生成 Word 文档（约 2~10 秒）') });
      try {
        const r = await API.tool('report_generate', { type: a.type, period: a.period, scope: a.scope });
        if (!r.ok) { closeModal(); return toast('生成失败：' + (r.result.error || ''), 'err'); }
        const res = r.result;
        closeModal();
        modal({
          width: 'narrow', title: '✅ 报告已生成', sub: res.报告标题,
          body: infoGrid([['报告编号', res.报告编号], ['格式', res.格式], ['文件大小', res.文件大小], ['章节', (res.章节 || []).join(' / '), true], ['内容摘要', esc(res.内容摘要 || ''), true]]) +
            `<div style="margin-top:12px;"><a class="btn btn-primary" href="${esc(res.下载链接)}">⬇ 下载 Word 文档</a></div>`,
          footer: `${act('关闭', '__closeModal', {}, 'btn')}`,
        });
        refresh();
      } catch (e) { closeModal(); toast('生成失败：' + e.message, 'err'); }
    },
    exportData: async (a) => {
      toast('正在导出，请稍候…', 'ai');
      try {
        const r = await API.tool(a.template ? 'measurement_import_template' : 'data_export', { dataset: a.dataset, format: a.format || 'xlsx', charId: a.charId, days: a.days, asOf: a.asOf, filename: a.filename });
        if (!r.ok) return toast('导出失败：' + (r.result.error || ''), 'err');
        const res = r.result;
        window.location.href = res.下载链接;
        toast('已导出：' + (res.文件名 || ''), 'ok');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    },
    exportAudit: async () => {
      const r = await API.get('/qip-real-workbench/api/audit', { limit: 5000 });
      const rows = [['时间', '操作人', '插件', '动作', '参数', '结果摘要', '用途']].concat((r.rows || []).map((x) => [dt(x.ts), x.user, x.plugin, x.action, JSON.stringify(x.params || {}), x.resultSummary, x.purpose]));
      const csv = rows.map((line) => line.map((c) => '"' + String(c === undefined || c === null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
      const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
      const a2 = document.createElement('a'); a2.href = URL.createObjectURL(blob); a2.download = '审计日志_' + new Date().toISOString().slice(0, 10) + '.csv'; a2.click();
      toast('审计日志已导出', 'ok');
    },

    /* ---------- SPC ---------- */
    spcSelect: async (a) => {
      Object.assign(global.SpcState, { charId: a.charId, data: null, error: '' });
      await go('spc');
    },
    spcDays: async (a) => {
      Object.assign(global.SpcState, { days: Number(a.days), data: null, error: '' });
      await go('spc');
    },
    spcDetail: async (a) => { global.SpcState.charId = a.charId; global.SpcState.days = 7; await go('spc'); },

    /* ---------- 知识库 ---------- */
    kbSearch: async () => { const el = document.getElementById('kbQuery'); global.KBState.query = el ? el.value.trim() : ''; await go('knowledge'); },
    kbClear: async () => { global.KBState.query = ''; global.KBState.results = null; await go('knowledge'); },
    kbType: async (a) => { global.KBState.type = a.type; global.KBState.results = null; await go('knowledge'); },
    kbCat: async (a) => { global.KBState.category = a.category; global.KBState.results = null; await go('knowledge'); },
    kbDetail: async (a) => {
      const r = await API.get('/qip-real-workbench/api/knowledge/' + encodeURIComponent(a.id));
      const k = r.row; if (!k) return toast('条目不存在', 'err');
      modal({
        width: 'wide', title: '📚 ' + k.title, sub: k.id + ' · ' + k.type + ' · ' + (k.category || ''),
        body: `<div style="background:#f7faff;border:1px solid #c9d8f5;border-radius:8px;padding:12px 14px;font-size:12.5px;line-height:1.95;color:#33415c;">
            <b style="color:#1a56db;">问题：</b>${esc(k.problem || '—')}<br><br>
            <b style="color:#1a56db;">原因：</b>${esc(k.cause || '—')}<br><br>
            <b style="color:#1a56db;">对策：</b>${esc(k.action || '—')}<br><br>
            <b style="color:#1a56db;">效果：</b>${esc(k.effect || '—')}</div>` +
          infoGrid([['类型', tag(k.type, 'purple')], ['类别', esc(k.category || '')], ['作者', esc(k.author || '')], ['浏览', k.views || 0], ['出处', esc(k.source || ''), true], ['标签', (k.tags || []).map((t) => tag(t, 'gray')).join(' ') || '—', true]]),
        footer: `${act('让 AI 结合本条分析我的问题', 'aiQuick', { q: '请参考知识库条目 ' + k.id + '「' + k.title + '」的方法论，结合平台真实数据，给出可执行的排查与处置步骤' }, 'btn btn-ai')}${act('关闭', '__closeModal', {}, 'btn')}`,
      });
    },
    newKnowledge: () => {
      modal({
        width: 'narrow', title: '新增经验卡', sub: '「问题-原因-对策-效果」四元组',
        body: `<div class="form-row"><div class="fl">标题 *</div><div class="fc">${UI.input('title', '', {})}</div></div>
               <div class="form-row"><div class="fl">问题现象 *</div><div class="fc">${UI.input('problem', '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">根本原因 *</div><div class="fc">${UI.input('cause', '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">对策步骤 *</div><div class="fc">${UI.input('action', '', { type: 'textarea', rows: 3 })}</div></div>
               <div class="form-row"><div class="fl">效果</div><div class="fc">${UI.input('effect', '', { type: 'textarea', rows: 2 })}</div></div>
               <div class="form-row"><div class="fl">类别</div><div class="fc">${UI.input('category', '通用', {})}</div></div>
               <div class="form-row"><div class="fl">标签（逗号分隔）</div><div class="fc">${UI.input('tagsText', '', {})}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('入库', 'kbSave', {}, 'btn btn-primary')}`,
      });
    },
    kbSave: async () => {
      const f = UI.readForm(document.querySelector('.dm-panel'));
      if (!f.title || !f.problem || !f.cause || !f.action) return toast('标题/问题/原因/对策为必填', 'warn');
      const r = await API.tool('kb_write', { title: f.title, problem: f.problem, cause: f.cause, action: f.action, effect: f.effect, category: f.category, tags: String(f.tagsText || '').split(/[,，]/).filter(Boolean) });
      if (!r.ok) return toast('入库失败', 'err');
      closeModal(); toast('经验卡已入库：' + r.result.经验卡编号, 'ok'); refresh();
    },

    /* ---------- 审批 ---------- */
    newWorkflow: async ({projectId, issueId} = {}) => {
      const employee = global.Workbench.employee();
      await global.Signing.load();
      const signing = global.Signing.state;
      const names = (signing.approvers || []).filter((person) => person.memberId !== signing.actor?.memberId);
      const library = employee ? { files:[] } : await API.get('/qip-real-workbench/api/enterprise-kb');
      const project = projectId ? (await API.get('/qip-real-workbench/api/projects/'+encodeURIComponent(projectId))).row : null;
      const files = (library.files || []).filter((file) => !file.origin && file.effective && file.revisionState === 'released');
      if (signing.configured && !names.length) return toast('需要一名可用且与提交人不同的审核人', 'warn');
      const fileOptions = files.map((file) => '<option value="' + esc(file.id) + '">' + esc(file.documentNumber + ' ' + file.revision + ' · ' + file.name) + '</option>').join('');

      modal({
        width: 'narrow', title: '发起 OA 审批',
        body: `<div class="form-row"><div class="fl">流程类型</div><div class="fc">${employee ? '临时措施审批' : UI.input('type', '8D永久对策审批', { type: 'select', options: ['8D永久对策审批', '临时措施审批', '收益核定', '改进项目立项'] })}</div></div>
               <div class="form-row"><div class="fl">标题 *</div><div class="fc">${UI.input('title', project ? project.title+' · D5 永久对策' : '', {})}</div></div>
               <div class="form-row"><div class="fl">关联编号</div><div class="fc">${UI.input('relatedId', issueId || project?.id || '', { placeholder: employee ? '填写本人事项编号（可选）' : '如 #QP-0377' })}</div></div>
               <div class="form-row"><div class="fl">审批内容</div><div class="fc">${UI.input('content', project?.stages?.D5?.content || project?.d5 || '', { type: 'textarea', rows: 4 })}</div></div>
               ${signing.configured ? '<label class="qip-business-field">审批人<select class="inp" name="approverIds" multiple required>' + names.map((person) => '<option value="' + esc(person.memberId) + '">' + esc(person.name) + '</option>').join('') + '</select></label>' : ''}
               ${fileOptions ? '<label class="qip-business-field">引用生效文件（可多选）<select class="inp" name="documentIds" multiple>' + fileOptions + '</select></label>' : ''}
               ${global.Signing.delegateField()}
               <div class="form-row"><div class="fl">加急</div><div class="fc">${UI.input('urgent', false, { type: 'checkbox', label: '加急处理' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('提交', 'wfDo', { requestId: crypto.randomUUID() }, 'btn btn-primary')}`,
      });
    },
    wfDo: async (a) => {
      const panel = document.querySelector('.dm-panel');
      const f = UI.readForm(panel);
      if (global.Workbench.employee()) f.type = '临时措施审批';
      for (const name of ['approverIds', 'documentIds']) {
        const select = panel.querySelector('[name="' + name + '"]');
        if (select) f[name] = [...select.selectedOptions].map(({value}) => value);
      }
      if (!f.title) return toast('请填写标题', 'warn');
      const r = await API.post('/qip-real-workbench/api/actions/oa_start_workflow', { requestId: a.requestId, args: f, ...global.Signing.signingData() });
      if (!r.ok) return toast(r.result?.error || r.error || '提交失败', 'err');
      closeModal(); toast('已发起审批 ' + r.result.审批单号, 'ok'); refresh();
    },
    approveWf: (a) => Actions.wfDecision({ ...a, decision: 'approved' }),
    rejectWf: (a) => Actions.wfDecision({ ...a, decision: 'rejected' }),
    wfDecision: async (a) => {
      const w = (await API.get('/qip-real-workbench/api/workflows/' + encodeURIComponent(a.id))).row;
      const names = w.approvers?.length ? w.approvers.filter((person) => person.status === 'pending').map((person) => person.name) : ['当前用户'];
      if (!w.canApprove || w.status !== 'pending') return toast('您当前没有这张单的待审批任务', 'warn');
      if (global.Signing.state.configured) await global.Signing.load();
      const decisionLabel = a.decision === 'approved' ? '批准' : '驳回';
      modal({
        width: 'narrow', title: decisionLabel + '审批单', sub: w.id,
        body: (global.Signing.state.configured
          ? '<p>当前签核人 · ' + esc(global.Signing.state.actor?.name || '') + '</p>' + global.Signing.delegateField({ ids:w.approvalDelegations, direct:w.approveAsSelf })
          : '<div class="form-row"><div class="fl">本地审批身份</div><div class="fc">' + UI.input('approver', names[0], { type: 'select', options: names }) + '</div></div>') +
          (w.countermeasure ? '<div><strong>待签核的 D5 永久对策</strong><p style="white-space:pre-wrap">'+esc(w.countermeasure)+'</p></div>' : '') +
          '<div class="form-row"><div class="fl">审批意见</div><div class="fc">' + UI.input('opinion', '', { type: 'textarea', rows: 3 }) + '</div></div>',
        footer: act('取消', '__closeModal', {}, 'btn') + act('确认' + decisionLabel, 'wfDecisionDo', a, 'btn btn-primary'),
      });
    },
    wfDecisionDo: async (a) => {
      const body = UI.readForm(document.querySelector('.dm-panel'));
      const result = await API.post('/qip-real-workbench/api/workflows/' + encodeURIComponent(a.id) + '/decision', { ...body, decision: a.decision, ...global.Signing.signingData() });
      closeModal();
      toast(result.row.status === 'pending' ? '已记录，等待其他审批人' : result.row.status === 'approved' ? '会签已通过' : '已驳回', 'ok');
      refresh();
    },
    wfResubmit: async (a) => {
      const w = (await API.get('/qip-real-workbench/api/workflows/' + encodeURIComponent(a.id))).row;
      modal({
        width:'narrow', title:'重新提交审批',
        body:UI.input('content', w.content || '', { type:'textarea', rows:6 }) + global.Signing.delegateField(),
        footer:act('取消','__closeModal',{},'btn') + act('重新提交','wfResubmitDo',a,'btn btn-primary'),
      });
    },
    wfResubmitDo: async (a) => {
      const fields = UI.readForm(document.querySelector('.dm-panel'));
      await API.post('/qip-real-workbench/api/workflows/' + encodeURIComponent(a.id) + '/resubmit', { ...fields, ...global.Signing.signingData() });
      toast('已重新提交审批','ok');
      closeModal();
      refresh();
    },
    wfDetail: async (a) => {
      const url = '/qip-real-workbench/api/workflows/' + encodeURIComponent(a.id) + '/history';
      const { workflow: w } = await API.get(url);
      const downloadQuery = global.Workbench.employee() ? '?download=1&workbench=employee' : '?download=1';
      const files = (w.libraryRefs || []).map((file) => '<li><a href="/qip-real-workbench/api/enterprise-kb/files/' + encodeURIComponent(file.id) + '" download>' +
        esc([file.documentNumber, file.revision, file.name].join(' · ')) + '</a></li>').join('');
      modal({
        width: 'wide', title: '审批单 ' + w.id, sub: w.type,
        body: infoGrid([['标题', esc(w.title)], ['申请人', esc(w.applicant)], ['关联编号', esc(w.relatedId || '—')], ['状态', esc(w.status)], ['提交时间', dt(w.createdAt)], ['加急', w.urgent ? '是' : '否'], ['审批内容', esc(w.content || ''), true]]) +
          (files ? '<h4>引用文件</h4><ul>' + files + '</ul>' : '') +
          '<h4>审批历史</h4>' + table(['轮次', '操作', '人员', '时间', '内容与意见'], w.history.map((entry) => [
            esc(entry.round || 1), esc(entry.action), esc(entry.user || '—') +
              (entry.signature?.actingFor ? '（代 ' + esc(entry.signature.actingFor.name) + '）' : '') +
              (entry.signature?.verified ? '' : ' · 本地记录'), dt(entry.at), esc(entry.opinion || entry.content || ''),
          ])),
        footer:'<a class="btn" href="' + esc(url + downloadQuery) + '" download>导出审批历史</a>' +
          (w.canApprove ? act('批准','approveWf',{ id:w.id },'btn btn-primary') + act('退回','rejectWf',{ id:w.id },'btn') : '') +
          (w.canResubmit ? act('重新提交','wfResubmit',{ id:w.id },'btn btn-primary') : ''),
      });
    },

    /* ---------- 设置 ---------- */
    applyPreset: (a) => {
      const P = { deepseek: ['https://api.deepseek.com', 'deepseek-chat', 'deepseek-reasoner'], onprem: ['http://10.0.0.100:8000/v1', 'deepseek-r1-32b', 'deepseek-r1-32b'], ollama: ['http://127.0.0.1:11434/v1', 'deepseek-r1:14b', 'deepseek-r1:14b'], gateway: ['https://your-gateway.example.com/v1', 'deepseek-chat', 'deepseek-reasoner'] }[a.key];
      const set = (field, val) => { const el = document.querySelector('[data-field="' + field + '"]'); if (el) el.value = val; };
      set('llm.baseUrl', P[0]); set('llm.model', P[1]); set('llm.reasonerModel', P[2]);
      toast('已填充预设，请补充 API Key 后保存', 'ok');
    },
    /* ---------------- 体系文件 ---------------- */
    qmsGen: async (a) => {
      const type = (a && ['procedure', 'tier3'].indexOf(a.type) >= 0) ? a.type : 'manual';
      if (type !== 'tier3') {
        const page = type === 'manual' ? 'qmsManual' : 'qmsProc';
        const trigger = document.getElementById('qmsStart')?.querySelector('button');
        if (!trigger || trigger.disabled) return;
        trigger.disabled = true;
        try {
          const response = await API.post('/qip-real-workbench/api/qms/jobs', { type, family: a.family, retryId:a.retryId });
          if (!response?.job) throw new Error('生成任务未创建');
          global.QS.selectLatest(type);
          if (State.page === page) global.QS.watchJob(page, response.job);
        } catch (e) {
          trigger.disabled = false;
          toast(e.message, 'err', 8000);
        }
        return;
      }
      const name = type === 'manual' ? '质量手册' : (type === 'procedure' ? '程序文件' : '三层次文件');
      modal({ width: 'narrow', title: '正在生成' + name + '…', body: UI.loadingBlock('按调研表组织内容，接了模型时通常 20~60 秒', '') });
      try {
        const r = await API.post('/qip-real-workbench/api/qms/generate', { type });
        closeModal();
        if (!r || !r.ok) { toast((r && r.error) || '生成失败', 'err', 9000); return; }
        const src = r.source === 'ai' ? ('由模型 ' + (r.model || '')) : '由内置模板';
        toast('已生成 ' + (r.docs || []).length + ' 份' + name + '（' + src + '）' + (r.note ? '：' + r.note : ''), r.source === 'ai' ? 'ok' : 'warn', 9000);
        await refresh();
      } catch (e) {
        closeModal();
        toast('生成失败：' + e.message, 'err', 9000);
      }
    },
    qmsOpenSource: ({type,folderId}) => global.Pages.companyLibrary.openSource(type,folderId),
    qmsCancel: async (a) => {
      const page = State.page;
      try {
        const { job } = await API.post('/qip-real-workbench/api/qms/jobs/' + encodeURIComponent(a.id) + '/cancel');
        if (State.page === page) global.QS.watchJob(page, job);
      } catch (e) { toast('取消失败：' + e.message, 'err'); }
    },
    qmsDeleteDraft: async ({ type, kind, id, title }) => {
      const page = State.page;
      const accepted = await askConfirm(kind === 'version' ? '删除当前版本' : '删除文件',
        [[kind === 'version' ? '版本' : '文件', title]], '删除后可在回收站恢复。', { sub: '', label: '移入回收站' });
      if (!accepted) return;
      try {
        await API.post('/qip-real-workbench/api/qms/trash', { type, kind, id, action: 'delete' });
        toast('已移入回收站', 'ok');
        if (State.page === page) await go(page);
      } catch (e) { toast(e.message, 'err'); }
    },
    qmsOpenTrash: async ({ type }) => {
      const page = State.page;
      try {
        const { rows } = await API.get('/qip-real-workbench/api/qms/trash', { type });
        if (State.page !== page) return;
        modal({
          title: '回收站',
          body: rows.length ? table(['已删除', '删除时间', '操作'], rows.map((row) => [
            esc(row.title) + (row.version ? ' · 草稿 ' + row.version : '') + (row.pending ? ' · 等待完成清理' : ''),
            esc(dt(row.deletedAt)),
            '<div class="qms-file-actions">' +
              (row.pending ? '' : act('恢复', 'qmsRestoreDraft', { type, kind: row.kind, id: row.id }, 'btn btn-sm')) +
              act(row.pending ? '重试彻底删除' : '彻底删除', 'qmsPurgeDraft', { type, kind: row.kind, id: row.id, title: row.title }, 'btn btn-sm qms-remove') +
              '</div>',
          ])) : empty('回收站为空'),
        });
      } catch (e) { toast(e.message, 'err'); }
    },
    qmsRestoreDraft: async ({ type, kind, id }) => {
      const page = State.page;
      try {
        await API.post('/qip-real-workbench/api/qms/trash', { type, kind, id, action: 'restore' });
        closeModal();
        toast('已恢复到原版本', 'ok');
        if (State.page === page) await go(page);
      } catch (e) { toast(e.message, 'err'); }
    },
    qmsPurgeDraft: async ({ type, kind, id, title }) => {
      const page = State.page;
      const accepted = await askConfirm('彻底删除', [[kind === 'version' ? '版本' : '文件', title]],
        kind === 'version' ? '整版草稿及其中的文件将被永久删除，无法恢复。' : '该文件将被永久删除，无法恢复。',
        { sub: '', label: '彻底删除', danger: true });
      if (!accepted) {
        if (State.page === page) await Actions.qmsOpenTrash({ type });
        return;
      }
      try {
        await API.post('/qip-real-workbench/api/qms/trash', { type, kind, id, action: 'purge' });
        toast('已彻底删除', 'ok');
        if (State.page === page) await go(page);
      } catch (e) { toast(e.message, 'err'); }
      if (State.page === page) await Actions.qmsOpenTrash({ type });
    },
    qmsDoc: async (a) => {
      try {
        const r = await API.get('/qip-real-workbench/api/qms/doc/' + encodeURIComponent(a.id));
        const d = (r && r.doc) || {};
        const base = '/qip-real-workbench/api/qms/doc/' + encodeURIComponent(a.id);
        const mode = { edited:'AI 原位改写', partial:'部分完成', reference:'参考原件', compiled:'按调研编制', form:'配套表单',
          ai:'模型辅助编制', template:'按调研编排', company:'企业 Word 模板', original:'旧版模板套用 · 正文摘录' }[d.source] || '文件';
        const extension = d.format === 'xlsx' ? 'xlsx' : 'docx';
        UI.modal({
          title: UI.esc(d.title || '文件预览'),
          sub: UI.esc([d.template ? '' : d.code, mode, d.model, d.version && '草稿 ' + d.version, d.manualRef && '关联手册草稿 ' + d.manualRef.version].filter(Boolean).join(' · ')),
          width: 'dm-wide',
          body: (d.source==='partial' || d.requiresReview || d.reviewItems?.length ? '<p class="dm-note">含待核对项。请核对下方位置、引用和原文，再进行签核。</p>' : '') +
            '<article class="qms-preview chat-md">' + UI.md(d.content || '') + '</article>',
          footer: (d.template ? '' : '<a class="btn" download href="' + base + '/md">下载 Markdown</a>') +
            '<a class="btn btn-primary" download href="' + base + '/' + extension + '">下载 ' + (extension === 'xlsx' ? 'Excel' : 'Word') + '</a>',
        });
      } catch (e) { toast('打开失败：' + e.message, 'err'); }
    },
    qmsDown: async (a) => {
      try {
        const r = await API.get('/qip-real-workbench/api/qms/doc/' + encodeURIComponent(a.id));
        const d = (r && r.doc) || {};
        downloadText((d.code || 'QMS') + '_' + (d.title || '文件') + '.md', d.content || '');
      } catch (e) { toast('下载失败：' + e.message, 'err'); }
    },
    qmsDownAll: async (a) => {
      const type = (a && ['procedure', 'tier3'].indexOf(a.type) >= 0) ? a.type : 'manual';
      try {
        const list = await API.get('/qip-real-workbench/api/qms/docs?type=' + type);
        const rows = (list && list.rows) || [];
        if (!rows.length) return toast('还没有可下载的文件', 'warn');
        const parts = [];
        for (const it of rows) {
          const r = await API.get('/qip-real-workbench/api/qms/doc/' + encodeURIComponent(it.id));
          const d = (r && r.doc) || {};
          parts.push(d.content || '');
        }
        const fname = type === 'manual' ? '质量手册' : (type === 'procedure' ? '程序文件汇编' : '三层次文件汇编');
        downloadText(fname + '.md', parts.join('\n\n---\n\n'));
      } catch (e) { toast('下载失败：' + e.message, 'err'); }
    },

    saveSettings: async (a) => {
      const scope = document.querySelector('.dm-panel') || document.getElementById('content');
      const all = UI.readForm(document.getElementById('content'));
      const llm = {}, agent = {};
      Object.keys(all).forEach((k) => {
        if (k.indexOf('llm.') === 0) llm[k.slice(4)] = all[k];
        if (k.indexOf('agent.') === 0) agent[k.slice(6)] = all[k];
      });
      if (llm.apiKey === '') delete llm.apiKey;
      if (llm.temperature !== undefined) llm.temperature = Number(llm.temperature);
      if (llm.maxTokens !== undefined) llm.maxTokens = Number(llm.maxTokens);
      if (llm.timeoutMs !== undefined) llm.timeoutMs = Number(llm.timeoutMs);
      if (agent.maxRounds !== undefined) agent.maxRounds = Number(agent.maxRounds);
      try {
        await API.post('/qip-real-workbench/api/settings', { settings: { llm, agent } });
        toast('设置已保存到本机', 'ok');
        await loadBootstrap();
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
    },
    testLlm: async () => {
      const all = UI.readForm(document.getElementById('content'));
      const llm = {};
      Object.keys(all).forEach((k) => { if (k.indexOf('llm.') === 0) llm[k.slice(4)] = all[k]; });
      if (llm.apiKey === '') delete llm.apiKey;
      global.SetState.testing = true; global.SetState.steps = null;
      await go('settings');
      try {
        const r = await API.post('/qip-real-workbench/api/settings/test-llm', { llm });
        global.SetState.testing = false; global.SetState.steps = r.steps || [];
        await go('settings');
        toast(r.ok ? '全部检查通过 ✅' : '存在未通过项，请查看详情', r.ok ? 'ok' : 'warn');
      } catch (e) {
        global.SetState.testing = false;
        global.SetState.steps = [{ name: '测试请求失败', ok: false, detail: e.message, ms: 0 }];
        await go('settings');
      }
    },
    troubleshoot: () => {
      modal({
        width: 'wide', title: '连接失败排查指南', sub: '99% 的问题出在这几处',
        body: `<div style="font-size:12.5px;line-height:2;">
          <b>① 401 / 403</b>：API Key 错误或已过期。DeepSeek 官方 Key 在 <code>platform.deepseek.com</code> 创建；注意不要有多余空格。<br>
          <b>② 404</b>：Base URL 写错。官方是 <code>https://api.deepseek.com</code>（不要加 <code>/v1/chat/completions</code>）；自建 vLLM/Ollama 通常要写成 <code>http://IP:端口/v1</code>。<br>
          <b>③ 402</b>：账户余额不足。<br>
          <b>④ 连接超时 / ENOTFOUND</b>：本机无法访问外网，或自建服务未启动。可先在本机浏览器打开 Base URL 验证。<br>
          <b>⑤ 工具调用失败（第 ③ 步不通过）</b>：所选模型不支持 function calling。请换用 <code>deepseek-chat</code> 或支持 tools 的模型；否则智能体只能聊天、无法查数。<br>
          <b>⑥ 流式不通过（第 ④ 步）</b>：网关屏蔽了 SSE。可在「模型接入」中关闭「流式输出」开关。<br>
          <b>⑦ 数据不出厂要求</b>：把 Base URL 指向厂内私有化 OpenAI 兼容端点（vLLM / TGI / Ollama），并把 API Key 按厂内网关要求填写。
        </div>`,
      });
    },
    pluginConfig: async (a) => {
      const { settings } = await API.get('/qip-real-workbench/api/settings');
      const s = settings.plugins?.[a.key];
      if (!s) return toast('该插件已移除，请刷新后再试', 'warn');
      modal({
        width: 'narrow', title: '配置插件 ' + esc(s.name), sub: esc(s.desc),
        body: `<div class="form-row"><div class="fl">启用</div><div class="fc">${UI.input('p.enabled', s.enabled !== false, { type: 'checkbox', label: '启用该插件（停用后其工具将从模型中移除）' })}</div></div>
               <div class="form-row"><div class="fl">数据模式</div><div class="fc">${UI.input('p.mode', s.mode || 'local', { type: 'select', options: [{ value: 'local', label: '本地数据仓（平台内数据，可导入 Excel）' }, { value: 'http', label: 'HTTP 直连真实系统' }] })}</div></div>
               <div class="form-row"><div class="fl">接口地址</div><div class="fc">${UI.input('p.baseUrl', s.baseUrl || '', { placeholder: '如 http://mes.gz-geely.local/api' })}</div></div>
               <div class="form-row"><div class="fl">鉴权 Key</div><div class="fc">${UI.input('p.apiKey', s.apiKey || '', { type: 'password', placeholder: '插件级 API Key' })}</div></div>
               <div class="form-row"><div class="fl">超时（毫秒）</div><div class="fc">${UI.input('p.timeoutMs', s.timeoutMs || 30000, { type: 'number' })}</div></div>`,
        footer: `${act('取消', '__closeModal', {}, 'btn')}${act('保存', 'pluginSave', { key: a.key }, 'btn btn-primary')}`,
      });
    },
    pluginSave: async (a) => {
      const f = UI.readForm(document.querySelector('.dm-panel'));
      await API.post('/qip-real-workbench/api/settings', { settings: { plugins: { [a.key]: { enabled: f['p.enabled'], mode: f['p.mode'], baseUrl: f['p.baseUrl'], apiKey: f['p.apiKey'], timeoutMs: Number(f['p.timeoutMs']) || 30000 } } } });
      closeModal(); toast('插件配置已保存', 'ok'); await loadBootstrap(); refresh();
    },
    pluginGuide: () => modal({
      width: 'wide', title: '插件接入说明', sub: '新增系统只开发适配器，主平台零改造',
      body: `<div style="font-size:12.5px;line-height:2;">
        <b>1. 插件协议</b>：每个插件声明 <code>manifest</code>（能力声明 + 参数 JSON Schema）+ <code>execute()</code> + <code>healthCheck()</code>。平台已按此协议实现 51 个工具。<br>
        <b>2. 接入方式</b>：在「系统设置 → 插件总线」把模式切为「HTTP 直连」，填写接口地址与鉴权 Key。平台会按统一协议调用，无需改主平台。<br>
        <b>3. 降级方案</b>：真实接口未就绪时，用「数据管理 → 导入 Excel/CSV」把数据导入本地数据仓，工具体系与结论口径完全一致。<br>
        <b>4. 鉴权与审计</b>：插件级 API Key + 用户级权限继承（OA 组织架构）；每次调用留痕（谁·何时·取了什么·用途）。<br>
        <b>5. 超时与降级</b>：单插件超时默认 30s，失败不影响整体编排，模型会收到错误并给出替代方案。<br>
        <b>6. 六大业务插件核心接口</b>：<code>getMeasureData / getScrapLine / getTraceByVIN / getBatchByWorkstation</code>（MES）、<code>getBOM / getBatch / getSupplier / getCost</code>（ERP）、<code>startWorkflow / pushTodo / getOrgTree</code>（OA）、<code>submitBenefit / getVerifiedBenefit</code>（FIN）、<code>getControlChart / getRuleViolations / getCpk</code>（SPC）、<code>getDefects / getImageResult</code>（AQI）。
      </div>`,
    }),
    wbGuide: () => modal({
      width: 'wide', title: 'AI 工作助手使用指南',
      body: `<div style="font-size:12.5px;line-height:2;">
        <b>能做什么</b>：查数取证、SPC 判异、根因假设、经验检索、8D 立项推进、报告成文、数据导出、收益测算、审批发起 —— 全部基于真实数据和真实工具。<br>
        <b>怎么说</b>：像跟工程师同事说话一样即可。想定向查某个系统可用 <code>@MES</code>、<code>@SPC</code> 等前缀。<br>
        <b>护栏</b>：①数字全部来自工具 ②结论必须挂出处，没出处只能说「假设」 ③对外发送/承诺/8D 关闭会先请您确认 ④全程审计。<br>
        <b>效率技巧</b>：<br>
        · 一次问一件事，结论更准<br>
        · 让它「把结论写入项目 D4」可以直接推进 8D<br>
        · 说「导出 Excel」「生成 Word 报告」会真的产出文件<br>
        · 说「沉淀为经验卡」会把本次经验写入知识库，下次别人就能检索到
      </div>`,
    }),
    /* ---------- 数据管理 ---------- */
    openImportedFiles: ({target}) => { closeModal(); return Pages.companyLibrary.openImports(target); },
    importFile: (a) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.xlsx,.csv';
      input.onchange = async () => {
        const file = input.files[0];
        if (!file) return;
        importDraft = {file,target:a.target || 'measurements',options:a.receiptId?{receiptId:a.receiptId}:{}};
        await Actions.importPreview();
      };
      input.click();
    },
    importPreview: async (_a, button) => {
      const draft = importDraft;
      if (!draft) return;
      if (button) button.disabled = true;
      try {
        const r = await API.importFile(draft.file, draft.target, draft.options);
        if (importDraft !== draft) return;
        draft.result = r;
        renderImportPreview(draft);
      } catch (error) {
        if (button) button.disabled = false;
        toast(error.message, 'err');
      }
    },
    importApply: async (_a, button) => {
      const draft = importDraft;
      if (!draft?.result || !draft.result.accepted && !global.Workbench.employee()) return;
      button.disabled = true;
      const allowPartial = !!document.querySelector('#importPartial')?.checked || global.Workbench.employee() && !draft.result.accepted;
      try {
        const r = await API.importFile(draft.file, draft.target, { ...draft.options, sheet: draft.result.sheet,
          previewId: draft.result.previewId, commit: true, allowPartial });
        closeModal();
        const removed = Object.values(r.demoCleanup?.removed || {}).reduce((sum, count) => sum + count, 0);
        const cleanupNote = r.demoCleanup?.status === 'pending' ? '，示例将在当前操作结束后清理' :
          removed ? '，已自动移除 ' + removed + ' 条示例' : '';
        toast('已导入 ' + r.imported + ' 行，原件已归档，重复 ' + (r.duplicates + r.overlaps) + ' 行，待复核 ' + r.review.length + ' 行' + cleanupNote, 'ok', 7000);
        await refresh();
        if (r.review.length) modal({title:'问题清单待复核',body:'<p>以下行与现有事项相似，请核对是否为同一事件。</p><ul>'+r.review.map(({line,id})=>
          '<li>第 '+line+' 行'+(id?' · '+act(esc(id),'issueDetail',{id},'btn btn-sm'):' · 请管理员核对')+'</li>').join('')+'</ul>',
          footer:global.Workbench.employee() ? act('查看导入记录','employeeDataFromModal',{},'btn btn-primary')
            : act('查看导入原件','openImportedFiles',{target:draft.target},'btn btn-primary')});
      } catch (error) {
        button.disabled = false;
        toast(error.message, 'err');
      }
    },
    spcSetWorkshop: async ({charId,workshop}) => modal({title:'设置特性所属车间',sub:charId,
      body:UI.input('workshop',workshop || '',{type:'select', options:[{value:'',label:'未分配'},...WS()]}),
      footer:act('保存','spcSaveWorkshop',{charId},'btn btn-primary'),
    }),
    spcSaveWorkshop: async ({charId}) => {
      const {workshop} = UI.readForm(document.querySelector('.dm-panel'));
      await API.put('/qip-real-workbench/api/spcChars/'+encodeURIComponent(charId),{workshop});
      closeModal(); await go('spc');
    },
    spcAddChar: () => modal({
      width: 'narrow', title: '新增 SPC 特性',
      body: [['id', '特性编号'], ['name', '特性名称'], ['unit', '单位'], ['lsl', '下规格限'], ['usl', '上规格限'], ['subgroupSize', '子组大小']].map(([key, label]) =>
        '<div class="form-row"><div class="fl">' + label + '</div><div class="fc">' +
        UI.input(key, key === 'subgroupSize' ? 1 : '', { type: ['lsl','usl','subgroupSize'].includes(key) ? 'number' : 'text' }) + '</div></div>').join('') +
        '<div class="form-row"><div class="fl">所属车间</div><div class="fc">'+
        UI.input('workshop','',{type:'select',options:[{value:'',label:'未分配'},...WS()]})+'</div></div>',
      footer: act('保存特性', 'spcSaveChar', {}, 'btn btn-primary'),
    }),
    spcSaveChar: async () => {
      const data = UI.readForm(document.querySelector('.dm-panel'));
      await API.post('/qip-real-workbench/api/spc/chars', data);
      closeModal();
      toast('特性已建立，可绑定并导入测量数据', 'ok');
      await go('spc');
    },
    workspaceStart: async (_, button) => {
      button.disabled = true;
      try {
        await API.post('/qip-real-workbench/api/data/start');
        closeModal();
        await refresh();
      } finally { button.disabled = false; }
    },
    loadDemo: async ({ welcome }, button) => {
      if (!welcome && !(await askConfirm('载入或补齐示例数据', [],
        '将补齐缺少的质量问题、改进项目、SPC、研发和供应商等演示记录。现有记录会保留。',
        { sub: '用示例体验平台功能', label: '载入示例' }))) return;
      button.disabled = true;
      try {
        const { seeded, skipped } = await API.post('/qip-real-workbench/api/data/demo');
        if (welcome) closeModal();
        const count = Object.values(seeded).reduce((sum, value) => sum + value, 0);
        const message = count ? '已补充 ' + count + ' 条示例记录' : '没有可补齐的示例记录';
        toast(message + (skipped ? '，已跳过 ' + skipped + ' 条关联现有业务的示例' : ''), 'ok');
        await refresh();
      } finally { button.disabled = false; }
    },
    removeDemo: async () => {
      const data = await API.get('/qip-real-workbench/api/data/management');
      const rows = dataCounts(data.remove, data.labels);
      if (!rows.length) return toast('当前没有可移除的已确认示例', 'warn');
      if (!(await askConfirm('仅移除示例', rows,
        '已修改、存在引用和来源不明的记录会保留。企业知识库和真实业务记录也会保留。',
        { sub: '本次将移除以下示例', label: '移除示例', danger: true }))) return;
      const { removed } = await API.post('/qip-real-workbench/api/data/demo/remove', { token: data.token });
      toast('已移除 ' + Object.values(removed).reduce((sum, count) => sum + count, 0) + ' 条示例记录', 'ok');
      await refresh();
    },
    clearData: async () => {
      const data = await API.get('/qip-real-workbench/api/data/management');
      const rows = dataCounts(data.clear, data.labels);
      if (!rows.length) return toast('当前没有可清空的业务记录', 'warn');
      const panel = modal({
        title: '清空业务数据', sub: '请核对将被清空的台账',
        body: `<p>真实记录会一并清空。企业知识库、体系文件及回收站、人员、供应商台账、历史导出和设置继续保留。</p>
          ${infoGrid(rows)}
          <div class="qip-business-actions">${global.Signing.backupButtons({ restore: false })}</div>
          <form data-clear-business><label class="qip-business-field">输入「清空业务数据」确认
            <input class="inp" type="text" name="confirm" autocomplete="off" required></label>
            <div class="qip-business-actions" style="margin-top:12px">
              <button class="btn" type="button" data-act="__closeModal">取消</button>
              <button class="btn qms-confirm-remove" type="submit" disabled>确认清空</button>
            </div>
            <p role="alert" class="qip-business-error"></p>
          </form>`,
      });
      const form = panel.querySelector('[data-clear-business]');
      const input = form.elements.confirm;
      const button = form.querySelector('[type=submit]');
      const matches = () => input.value.trim() === '清空业务数据';
      input.addEventListener('input', () => { button.disabled = !matches(); });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (button.disabled || !matches()) return;
        button.disabled = true;
        input.disabled = true;
        try {
          await API.post('/qip-real-workbench/api/data/clear', { confirm: input.value.trim() });
          closeModal();
          toast('已清空业务数据', 'ok');
          await refresh();
        } catch (error) {
          form.querySelector('[role=alert]').textContent = error.message;
        } finally {
          input.disabled = false;
          button.disabled = !matches();
        }
      });
    },

  };

  let importDraft;
  function renderImportPreview(draft) {
    const r = draft.result;
    const options = (values, selected) => values.map(([value, title]) =>
      '<option value="' + esc(value) + '"' + (String(value) === String(selected) ? ' selected' : '') + '>' + esc(title) + '</option>').join('');
    const changes = r.unknown.map(({ id, count }) => '<label>' + esc(id) + '（' + count + ' 行） <select data-bind-source="' + esc(id) + '">' +
      options([['', '选择现有特性'], ...r.chars.map((ch) => [ch.id, ch.id + ' ' + ch.name])], draft.options.bindings?.[id] || '') + '</select></label>').join('<br>');
    const mapping = r.fields.map(({ key, label }) => '<label>' + esc(label) + ' <select data-import-field="' + esc(key) + '">' +
      options([['', '自动识别'], ...r.header.map((value, index) => [index, (index + 1) + ' · ' + value])], draft.options.mapping?.[key] ?? '') +
      '</select></label>').join('<br>');
    modal({
      width: 'wide', title: '导入预检', sub: draft.file.name,
      body: '<div class="form-row"><div class="fl">工作表</div><div class="fc"><select id="importSheet">' +
        options(r.sheets.map((sheet) => [sheet.id, sheet.name + '（' + sheet.rows + ' 行）']), r.sheet) + '</select></div></div>' +
        infoGrid([['可导入', r.accepted], ['待绑定', r.pending], ['拒绝', r.rejected], ['重复', r.duplicates+r.overlaps], ['空行', r.skipped], ['时间解析', r.timezone, true]]) +
        (r.possibleDuplicates ? '<p>与现有测量吻合 '+r.possibleDuplicates+' 行。<label><input type="checkbox" id="importKeepPossible"'+
          (draft.options.keepPossibleDuplicates?' checked':'')+'> 确认是独立复测，保留这些行</label></p>' : '') +
        (r.review.length ? '<p>待复核的相似事项 '+r.review.map(({line,id})=>'第 '+line+' 行'+(id?'（'+esc(id)+'）':'')).join('、')+'</p>' : '') +
        (r.preview.length ? table(r.preview[0].map((value) => esc(String(value ?? ''))), r.preview.slice(1).map((row) => row.map((value) => esc(String(value ?? ''))))) : '') +
        '<details' + (r.mappingErrors.length ? ' open' : '') + '><summary>调整列映射</summary>' + mapping + '</details>' +
        (changes ? '<p>请绑定到现有 SPC 特性。需要新特性时，请在管理端维护特性和车间后重新预检。</p>' + changes : '') +
        (r.mappingErrors.length || r.errors.length ? '<details open><summary>预检问题</summary><p>' + [...r.mappingErrors, ...r.errors].map(esc).join('<br>') + '</p></details>' : '') +
        (r.pending || r.rejected ? '<p><label><input type="checkbox" id="importPartial"> 只导入有效行，暂缓其他行</label></p>' : ''),
      footer: act('关闭','__closeModal',{},'btn') + (r.accepted ? act('确认导入 '+r.accepted+' 行','importApply',{},'btn btn-primary') :
        global.Workbench.employee() && !r.mappingErrors.length && (r.pending||r.rejected||r.review.length) ? act('保留待修正回执','importApply',{},'btn btn-primary') : ''),
    });
    document.getElementById('importSheet').onchange = async (event) => {
      draft.options = {...(draft.options.receiptId?{receiptId:draft.options.receiptId}:{}),sheet:Number(event.target.value)};
      await Actions.importPreview();
    };
    const panel = document.querySelector('.dm-panel');
    const keep = panel.querySelector('#importKeepPossible');
    if (keep) keep.onchange = async () => {
      draft.options.keepPossibleDuplicates = keep.checked;
      draft.options.sheet = r.sheet;
      await Actions.importPreview();
    };
    panel.querySelectorAll('[data-import-field], [data-bind-source]').forEach((select) => {
      select.onchange = async () => {
        const { importField, bindSource } = select.dataset;
        draft.options.sheet = r.sheet;
        const key = importField ? 'mapping' : 'bindings';
        const name = importField || bindSource;
        draft.options[key] = Object.fromEntries(Object.entries({ ...draft.options[key],
          [name]: select.value === '' ? undefined : importField ? Number(select.value) : select.value }).filter(([, v]) => v !== undefined));
        await Actions.importPreview();
      };
    });
  }

  /* 每次数据变更后刷新徽标 */

  /* ==================================================================
     事件分发
     ================================================================== */
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const actName = el.getAttribute('data-act');
    const fn = Actions[actName];
    if (!fn) return;
    let args = {};
    try { args = JSON.parse(el.getAttribute('data-args') || '{}'); } catch (err) {}
    e.preventDefault(); e.stopPropagation();
    Promise.resolve().then(() => fn(args, el)).catch((err) => {
      console.error(err);
      toast('操作失败：' + err.message, 'err');
    });
  });

  // 顶部导航：一级项直接跳页，带下拉的可展开二级菜单（下拉用 fixed 定位，窄屏滚动也不裁切）
  function closeNavMenus(returnFocus = false) {
    document.querySelectorAll('.nav-menu.open').forEach((menu) => {
      menu.classList.remove('open');
      const parent = menu.querySelector('.nav-parent');
      parent?.setAttribute('aria-expanded','false');
      if (returnFocus === true) parent?.focus();
    });
  }
  function openNavMenu(menu) {
    closeNavMenus();
    const parent = menu.querySelector('.nav-parent');
    const drop = menu.querySelector('.nav-drop');
    if (!parent || !drop) return;
    menu.classList.add('open');
    parent.setAttribute('aria-expanded','true');
    const r = parent.getBoundingClientRect();
    const w = drop.offsetWidth || 214;
    drop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    drop.style.top = Math.round(r.bottom + 6) + 'px';
  }
  const navEl = document.querySelector('.topnav');
  if (navEl) {
    navEl.querySelectorAll('.nav-menu').forEach((menu,index) => {
      const drop = menu.querySelector('.nav-drop');
      drop.id = 'qip-menu-'+index;
      menu.querySelector('.nav-parent').setAttribute('aria-controls',drop.id);
    });
    navEl.addEventListener('click', (e) => {
      const parent = e.target.closest('.nav-parent');
      if (parent) {
        const menu = parent.closest('.nav-menu');
        if (menu.classList.contains('open')) closeNavMenus();
        else openNavMenu(menu);
        return;
      }
      const item = e.target.closest('.nav-item[data-page]');
      if (item && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        closeNavMenus(e.detail===0);
        go(item.getAttribute('data-page'));
      }
    });
    navEl.addEventListener('keydown',(e) => {
      if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return;
      const menu = e.target.closest('.nav-menu');
      if (!menu) return;
      const children = [...menu.querySelectorAll('.nav-drop a,.nav-drop button')];
      if (!children.length) return;
      if (!menu.classList.contains('open')) openNavMenu(menu);
      const index = children.indexOf(e.target);
      const next = e.key==='Home' ? 0 : e.key==='End' ? children.length-1
        : index<0 ? (e.key==='ArrowUp' ? children.length-1 : 0)
          : (index+(e.key==='ArrowUp' ? -1 : 1)+children.length)%children.length;
      e.preventDefault();
      children[next].focus();
    });
  }
  document.addEventListener('click', (e) => { if (!e.target.closest('.nav-menu')) closeNavMenus(); });
  window.addEventListener('resize', closeNavMenus);
  window.addEventListener('scroll', closeNavMenus, true);

  const mobileMenu = document.getElementById('qipMobileMenu');
  const mobileMenuBody = mobileMenu.querySelector('nav');
  function mobileLinks(anchors) {
    return [...anchors].map((source) => {
      const link = source.cloneNode(true);
      link.removeAttribute('id');
      link.querySelectorAll('[id]').forEach((child) => child.removeAttribute('id'));
      if (link.classList.contains('active')) link.setAttribute('aria-current','page');
      return link;
    });
  }
  document.getElementById('qipMobileMenuButton').onclick = () => {
    if (!global.Workbench.ready()) return;
    let groups;
    if (global.Workbench.employee()) {
      groups = mobileLinks(document.querySelectorAll('#employeeNav a'));
    } else {
      groups = [...document.querySelectorAll('#nav .nav-menu')].filter((menu) => menu.style.display !== 'none').map((menu) => {
        const group = document.createElement('section');
        const title = document.createElement('h2');
        title.textContent = menu.querySelector('.nav-parent').textContent.replace('▾','').trim();
        group.append(title, ...mobileLinks(menu.querySelectorAll('.nav-drop a')));
        return group;
      });
    }
    mobileMenuBody.replaceChildren(...groups);
    mobileMenu.showModal();
  };
  mobileMenu.addEventListener('click', (event) => {
    if (event.target === mobileMenu) return mobileMenu.close();
    const link = event.target.closest('a.nav-item');
    if (!link || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    mobileMenu.close();
    if (link.dataset.page) {
      event.preventDefault();
      go(link.dataset.page);
    }
  });
  matchMedia('(max-width: 760px)').addEventListener('change', ({ matches }) => {
    if (!matches && mobileMenu.open) mobileMenu.close();
  });

  // 聊天输入框：Enter 发送 / Shift+Enter 换行 / 自动高度
  document.addEventListener('keydown', (e) => {
    if (e.target && e.target.id === 'chatInput') {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); Actions.chatSend(); }
    }
    if (e.key === 'Escape') {
      const qt = document.getElementById('qtOverlay');
      if (!qt?.classList.contains('show') && !document.querySelector('.dm-overlay.show, .nav-menu.open')) global.XiaoZhi.close();
      qt?.classList.remove('show');
      closeNavMenus(true);
      closeModal();
    }
    if (global.Workbench.ready() && !global.Workbench.employee() && (e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); Actions.openSearch(); }
  });
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'chatInput') {
      e.target.style.height = 'auto';
      e.target.style.height = Math.min(180, e.target.scrollHeight) + 'px';
    }
  });
  // 质量工具浮层点击遮罩关闭
  document.addEventListener('click', (e) => {
    const qt = document.getElementById('qtOverlay');
    if (qt && e.target === qt) qt.classList.remove('show');
  });

  function readHistoryPage() {
    const p = location.hash.slice(1);
    if ((p || 'today') !== State.page) go(p || 'today',{replace:true});
  }
  document.getElementById('moduleHelp').addEventListener('click',(event)=>{
    if (State.page !== 'employeeData') return;
    event.preventDefault();
    modal({title:'数据接入使用帮助',body:'<ol><li>选对应数据类型，下载模板并填写首行列名下的记录。提交前先检查预检结果和重复行。</li>' +
      '<li>测量须填写本车间的特性编号。编号缺失可请管理端在「数据管理 → 维护测量特性」设置。</li>' +
      '<li>一般资料在数据接入页上传，现场证据在事项详情中上传。原件归档后可以打开或下载。</li>' +
      '<li>外部系统可用个人导入令牌推送 JSON。进入「数据库 / 系统接口」可查看每类数据的请求示例。</li></ol>'});
  });
  window.addEventListener('hashchange',readHistoryPage);
  window.addEventListener('popstate',readHistoryPage);

  /* ==================================================================
     启动
     ================================================================== */
  (async function boot() {
    if (!(await global.Signing.boot()) || !global.Workbench.boot()) return;
    await loadBootstrap();
    if (!global.Workbench.employee()) global.QWizard.menu();
    const p = location.hash.slice(1) || 'today';
    await go(Pages[p] ? p : 'today',{replace:true});
    if (p === 'xiaozhi') global.XiaoZhi.open();
    if (global.Workbench.employee()) return;
    if (State.bootstrap?.workspaceWelcome) {
      const panel = modal({
        width: 'narrow', title: '欢迎使用全质开源质量平台',
        body: '<p>工作区已就绪。可以直接导入自己的业务数据，也可以先载入示例，体验质量问题、SPC 和改进流程。</p><p>示例可在「我 → 数据管理」中移除。</p>',
        footer: '<button type="button" class="btn" data-act="loadDemo" data-args=\'{"welcome":true}\'>体验示例</button><button type="button" class="btn btn-primary" data-act="workspaceStart">开始使用</button>',
      });
      panel.querySelector('[data-act="workspaceStart"]').focus();
    } else if (State.bootstrap && !(State.bootstrap.settings.llm || {}).hasApiKey) {
      setTimeout(() => {
        modal({
          width: 'narrow', title: '👋 欢迎使用' + ((State.bootstrap && State.bootstrap.brand) || '全质开源质量平台'),
          sub: '还差一步就能开始真实的智能体对话',
          body: `<div style="font-size:12.5px;line-height:2;">
            <b>这里的数字都是真的</b>：查真实数据、真算 Cpk 与判异、真出 Excel/Word、真写数据库。<br><br>
            现在只差接入大模型：<br>
            ① 点「去配置」→ 选一个预设（DeepSeek 官方 / 厂内私有化 / Ollama）<br>
            ② 填入 API Key<br>
            ③ 点「测试连通性」，看到 4 项全绿即可<br>
            ④ 回到「AI 改进工作台」开始对话<br><br>
            <span style="color:#8791a5;">提示：即使不接模型，SPC、知识库、报表、质量工具等功能也都可以正常使用。</span><br><br>
            <span style="color:#8791a5;">本插件以 MIT 许可开源：可自由修改、私有化部署与二次开发，保留版权与许可声明即可。</span></div>`,
          footer: `${act('稍后再说', '__closeModal', {}, 'btn')}${act('去配置', 'goto', { page: 'settings' }, 'btn btn-primary')}`,
        });
      }, 900);
    }
  })();
})(window);



