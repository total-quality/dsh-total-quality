/* ==================================================================
   今天 / 小质 / 事项
   ------------------------------------------------------------------
   今天展示晨报、指标、在办事项和待拍板工作。小质用于问答，事项用于筛选台账。
   数据全部走本平台接口，
   文案按本平台口径、样式用本平台的 .tz-* / .ch-head。
   ================================================================== */
(function (global) {
  'use strict';

  const U = global.UI || {};
  const {
    esc, act, card, table, tag, dt, empty, md, brand, loadingBlock, toast,
  } = U;
  const Pages = (global.Pages = global.Pages || {});
  const API = global.API;

  const P = (n) => (n === null || n === undefined ? '—' : String(n));

  /* ---------------- 小工具 ---------------- */
  function todayStr() {
    try {
      return new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long' });
    } catch (e) { return ''; }
  }
  function submitted(row) {
    return '<span style="white-space:nowrap;font-variant-numeric:tabular-nums">'+esc(dt(row.createdAt || row.ts))+'</span>';
  }
  // An unzoned legacy record already represents Beijing wall time.
  function instant(raw) {
    const s=String(raw || '').trim();
    if (/^\d{4}-\d\d-\d\d$/.test(s)) return Date.parse(s+'T00:00:00+08:00');
    return Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(s)?s:s.replace(' ','T')+'+08:00');
  }
  function openDuration(row) {
    if (row.teamPaused || ['已撤回','已终止','已取消'].includes(row.status)) return '—';
    const start=instant(row.createdAt || row.ts);
    const closed=row.done || ['已关闭','已完成','已归档','已结案'].includes(row.status);
    const end=closed ? instant(row.closedAt || row.completedAt) : Date.now();
    const days=Math.floor((end-start)/86400000);
    if (!Number.isFinite(days) || days<0) return '—';
    return days===0 ? '不足 1 天' : days+' 天';
  }
  function sevChip(s) {
    return tag(s || '—', s === 'A' ? 'red' : s === 'B' ? 'orange' : 'gray');
  }
  function riskCard(risk) {
    const links = [];
    for (const id of risk.关联事项 || []) links.push(act('事项 ' + esc(id), 'issueDetail', { id }, 'btn btn-sm'));
    for (const id of risk.关联项目 || []) links.push(act('项目 ' + esc(id), 'projectDetail', { id }, 'btn btn-sm'));
    if (risk.特性编号) links.push(act('查看控制图', 'spcDetail', { charId: risk.特性编号 }, 'btn btn-sm'));
    const location = [risk.车间, risk.产品].filter(Boolean).join(' · ');
    const subject = risk.关联事项?.length || risk.关联项目?.length ? '' : risk.对象;
    const level = risk.等级 === 'A' ? 'a' : risk.等级 === 'B' ? 'b' : 'c';
    return '<article class="tz-risk ' + level + '">' +
      '<header class="tz-risk-hd">' + sevChip(risk.等级) + '<strong>' + esc(risk.风险源) + '</strong>' +
        (subject ? '<b>' + esc(subject) + '</b>' : '') +
        (location ? '<span>' + esc(location) + '</span>' : '') + '</header>' +
      '<p>' + esc(risk.描述) + '</p>' +
      (risk.数据支撑 ? '<p class="tz-risk-evidence">' + esc(risk.数据支撑) + '</p>' : '') +
      (risk.建议动作 ? '<p class="tz-risk-next"><b>建议动作</b>' + esc(risk.建议动作) + '</p>' : '') +
      (links.length ? '<div class="tz-risk-links">' + links.join('') + '</div>' : '') +
    '</article>';
  }

  function showRisks({ rows, asOf }) {
    UI.modal({
      title: '全部风险',
      sub: '共 ' + rows.length + ' 项 · 扫描时间 ' + esc(dt(asOf)) + '（北京时间）',
      body: rows.length ? rows.map(riskCard).join('') : empty('当前暂无质量风险'),
      footer: act('关闭', '__closeModal', {}, 'btn'),
    });
  }

  function statusChip(s) {
    const map = { '已关闭': 'green', '整改中': 'blue', '监控中': 'orange' };
    return tag(s || '—', map[s] || 'gray');
  }
  function head(title, sub, actions) {
    return '<div class="ch-head"><div class="ch-head-main"><h1>' + title + '</h1>' +
      (sub ? '<p>' + sub + '</p>' : '') + '</div>' +
      (actions ? '<div class="ch-head-act">' + actions + '</div>' : '') + '</div>';
  }
  function stCell(i) {
    const w = String(i.workshop || '');
    let t = String(i.station || '');
    if (w && t.indexOf(w) === 0) t = t.slice(w.length).replace(/^[·\-\s]+/, '');
    return esc(w) + (t ? '<div class="tz-mini">' + esc(t) + '</div>' : '');
  }
  function pct(v) {
    let s = String(v == null ? '' : v);
    const cut = s.search(/[（(]/);           // 「98.59%（基于 142 个在线测量点）」只取数字部分
    if (cut > 0) s = s.slice(0, cut).trim();
    if (!s) return '—';
    return /^-?\d+(?:\.\d+)?$/.test(s) ? s + '%' : s;
  }

  /* ==================================================================
     1. 今天
     ================================================================== */
  function approvalList(rows) {
    return '<div class="wb-approval-list">' + rows.map((row) =>
      '<div class="qip-business-event"><div><b>' + esc(row.title) + '</b><div class="tz-mini">' +
      esc(row.id) + (row.urgent ? ' · 加急' : '') + ' · ' + esc(dt(row.createdAt)) + '</div></div>' +
      act('查看审批', 'wfDetail', { id: row.id }, 'btn btn-sm') + '</div>').join('') + '</div>';
  }

  Pages.today = {
    title: '今天',
    sub: '',
    async render() {
      const asOf = new Date(Date.now()+1).toISOString();
      const [ov, morn, work] = (await Promise.allSettled([
        API.get('/qip-real-workbench/api/kpi/overview',{asOf}),
        API.get('/qip-real-workbench/api/kpi/morning',{asOf}),
        API.get('/qip-real-workbench/api/today/work',{asOf}),
      ])).map((result) => result.status === 'fulfilled' && result.value.ok ? result.value : null);

      const k = ov?.kpi || {};
      const K = k.KPI || {};
      const risks = morn?.risks?.风险清单;
      const scanReady = Array.isArray(risks) && morn.risks.ok !== false;
      const issues = work?.issues || {};
      const projects = work?.projects || {};
      const decide = projects.decisions || [];

      /* 三句话 */
      const lines = [];
      lines.push(work ? '近 7 天新发现 <b>' + issues.fresh + '</b> 起，未关闭 <b>' + issues.open +
        '</b> 起（其中 A 级 ' + issues.high + ' 起）；在推进课题 <b>' +
        projects.open + '</b> 个，超期 ' + projects.overdue + ' 个，按期完成率 ' + pct(K['项目按期率']) + '。'
        : '问题与项目台账暂时无法加载。');
      if (!scanReady) {
        lines.push('风险扫描暂时无法加载，当前风险状态待核对。');
      } else if (risks.length) {
        const r0 = risks[0];
        lines.push('今天最该先看：<b>' + esc(P(r0['对象'])) + '</b>（' + esc(P(r0['等级'])) + ' 级）——' +
          esc(P(r0['描述'])) + '；建议' + esc(P(r0['建议动作'])) + '。');
      } else {
        lines.push('本次扫描未发现需优先跟进的风险。');
      }
      lines.push('过程面：一次下线合格率 <b>' + esc(P(K['一次下线合格率FTT代理值'])) + '</b>；判异 ' +
        P(K['过程判异总数']) + ' 起、超差 ' + P(K['超差点数']) + ' 点；已核定改进收益 ' +
        P(K['已核定收益万元']) + ' 万元（待核定 ' + P(K['待核定收益万元']) + ' 万元）。');

      const tiles = [
        ['近 7 天新发现', P(issues.fresh), work ? '起' : '', work ? '累计 ' + issues.total + ' 起' : '台账加载失败'],
        ['未关闭问题', P(issues.open), work ? '起' : '', work ? 'A 级 ' + issues.high + ' 起' : '台账加载失败'],
        ['在推进课题', P(projects.open), work ? '个' : '', work ? '超期 ' + projects.overdue + ' 个' : '台账加载失败'],
        ['项目按期率', pct(K['项目按期率']), '', work ? '超期 ' + projects.overdue + ' 个' : '台账加载失败'],
        ['一次合格率（测量代理）', pct(K['一次下线合格率FTT代理值']), '',
          ov ? '超差 ' + P(K['超差点数']) + ' 点' + (k.unassessedMeasurements ? ' · ' + k.unassessedMeasurements + ' 点缺有效规格' : '') : '指标加载失败'],
        ['已核定收益', P(K['已核定收益万元']) + ' 万', '', '待核定 ' + P(K['待核定收益万元']) + ' 万'],
      ];

      const decideHtml = approvalList(decide);

      return head('今天', '三句话说清今天最该管的事 · ' + todayStr(),
        act('＋ 报一件事', 'newIssue', {}, 'btn btn-primary') +
        act('和小质说', 'openXiaozhi', {}, 'btn')) +

        (work && issues.total === 0 && ov && !global.State.bootstrap?.counts?.measurements && !global.State.bootstrap?.counts?.projects
          ? UI.card('开始记录质量工作', '', '<p>上传企业资料、导入已有台账，或记录第一件质量事项。</p>' +
            '<div class="qip-business-actions"><a class="btn btn-primary" href="#dataManagement">导入业务数据</a><a class="btn" href="#companyLibrary">上传企业资料</a>' +
            act('新建质量事项', 'newIssue', {}, 'btn') + '</div>') : '') +

        '<div class="tz-brief">' +
          '<div class="tz-brief-hd">' +
            '<div class="tz-av">质</div>' +
            '<div class="tz-brief-who"><div class="tz-brief-name"><b>小质</b><span class="tz-ai">AI 工作助手</span></div>' +
            '<div class="tz-mini">' + todayStr() + '　·　数字来自本机数据库的实时计算，不调外部接口</div></div>' +
          '</div>' +
          '<ul class="tz-lines">' + lines.map((l) => '<li>' + l + '</li>').join('') + '</ul>' +
          '<div class="tz-brief-acts">' +
            act('＋ 报一件事', 'newIssue', {}, 'btn btn-primary') +
            act('接着说，我听着', 'openXiaozhi', {}, 'btn btn-soft') +
            (morn ? act('看完整晨报', 'tdBrief', {}, 'btn btn-ghost') : '') +
            // 按钮和清单共用同一次扫描，晨报正文只摘录前五项。
            (scanReady ? act('看全部风险 ' + risks.length, 'tdRisks', { rows: risks, asOf }, 'btn btn-ghost') : '') +
            ((!ov || !scanReady || !work) ? act('重试加载', 'refreshPage', {}, 'btn btn-sm') : '') +
          '</div>' +
        '</div>' +

        '<div class="tz-tiles">' + tiles.map((t) =>
          '<div class="tz-tile"><div class="tz-tile-l">' + t[0] + '</div>' +
          '<div class="tz-tile-v">' + t[1] + '<small>' + t[2] + '</small></div>' +
          '<div class="tz-tile-f">' + t[3] + '</div></div>').join('') + '</div>' +

        '<div class="tz-grid">' +
          '<div>' +
            card('工作中最该盯的', '编号下为提交时间（北京时间）',
              work ? tinyTable(issues.rows || []) : empty('事项加载失败'),
              act('全部事项 →', 'goto', { page: 'matters' }, 'btn btn-sm')) +
          '</div>' +
          '<div>' +
            card('待我审批', '本人或受托审批',
              decide.length ? decideHtml : empty(work ? '您当前没有待审批事项' : '审批加载失败'),
              act(decide.length ? '查看 ' + projects.decisionCount + ' 单' : '审批中心', 'goto', { page: 'approval' }, 'btn btn-sm')) +
          '</div>' +
        '</div>' +

        '<div class="tz-ask">' +
          '<span class="tz-ask-ico">💬</span>' +
          '<span>今天还有别的事要问？直接跟小质说，不用先翻系统。</span>' +
          act('打开对话', 'openXiaozhi', {}, 'btn btn-sm') +
        '</div>' +
        '<div class="footer-note">' + esc(brand ? brand() : '') + ' · 今天</div>';
    },
  };

  function tinyTable(rows) {
    if (!rows.length) return empty('暂无在办事项');
    const body = rows.map((i) => ({
      cells: [
        '<b>' + esc(i.id) + '</b><div class="tz-mini">' + submitted(i) + '</div>',
        esc(i.title),
        sevChip(i.severity),
        statusChip(i.status),
        stCell(i),
        esc(i.owner || '—'),
        openDuration(i),
      ],
      __act: 'issueDetail', __args: { id: i.id },
    }));
    return table(['编号', '问题', '等级', '状态', '车间', '责任人', '已开'], body, { empty: '暂无在办事项' });
  }

  /* ==================================================================
     2. 事项
     ================================================================== */
  const F = (global.MatterFilter = global.MatterFilter || { status: '', sev: '', ws: '', q: '', page:1 });
  const STATUS_TABS = [['', '全部'], ['open', '在办'], ['整改中', '整改中'], ['已关闭', '已关闭']];

  Pages.matters = {
    title: '事项',
    sub: '',
    async render() {
      const r = await API.get('/qip-real-workbench/api/matters',{status:F.status,severity:F.sev,workshop:F.ws,keyword:F.q,page:F.page});
      const ws = ((global.State && global.State.bootstrap && global.State.bootstrap.naming) || {}).workshops || [];

      const pill = (on, label, args) =>
        '<span class="tz-pill' + (on ? ' on' : '') + '" data-act="tdFilter" data-args=\'' + esc(JSON.stringify(args)) + '\'>' + label + '</span>';

      const statusPills = STATUS_TABS.map((t) =>
        pill(F.status === t[0], t[1] + ' <b>' + (r.statusCounts[t[0]] || 0) + '</b>', { status: t[0] })).join('');
      const sevPills = [['', '全部等级'], ['A', 'A 级'], ['B', 'B 级'], ['C', 'C 级']].map((t) =>
        pill(F.sev === t[0], t[1], { sev: t[0] })).join('');
      const wsPills = [['', '全部车间']].concat(ws.map((w) => [w, w])).map((t) =>
        pill(F.ws === t[0], esc(t[1]), { ws: t[0] })).join('');

      const rows = r.rows.map((i) => ({
        cells: [
          '<b>' + esc(i.id) + '</b>',
          esc(i.title),
          submitted(i),
          sevChip(i.severity),
          statusChip(i.status),
          stCell(i),
          esc(i.owner || '—'),
          esc(i.source || '—'),
          i.projectId ? '<b>' + esc(i.projectId) + '</b>' : '<span class="tz-mini">未立课题</span>',
          openDuration(i),
        ],
        __act: 'issueDetail', __args: { id: i.id },
      }));

      const dirty = !!(F.status || F.sev || F.ws || F.q);
      return head('事项', '时间均为北京时间 · 在办事项按等级优先，同等级先提交的排在前面',
        act('＋ 报一件事', 'newIssue', {}, 'btn btn-primary') +
        act('让小质过一遍', 'tdAsk', { q: '把在办的问题过一遍，按可能拖成客诉的风险排序，并说明理由。' }, 'btn')) +
        '<div class="tz-filters">' +
          '<div class="tz-pills">' + statusPills + '</div>' +
          '<div class="tz-pills">' + sevPills + '</div>' +
          '<div class="tz-pills">' + wsPills + '</div>' +
          '<div class="tz-search"><input id="tzQ" placeholder="搜编号、问题、责任人、上报人…" value="' + esc(F.q || '') + '">' +
          act('搜索', 'tdSearch', {}, 'btn btn-sm') + '</div>' +
        '</div>' +
        '<div class="tz-sum">共 <b>' + r.total + '</b> 条 · 未关闭 <b>' + r.open + '</b> 条 · A 级 <b>' +
          r.high + '</b> 条 · 已立课题 <b>' + r.linked + '</b> 条' +
          (dirty ? pill(false, '清除筛选', { reset: 1 }) : '') + '</div>' +
        card('事项清单', '', table(['编号', '问题', '提交时间', '等级', '状态', '车间 / 工位', '责任人', '来源', '关联课题', '已开'], rows,
          { mobileLabels:true, empty: '这个条件下没有事项' })) +
        (r.pages > 1 ? '<div class="tz-sum" aria-label="分页">' +
          (r.page>1 ? act('上一页','tdFilter',{page:r.page-1},'btn btn-sm') : '') +
          ' 第 ' + r.page + ' / ' + r.pages + ' 页 ' +
          (r.page<r.pages ? act('下一页','tdFilter',{page:r.page+1},'btn btn-sm') : '') + '</div>' : '') +
        '<div class="footer-note">' + esc(brand ? brand() : '') + ' · 事项</div>';
    },
  };

  /* ==================================================================
     对外动作（app.js 的 Actions 转调这里）
     ================================================================== */
  global.TodayApi = {
    showRisks,
    filter(a) {
      F.page = a.page || 1;
      if (a && a.reset) { F.status = ''; F.sev = ''; F.ws = ''; F.q = ''; }
      else { if (a.status !== undefined) F.status = a.status; if (a.sev !== undefined) F.sev = a.sev; if (a.ws !== undefined) F.ws = a.ws; }
      rerender();
    },
    search() {
      const el = document.getElementById('tzQ');
      F.q = el ? el.value : '';
      F.page = 1;
      rerender();
    },
  };

  function rerender() {
    if (global.AppRefresh) { global.AppRefresh(); return; }
    if (Pages.matters) {
      Promise.resolve(Pages.matters.render()).then((html) => {
        const c = document.getElementById('content');
        if (c) c.innerHTML = html;
      });
    }
  }

})(window);
