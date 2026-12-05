(function (global) {
  'use strict';
  const { esc, act, card, tag, dt, empty, infoGrid, brand } = global.UI;
  const Pages = global.Pages;

  Pages.mobile = {
    title: '移动端适配', sub: '共用工作台数据 · 手机界面预览',
    async render() {
      const [kpiRes, todoRes] = await Promise.all([API.get('/qip-real-workbench/api/kpi/overview'), API.get('/qip-real-workbench/api/todos', { limit: 6 })]);
      const k = kpiRes.kpi || {};
      const K = k.KPI || {};
      const todos = (todoRes.rows || []).filter((t) => !t.done).slice(0, 4);
      const counts = (global.State && global.State.bootstrap && global.State.bootstrap.counts) || {};
      const org = (global.State && global.State.bootstrap && global.State.bootstrap.org) || {};
      const TABS = ['驾驶舱', 'AI 助手', '报问题', '审批', '我的'];
      const TAB_ICONS = ['📊', '🤖', '📷', '✅', '👤'];
      const screen = (title, body, activeTab = 0) => `<article class="mobile-preview-card">
        <div style="font-size:13px;font-weight:700;color:#16233c;">${esc(title)}</div>
        <div class="phone-frame"><div class="phone-screen">
          <div class="phone-notch"></div>
          <div class="phone-status"><span>9:41</span><span>5G 专网</span><span>🔋 86%</span></div>
          <div style="flex:1;min-height:0;overflow-y:auto;padding:10px 12px 14px;">${body}</div>
          <div style="display:flex;border-top:1px solid #e4e8f0;background:#fff;padding:7px 2px 11px;">${TABS.map((t, i) => `<div style="flex:1;min-width:0;text-align:center;font-size:9px;white-space:nowrap;letter-spacing:-.2px;line-height:1.3;color:${i === activeTab ? '#1a56db' : '#8791a5'};"><div style="font-size:13px;line-height:1.15;">${TAB_ICONS[i]}</div>${t}</div>`).join('')}</div>
        </div></div></article>`;
      const menuRow = (icon, label, extra, on) => `<div style="display:flex;align-items:center;gap:8px;padding:9px 10px;border-radius:8px;${on ? 'background:#e8f0ff;' : ''}margin-bottom:6px;">
        <span style="font-size:14px;">${icon}</span>
        <span style="flex:1;font-size:11.5px;color:${on ? '#1a56db' : '#1a2233'};font-weight:${on ? 600 : 400};">${esc(label)}</span>
        <span style="font-size:10px;color:#8791a5;">${esc(extra || '')}</span>
        <span style="font-size:11px;color:#c3cad8;">›</span>
      </div>`;
      const meHead = `<div style="background:#fff;border-radius:10px;padding:11px 12px;margin-bottom:9px;display:flex;align-items:center;gap:9px;">
        <div style="width:34px;height:34px;border-radius:50%;background:#1a56db;color:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;">李工</div>
        <div style="flex:1;"><div style="font-size:12px;font-weight:700;">李工</div><div style="font-size:10px;color:#8791a5;">${esc(org.company || '某制造型企业')} · ${esc(org.dept || '质量改进部门')}</div></div>
      </div>`;
      const card2 = (t, v, c) => `<div style="background:#fff;border-radius:9px;padding:10px 12px;margin-bottom:8px;"><div style="font-size:10.5px;color:#8791a5;">${t}</div><div style="font-size:19px;font-weight:700;color:${c || '#0b3ea8'};margin-top:3px;">${v}</div></div>`;
      return `
      <div class="ai-strip">
        <div class="ai-ico">📱</div>
        <div class="ai-txt"><b>移动端：</b>在窄屏上可用顶部「菜单」访问同一个工作台。下方是原版六个界面示意，其中驾驶舱和待办数据来自当前工作台。</div>
        ${act('说明与限制', 'mobileGuide', {}, 'btn')}
      </div>
      <div class="mobile-preview-grid" aria-label="六个手机界面示意">
        ${screen('① 质量驾驶舱',
          `<div style="background:linear-gradient(135deg,#7a5af8,#1a56db);border-radius:10px;padding:11px 13px;color:#fff;margin-bottom:9px;font-size:11px;line-height:1.75;">
            <b>AI 质量晨报 · ${new Date().toLocaleDateString('zh-CN')}</b><br>判异 ${K.过程判异总数 ?? 0} 起 · 风险 ${(k.violationRows || []).length} 项 · 未关闭问题 ${K.未关闭质量问题 ?? 0} 起（A 级 ${K.A级问题 ?? 0}）</div>
          ${card2('过程合格率（FTT 代理值）', String(K.一次下线合格率FTT代理值 ?? '—').split('（')[0], '#0b3ea8')}
          ${card2('改进项目按期率', K.项目按期率 ?? '—', '#c8620a')}
          ${card2('已核定收益', '¥' + (K.已核定收益万元 ?? 0) + ' 万', '#7a5af8')}
          ${card2('超期项目', (K.超期项目 ?? 0) + ' 个', K.超期项目 ? '#e5484d' : '#18a058')}`)}
        ${screen('② 小质助手',
          `<div style="background:#fff;border-radius:9px;padding:10px;font-size:11px;line-height:1.7;margin-bottom:8px;">
            <div style="background:#e4edff;border-radius:8px;padding:7px 9px;margin-bottom:6px;">@MES 查昨日二车间报废</div>
            <div style="background:#f8fafc;border:1px solid #eef1f6;border-radius:8px;padding:7px 9px;">已调用 @MES：昨日二车间报废 3 起，折算 ¥1,440。是否创建 QRQC？</div></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">${['@MES 查报废', '@SPC 解读判异', '生成周报', '发起 QRQC'].map((t) => `<span style="font-size:10.5px;border:1px solid #dde2ec;border-radius:12px;padding:3px 9px;">${t}</span>`).join('')}</div>
          <div style="display:flex;gap:6px;"><div style="flex:1;border:1px solid #dde2ec;border-radius:8px;padding:7px 9px;color:#8791a5;font-size:11px;">输入指令…</div><div style="background:#1a56db;color:#fff;border-radius:8px;padding:7px 12px;font-size:11px;">发送</div></div>
          <div style="margin-top:8px;font-size:10.5px;color:#8791a5;text-align:center;">🎤 支持语音输入</div>`, 1)}
        ${screen('③ 现场报问题',
          `<div style="background:#fff;border-radius:9px;padding:10px;font-size:11px;margin-bottom:8px;">
            <div style="color:#8791a5;margin-bottom:5px;">扫二维码自动回填</div>
            <div style="border:1px dashed #c9d8f5;border-radius:8px;padding:14px;text-align:center;color:#1a56db;margin-bottom:8px;">📷 扫描二维码 / 拍照识别缺陷</div>
            <div style="background:#f8fafc;border-radius:8px;padding:7px 9px;line-height:1.7;">产品：产品A<br>车间：四车间 · 三线<br>缺陷：左前门漆面颗粒<br>置信度：0.89</div>
            <div style="margin-top:7px;font-size:10.5px;color:#8791a5;">🎤 语音描述：「左前门有颗粒，第三台」</div></div>
          <div style="background:#fff;border-radius:9px;padding:10px;font-size:11px;">
            <div style="color:#e5484d;font-weight:600;margin-bottom:4px;">⚠ AI 关联到 3 起相似案例</div>
            <div style="color:#5e6b85;line-height:1.7;">#C-0232 漆面颗粒污染源定位（送风过滤棉）</div>
            <div style="margin-top:8px;background:#1a56db;color:#fff;border-radius:8px;padding:8px;text-align:center;">提交问题单</div></div>`, 2)}
        ${screen('④ 待办与审批',
          todos.length ? todos.map((t) => `<div style="background:#fff;border-radius:9px;padding:10px;margin-bottom:8px;font-size:11px;">
            <div style="display:flex;gap:6px;align-items:center;"><b style="flex:1;">${esc(String(t.title || '').slice(0, 26))}</b>${tag(t.priority, t.priority === 'A' ? 'red' : 'orange')}</div>
            <div style="color:#8791a5;margin-top:4px;">${esc(t.user)} · 期限 ${dt(t.dueAt)}</div>
            <div style="background:#f7f4ff;border:1px solid #e4dcff;border-radius:7px;padding:6px 8px;margin-top:6px;color:#5b4b9e;line-height:1.6;">🤖 AI 摘要：围堵成本 ¥1.2 万 vs 未拦截潜在损失 ¥18 万，建议批准。</div>
            <div style="display:flex;gap:6px;margin-top:7px;"><div style="flex:1;background:#18a058;color:#fff;border-radius:7px;padding:6px;text-align:center;">批准</div><div style="flex:1;border:1px solid #dde2ec;border-radius:7px;padding:6px;text-align:center;">驳回</div></div></div>`).join('') : empty('暂无待办', '✅'), 3)}
        ${screen('⑤ 我的 · 我的工作与报表（上）',
          `${meHead}
          <div style="background:#fff;border-radius:10px;padding:8px;margin-bottom:8px;">
            <div style="font-size:10px;color:#8791a5;padding:2px 4px 6px;">① 我的工作</div>
            ${menuRow('📑', '报表中心', counts.reports ? counts.reports + ' 份报告' : '周报 · 月报 · 专项', true)}
            ${menuRow('📄', '质量周报', '本周五 07:30 推送')}
            ${menuRow('📊', '质量月报', '10 月已生成')}
            ${menuRow('🧾', '专项分析报告', '按需生成')}
          </div>
          <div style="background:#fff;border-radius:10px;padding:8px;">
            <div style="font-size:10px;color:#8791a5;padding:2px 4px 6px;">② 导出与订阅</div>
            ${menuRow('📥', '导出 Excel / Word', '一键下载')}
            ${menuRow('🔔', '订阅日报', '每工作日 07:30')}
            ${menuRow('⚙️', '报表偏好设置', '含指标口径')}
          </div>
          <div style="margin-top:8px;text-align:center;font-size:10px;color:#1a56db;">下滑继续 ③ 学习与知识 · ④ 推荐给我 ↓</div>`, 4)}
        ${screen('⑥ 我的 · 学习与成长（下）',
          `<div style="margin-bottom:8px;text-align:center;font-size:10px;color:#8791a5;">↑ 上接 ① 我的工作 · ② 导出与订阅</div>
          <div style="background:#fff;border-radius:10px;padding:8px;margin-bottom:8px;">
            <div style="font-size:10px;color:#8791a5;padding:2px 4px 6px;">③ 学习与知识</div>
            ${menuRow('📚', '知识库与经验传承', (counts.knowledge || 0) + ' 条', true)}
            ${menuRow('🎓', '员工成长中心', (counts.members || 18) + ' 人 · 3 阶段')}
            ${menuRow('🏅', '我的证书与积分', '积分 860')}
          </div>
          <div style="background:#fff;border-radius:10px;padding:8px;">
            <div style="font-size:10px;color:#8791a5;padding:2px 4px 6px;">④ 推荐给我</div>
            ${menuRow('🎯', '8D 问题解决实战', '30 分钟 · 推荐')}
            ${menuRow('📐', 'Cpk 与过程能力', '20 分钟 · 未学')}
            ${menuRow('🎤', '现场问题识别口诀', '8 分钟 · 高频')}
          </div>`, 4)}
      </div>
      <div class="grid g3" style="margin-top:16px;">
        ${card('移动端设计要点', '', `<div style="font-size:12px;line-height:2;">
          · <b>现场记录</b>：在工作台打开「报一件事」填写异常信息<br>
          · <b>同一平台</b>：与桌面端共用同一套工具与数据，结论一致<br>
          · <b>窄屏导航</b>：通过顶部「菜单」切换页面<br>
          · <b>待办处理</b>：在工作台查看待办、审批和已有记录</div>`)}
        ${card('建议落地形态', '', `<div style="font-size:12px;line-height:2;">
          · <b>手机浏览器</b>：打开手机可访问的 DSH Web 地址，再进入全质插件<br>
          · <b>企业部署</b>：使用企业提供的服务地址和访问凭据<br>
          · <b>浏览器权限</b>：使用相机或麦克风时按提示授权</div>`)}
        ${card('当前工程状态', '', infoGrid([['Web 工作台', tag('已可用', 'green')], ['API 接口', tag('已就绪', 'green')], ['窄屏菜单', tag('已支持', 'green')], ['六屏示意', tag('界面预览', 'blue')]]))}
      </div>
      <div class="footer-note">${brand()} · 移动端</div>`;
    },
  };
})(window);
