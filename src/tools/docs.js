'use strict';
/**
 * 文档与报表工具：让智能体产出"可交付物"
 * ------------------------------------------------------------------
 * · report_generate  生成真实的 .docx 报告（周报/月报/专项/根因分析/8D）
 * · data_export      把平台真实数据导出为真正的 .xlsx / .csv
 * · report_list      报表中心清单
 * 用到的 OOXML 能力来自 lib/office.js（零依赖自研）。
 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const { define } = require('./registry');
const store = require('../lib/store');
const {issueStamp} = require('../lib/issue-time');
const spc = require('../lib/spc');
const { isOutOfSpec, hasUsableSpec } = require('./data');
const { isOpen, deadlineTime, projectTiming } = require('../lib/quality-state');
const { measurementFields } = require('../lib/data-import');
const { STAGES } = require('./business');

let office = null;
function getOffice() {
  if (!office) office = require('../lib/office');
  return office;
}

/** 输出目录（服务器注入） */
function outDir(ctx) {
  const dir = (ctx && ctx.outputDir) || path.join(process.cwd(), 'data', 'reports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function localStamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  d = new Date(d.getTime() + 8 * 3600000);
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}
function safeName(s) { return String(s).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80); }

/* ------------------------------------------------------------------ */
define({
  plugin: '@DOC', name: 'report_generate', label: '生成质量报告（Word）',
  description: '生成真实可下载的 Word 报告（.docx）。支持：质量周报、质量月报、专项分析报告、根因分析报告、8D 报告、SPC 分析报告。报告内含真实数据表格与统计结论。生成后返回下载链接。',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['质量周报', '质量月报', '专项分析报告', '根因分析报告', '8D报告', 'SPC分析报告'], description: '报告类型' },
      title: { type: 'string', description: '报告标题（可自动生成）' },
      scope: { type: 'string', description: '范围：产品/车间/项目编号/特性编号' },
      period: { type: 'string', description: '期间，如 2026-09 或 第 40 周' },
      sections: { type: 'array', items: { type: 'object' }, description: '自定义章节 [{heading, paragraphs:[], bullets:[], table:{header,rows}}]' },
      includeCharts: { type: 'boolean', description: '是否包含表格化图表数据（默认 true）' },
      projectId: { type: 'string', description: '8D/根因分析报告可指定项目' },
      author: { type: 'string' },
    },
    required: ['type'],
  },
  run(args, ctx) {
    const blocks = [];
    const window = reportWindow(args.period, args.type, args.asOf);
    const period = window.label;
    const now = localStamp(new Date());
    const title = args.title || (args.scope ? args.scope + ' ' : '') + args.type + '（' + period + '）';
    blocks.push({ type: 'title', text: title });
    blocks.push({ type: 'subtitle', text: '某制造型企业 · 质量改进部门　|　编制日期：' + now + '　|　编制人：' + (args.author || 'AI 质量改进智能体（人工复核后发布）') });
    blocks.push({ type: 'hr' });

    const ov = dashboardSnapshot(args.projectId || args.scope, window);
    blocks.push({ type: 'p', text: 'UTC+08:00｜' + localStamp(new Date(window.start)) + ' 至 ' +
      localStamp(new Date(window.calendarEnd)) + '（起含止不含）｜范围 ' + (ov.scope || '全平台') });
    if (!ov.measurements && !ov.issueTotal && !ov.projects.length && !ov.ledger.length) {
      blocks.push({ type: 'p', text: '选定期间及范围内暂无业务数据。' });
    }
    blocks.push({ type: 'h1', text: '一、总体情况' });
    blocks.push({ type: 'p', text: '本期（' + period + '）平台共归集质量数据 ' + ov.measurements + ' 个在线测量点，命中 SPC 判异 ' + ov.violations + ' 条，超差点 ' + ov.oos + ' 个；质量问题 ' + ov.issueTotal + ' 起（未关闭 ' + ov.issueOpen + ' 起，其中 A 级 ' + ov.issueA + ' 起）；在改改进项目 ' + ov.projOpen + ' 个，按期率 ' + ov.onTimeRate + '，超期 ' + ov.projOverdue + ' 个。' });
    blocks.push({ type: 'kv', items: [
      ['一次下线合格率（FTT 代理值）', ov.ftt],
      ['SPC 判异总数', String(ov.violations)],
      ['在线测量超差点', String(ov.oos)],
      ['未关闭质量问题', ov.issueOpen + ' 起（A 级 ' + ov.issueA + ' 起）'],
      ['在改改进项目', ov.projOpen + ' 个'],
      ['项目按期关闭率', ov.onTimeRate],
      ['已核定改进收益', ov.benefitVerified + ' 万元'],
      ['数据截至', ov.dataAt],
    ] });

    // 特性状态表
    blocks.push({ type: 'h1', text: '二、过程能力与判异情况' });
    blocks.push({ type: 'table', header: ['特性编号', '特性名称', '车间', 'USL/LSL', '均值', 'Cpk', '超差数', '判异数', '状态'],
      rows: ov.charRows.map((c) => [c.id, c.name, c.workshop, c.usl + ' / ' + c.lsl, c.mean, c.cpk, c.oos, c.hits, c.status]),
      widths: [1200, 2200, 900, 1400, 900, 700, 700, 700, 900] });
    if (ov.violations > 0) {
      blocks.push({ type: 'p', text: '本期判异明细（最严重的 5 项）：' });
      blocks.push({ type: 'table', header: ['特性', '命中准则', '严重度', '涉及点数', '控制限'],
        rows: ov.violationRows.slice(0, 5).map((v) => [v.char, v.rules, v.severity, String(v.count), v.limits]) });
      blocks.push({ type: 'quote', text: 'SPC 判异结论由平台判异引擎按 GB/T 4091 八大准则自动计算得出，非人工目测判断。' });
    }

    // 问题与项目
    blocks.push({ type: 'h1', text: '三、重点问题与改进项目' });
    if (ov.topIssues.length) {
      blocks.push({ type: 'table', header: ['编号', '产品', '车间', '问题描述', '等级', '状态', '责任人', '关联项目'],
        rows: ov.topIssues.map((i) => [i.id, i.model, i.workshop, i.title, i.severity, i.status, i.owner, i.projectId || '—']) });
    }
    if (ov.projects.length) {
      blocks.push({ type: 'p', text: '' });
      blocks.push({ type: 'table', header: ['项目编号', '项目名称', '当前阶段', '责任人', '进度', '截止', '是否超期'],
        rows: ov.projects.map((p) => [p.id, p.title, p.stage, p.owner, p.progress + '%', (p.dueAt || '').slice(0, 10), p.overdue ? '超期 ' + p.overdueDays + ' 天' : '正常']) });
    }

    // 收益
    blocks.push({ type: 'h1', text: '四、改进收益' });
    const ledger = ov.ledger;
    const vt = ledger.filter((b) => b.status === 'verified').reduce((a, c) => a + (Number(c.amount) || 0), 0);
    const pd = ledger.filter((b) => b.status === 'pending').reduce((a, c) => a + (Number(c.amount) || 0), 0);
    blocks.push({ type: 'p', text: '已财务核定收益 ' + vt.toFixed(1) + ' 万元，待核定 ' + pd.toFixed(1) + ' 万元。收益口径：仅计直接损失（报废料、返工工时、停线损失、索赔），单价采用 ERP 当期标准价，摊销期不超过 12 个月。' });
    if (ledger.length) {
      blocks.push({ type: 'table', header: ['单号', '项目', '类型', '金额（万元）', '期间', '状态'],
        rows: ledger.slice(0, 15).map((b) => [b.id, b.projectId || '—', b.type, String(b.amount), b.period, b.status === 'verified' ? '财务已核定' : '待核定']) });
    }

    // 自定义章节
    (args.sections || []).forEach((s, i) => {
      blocks.push({ type: 'h1', text: String.fromCharCode(20116 + i) + '、' + s.heading });
      (s.paragraphs || []).forEach((p) => blocks.push({ type: 'p', text: p }));
      (s.bullets || []).forEach((b) => blocks.push({ type: 'bullet', text: b }));
      if (s.table) blocks.push({ type: 'table', header: s.table.header, rows: s.table.rows });
    });

    // 结论与建议
    blocks.push({ type: 'h1', text: '五、结论与下一步建议' });
    const conclusion = [];
    if (ov.violations > 0) conclusion.push('①本期存在 ' + ov.violations + ' 条 SPC 判异信号，需在 24h 内锁定失控起点并做 4M 变化点比对（换批、换人、换模、换参数）。');
    if (ov.projOverdue > 0) conclusion.push('②' + ov.projOverdue + ' 个改进项目超期，建议升级厂级 QRQC 并抄送科长，明确资源与卡点。');
    if (ov.issueA > 0) conclusion.push('③存在 ' + ov.issueA + ' 起未关闭 A 级问题，须按 2h 响应、24h 围堵的要求推进，必要时启动专题攻关。');
    if (ov.topIssueType) conclusion.push('④ 本期登记最多的问题类型为「' + ov.topIssueType.name + '」，' + ov.topIssueType.count +
      ' 起，占本期登记问题的 ' + (100 * ov.topIssueType.count / ov.issueTotal).toFixed(1) + '%。');
    conclusion.push('⑤持续把关闭项目的经验按「问题-原因-对策-效果」四元组沉淀入知识库，形成防再发闭环。');
    conclusion.forEach((c) => blocks.push({ type: 'numbered', text: c }));
    blocks.push({ type: 'hr' });
    blocks.push({ type: 'subtitle', text: '本报告由「' + brandName() + '」自动生成；所有数据来自平台插件（@MES/@SPC/@AQI/@OA/@FIN）实时查询，结论均挂接数据出处。对外发布前需经人工确认。' });

    const buf = getOffice().docxWrite(blocks);
    const dir = outDir(ctx);
    const fname = safeName(title) + '_' + randomUUID() + '.docx';
    const fp = path.join(dir, fname);
    fs.writeFileSync(fp, buf);
    const rec = store.col('reports').insert({
      type: args.type, title, period, scope: ov.scope, window, author: args.author || '智能体',
      format: 'docx', file: path.basename(fp), size: buf.length, sections: (args.sections || []).map((s) => s.heading),
      downloadUrl: '/qip-real-workbench/api/reports/download/' + encodeURIComponent(path.basename(fp)), status: 'draft',
      createdAt: new Date().toISOString(),
    });
    store.audit({ plugin: '@DOC', action: '生成报告', params: { type: args.type, title }, resultSummary: rec.id + ' ' + path.basename(fp), purpose: '报表生成' });
    return {
      ok: true, 报告编号: rec.id, 报告标题: title, 格式: 'Word (.docx)', 文件大小: Math.round(buf.length / 1024) + ' KB',
      下载链接: rec.downloadUrl, 已保存至: '报表中心',
      章节: blocks.filter((b) => b.type === 'h1').map((b) => b.text),
      内容摘要: '含总体情况 KPI、' + ov.charRows.length + ' 个特性的过程能力表、' + ov.topIssues.length + ' 起重点问题、' + ov.projects.length + ' 个改进项目、收益台账与结论建议。',
      提醒: '报告为草稿状态，对外发布前需人工确认（报告中心 → 确认发布）。',
    };
  },
});

const DAY = 86400000;
const ZONE = 8 * 3600000;
const dayText = (time) => new Date(time + ZONE).toISOString().slice(0, 10);
function monthWindow(period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || ''))) return null;
  const start = Date.parse(period + '-01T00:00:00+08:00');
  const next = new Date(start + ZONE);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { start, end: next.getTime() - ZONE };
}
function monday(time) {
  return time - ((new Date(time + ZONE).getUTCDay() + 6) % 7) * DAY;
}
function firstWeek(year) { return monday(Date.parse(String(year).padStart(4, '0') + '-01-04T00:00:00+08:00')); }
function reportWindow(period, type, asOf) {
  const now = spc.windowOf(7, asOf).end;
  const today = dayText(now - 1);
  if (!period && type === '质量周报') {
    const start = monday(Date.parse(today + 'T00:00:00+08:00'));
    return { start, end: now, calendarEnd: start + 7 * DAY, label: dayText(start) + ' 至 ' + dayText(start + 6 * DAY) };
  }
  const label = String(period || today.slice(0, 7)).trim();
  let range = monthWindow(label);
  if (!range) {
    const iso = /^(\d{4})-W(\d{1,2})$/i.exec(label);
    const local = /^第\s*(\d{1,2})\s*周$/.exec(label);
    if (iso || local) {
      const year = Number(iso ? iso[1] : today.slice(0, 4));
      const week = Number(iso ? iso[2] : local[1]);
      const start = firstWeek(year) + (week - 1) * 7 * DAY;
      if (week > 0 && start < firstWeek(year + 1)) range = { start, end: start + 7 * DAY };
    }
  }
  if (!range) throw Object.assign(new Error('期间请填写 YYYY-MM 或 YYYY-Www'), { status: 400 });
  return { start: range.start, end: Math.min(range.end, now), calendarEnd: range.end, label };
}

function scopeFilters(scope) {
  const term = String(scope || '').trim();
  const project = store.col('projects').get(term);
  const ch = store.col('spcChars').get(term);
  const main = (row) => !term || row.model === term || row.workshop === term;
  const context = (row, ref) => (!ref.model || row.model === ref.model) && (!ref.workshop || row.workshop === ref.workshop) && !!(ref.model || ref.workshop);
  return {
    term,
    char: (row) => ch ? row.id === ch.id : project ? context(row, project) : main(row),
    issue: (row) => project ? row.id === project.issueId || row.projectId === project.id : ch ? row.charId === ch.id || context(row, ch) : main(row),
    project: (row) => project ? row.id === project.id : ch ? row.charId === ch.id || context(row, ch) : main(row),
    defect: (row) => project ? context(row, project) : ch ? context(row, ch) : main(row),
  };
}

function dashboardSnapshot(scope, window = spc.windowOf(7)) {
  const filters = scopeFilters(scope);
  const chars = store.col('spcChars').find(filters.char);
  const series = new Map(chars.map((ch) => [ch.id, []]));
  for (const row of store.col('measurements').all()) {
    if (series.has(row.charId) && spc.valid(row.value) && spc.inWindow(row.ts, window)) series.get(row.charId).push(row);
  }
  const charRows = [], violationRows = [];
  let measurements = 0, specSamples = 0, oos = 0, violations = 0;
  for (const ch of chars) {
    const rows = series.get(ch.id).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
    const cap = spc.capability(rows, ch);
    const result = spc.chartFor(rows, ch.controlMethod || 'Xbar-R');
    const count = rows.filter((r) => isOutOfSpec(Number(r.value), ch)).length;
    measurements += rows.length; oos += count; violations += result.hits.length;
    if (hasUsableSpec(ch)) specSamples += rows.length;
    if (result.hits.length) violationRows.push({
      char: ch.id + ' ' + ch.name, rules: result.hits.map((h) => '准则' + h.rule).join('/'),
      severity: result.hits.some((h) => h.severity === 'high') ? '高' : '中',
      count: new Set(result.hits.flatMap((rule) => rule.indexes)).size,
      limits: result.limits.lcl.toFixed(3) + '~' + result.limits.ucl.toFixed(3),
    });
    charRows.push({ id: ch.id, name: ch.name, workshop: ch.workshop, usl: ch.usl ?? '—', lsl: ch.lsl ?? '—',
      mean: spc.round(cap.mean), cp: spc.round(cap.cp, 3), cpk: spc.round(cap.cpk, 3), ppk: spc.round(cap.ppk, 3),
      withinSd: spc.round(cap.withinSd), overallSd: spc.round(cap.sd), basis: cap.sigmaBasis, oos: count, hits: result.hits.length, status: result.status });
  }
  const issues = store.col('issues').find(filters.issue);
  const issuePeriod = issues.filter((i) => spc.inWindow(i.createdAt || i.ts, window));
  const openAtEnd = (row) => isOpen(row,window.end);
  const issueOpen = issues.filter(openAtEnd);
  const frequencies = new Map();
  for (const issue of issuePeriod) {
    const kind = issue.category || issue.defectType || issue.type;
    if (kind) frequencies.set(kind, (frequencies.get(kind) || 0) + 1);
  }
  const top = [...frequencies].sort((a, b) => b[1] - a[1])[0];
  const projects = store.col('projects').find(filters.project);
  const projectIds = new Set(projects.map((p) => p.id));
  const validDue = (p) => Number.isFinite(deadlineTime(p.dueAt));
  const open = projects.filter(openAtEnd).map((p) => projectTiming(p,window.end));
  const closed = projects.filter((p) => spc.inWindow(p.closedAt, window));
  const eligible = closed.filter(validDue);
  const ledger = store.col('benefits').find((b) => {
    if (filters.term && !projectIds.has(b.projectId) && b.model !== filters.term && b.workshop !== filters.term) return false;
    if (monthWindow(b.period) && monthWindow(window.label)) {
      return b.period === window.label && window.end > window.start && (!b.createdAt || Date.parse(b.createdAt) < window.end);
    }
    return spc.inWindow(b.createdAt || b.ts || b.period, window);
  }).map((b) => b.status === 'verified' && b.verifiedAt && Date.parse(b.verifiedAt) >= window.end ? { ...b, status: 'pending' } : b);
  const amount = (status) => spc.round(ledger.filter((b) => b.status === status).reduce((sum, b) => sum + (Number(b.amount) || 0), 0), 1);
  return {
    scope: filters.term, measurements, specSamples, unassessedMeasurements:measurements-specSamples, oos, violations, violationRows, charRows,
    defects: store.col('defects').find((row) => filters.defect(row) && spc.inWindow(row.ts, window)).length,
    ftt: specSamples ? (100 * (specSamples - oos) / specSamples).toFixed(2) + '%' : measurements ? '暂无可判定测量数据' : '暂无测量数据',
    issueTotal: issuePeriod.length, issueOpen: issueOpen.length, issueA: issueOpen.filter((i) => i.severity === 'A').length,
    topIssues: issuePeriod.slice().sort((a, b) => String(a.severity).localeCompare(String(b.severity)) || Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 8),
    topIssueType: top && { name: top[0], count: top[1] }, projOpen: open.length, projOverdue: open.filter((p) => p.overdue).length,
    projClosed: closed.length, onTimeRate: eligible.length ? (100 * eligible.filter((p) => Date.parse(p.closedAt) <= deadlineTime(p.dueAt)).length / eligible.length).toFixed(1) + '%' : '—',
    projects: open.slice(0, 12), benefitVerified: amount('verified'), benefitPending: amount('pending'), ledger,
    dataAt: localStamp(new Date(window.end)),
  };
}

function writeExport(bytes, base, ext, ctx) {
  const filename = base + '_' + randomUUID() + '.' + ext;
  fs.writeFileSync(path.join(outDir(ctx), filename), bytes, { flag: 'wx' });
  return { 下载链接: '/qip-real-workbench/api/reports/download/' + encodeURIComponent(filename), 文件名: base + '.' + ext,
    文件大小: Math.round(bytes.length / 1024) + ' KB' };
}

define({
  plugin: '@DOC', name: 'measurement_import_template', label: '下载测量导入模板',
  description: '创建仅含导入表头的 Excel 测量模板。',
  parameters: { type: 'object', properties: {} },
  run(_args, ctx) {
    const bytes = getOffice().xlsxWrite([{ name: '测量导入', headerRow: true, rows: [measurementFields] }]);
    return { ok: true, ...writeExport(bytes, '导入模板_测量数据', 'xlsx', ctx) };
  },
});

/* ------------------------------------------------------------------ */
define({
  plugin: '@DOC', name: 'data_export', label: '导出真实数据（Excel/CSV）',
  description: '把平台真实数据导出为真正的 Excel（.xlsx，多工作表）或 CSV 文件，返回下载链接。支持导出：问题库、改进项目、SPC 测量数据、判异结果、知识库、收益台账、AI 质检缺陷、全部。',
  parameters: {
    type: 'object',
    properties: {
      dataset: { type: 'string', enum: ['issues', 'projects', 'measurements', 'spc', 'knowledge', 'benefits', 'defects', 'all'], description: '数据集' },
      format: { type: 'string', enum: ['xlsx', 'csv'], description: '默认 xlsx' },
      charId: { type: 'string', description: '导出测量数据时可指定特性' },
      days: { type: 'number', description: '时间窗天数' },
      filename: { type: 'string' },
    },
    required: ['dataset'],
  },
  run(args, ctx) {
    const ds = args.dataset;
    const sheets = [];
    const add = (name, rows) => { if (rows && rows.length) sheets.push({ name, rows }); };

    if (ds === 'issues' || ds === 'all') add('质量问题库', [['编号', '产品', '车间', '工位', '问题描述', '来源', '等级', '状态', '责任人', '关联项目', '登记时间', '关闭时间', '发生时间']].concat(
      store.col('issues').all().map((i) => [i.id, i.model, i.workshop, i.station, i.title, i.source, i.severity, i.status, i.owner, i.projectId || '', issueStamp(i.createdAt || i.ts), issueStamp(i.closedAt), issueStamp(i.occurredAt)])));
    if (ds === 'projects' || ds === 'all') add('改进项目', [['编号', '项目名称', '产品', '车间', '责任人', '等级', '当前阶段', '进度', '截止日期', '是否超期', '来源问题', '预估收益(万元)']].concat(
      store.col('projects').all().map((row) => projectTiming(row)).map((p) => [p.id, p.title, p.model, p.workshop, p.owner, p.severity, p.stage, p.progress + '%', (p.dueAt || '').slice(0, 10), p.overdue ? '超期' : '正常', p.issueId, p.benefitEstimate])));
    if (ds === 'measurements' || ds === 'all') {
      const rows = [['特性编号', '特性名称', '产品', '车间', '工位', '时间', '班次', '测量值', '单位', '批次', '供应商', '操作者', 'VIN', '子组']];
      let ms = store.col('measurements').all();
      if (args.charId) ms = ms.filter((m) => m.charId === args.charId);
      if (args.days) {
        const window = spc.windowOf(args.days, args.asOf);
        ms = ms.filter((m) => spc.inWindow(m.ts, window));
      }
      for (const m of ms) rows.push([m.charId, m.charName, m.model, m.workshop, m.station, m.ts, m.shift, m.value, m.unit, m.batch, m.supplier, m.operator, m.vin, m.subgroup]);
      add('测量数据', rows);
    }
    if (ds === 'spc' || ds === 'all') {
      const rows = [['特性编号', '名称', 'USL', 'LSL', '均值', '组内标准差', '整体标准差', '估计方法', 'Cp', 'Cpk', 'Ppk', '超差数', '判异数', '状态']];
      const snap = dashboardSnapshot(args.charId, spc.windowOf(args.days ?? 7, args.asOf));
      snap.charRows.forEach((c) => rows.push([c.id, c.name, c.usl, c.lsl, c.mean, c.withinSd, c.overallSd, c.basis, c.cp, c.cpk, c.ppk, c.oos, c.hits, c.status]));
      add('SPC过程能力', rows);
    }
    if (ds === 'knowledge' || ds === 'all') add('知识库', [['编号', '类型', '类别', '标题', '问题', '原因', '对策', '效果', '标签', '出处', '作者', '浏览数']].concat(
      store.col('knowledge').all().map((k) => [k.id, k.type, k.category, k.title, k.problem, k.cause, k.action, k.effect, (k.tags || []).join('/'), k.source, k.author, k.views])));
    if (ds === 'benefits' || ds === 'all') add('收益台账', [['单号', '项目', '类型', '金额(万元)', '期间', '状态', '核定人', '口径']].concat(
      store.col('benefits').all().map((b) => [b.id, b.projectId, b.type, b.amount, b.period, b.status === 'verified' ? '财务已核定' : '待核定', b.verifiedBy, b.formula])));
    if (ds === 'defects' || ds === 'all') add('AI质检缺陷', [['时间', '产品', '车间', '工位', '缺陷类型', '置信度', '等级', '批次', '图片']].concat(
      store.col('defects').all().map((d) => [d.ts.slice(0, 19), d.model, d.workshop, d.station, d.type, d.confidence, d.severity, d.batch, d.imageRef])));

    if (!sheets.length) return { ok: false, error: '该数据集没有数据可导出' };
    const base = safeName(args.filename || (brandName() + '_质量数据_' + ds + '_' + dayText(Date.now())));
    const csv = args.format === 'csv';
    if (!csv && sheets.some((sheet) => sheet.rows.length > 1048576)) {
      return { ok: false, error: '数据超过 Excel 每表 1,048,576 行上限，请选择 CSV 导出或缩小时间范围。' };
    }
    const ext = csv ? sheets.length > 1 ? 'zip' : 'csv' : 'xlsx';
    const office = getOffice();
    const bytes = ext === 'zip'
      ? office.zipWrite(sheets.map((sheet) => ({ name: sheet.name + '.csv', data: office.csvWrite(sheet.rows) })))
      : csv ? office.csvWrite(sheets[0].rows) : office.xlsxWrite(sheets.map((s) => ({ ...s, headerRow: true })));
    return {
      ok: true, 数据集: ds, 格式: ext === 'zip' ? 'ZIP（各数据集 CSV）' : ext === 'csv' ? 'CSV' : 'Excel (.xlsx)',
      工作表: sheets.map((s) => s.name + '（' + (s.rows.length - 1) + ' 行）'),
      ...writeExport(bytes, base, ext, ctx),
    };

  },
});

/* ------------------------------------------------------------------ */
define({
  plugin: '@DOC', name: 'report_list', label: '报表清单',
  description: '查看报表中心已生成的报告与导出文件清单。',
  parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  run(args) {
    const rows = store.col('reports').all().slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return { ok: true, 报表数: rows.length, 清单: rows.slice(0, args.limit || 20).map((r) => ({ 编号: r.id, 类型: r.type, 标题: r.title, 期间: r.period, 格式: r.format, 状态: r.status === 'published' ? '已发布' : '草稿', 生成时间: Number.isFinite(Date.parse(r.createdAt)) ? localStamp(new Date(r.createdAt)) : '—', 下载: r.downloadUrl })) };
  },
});

/* ------------------------------------------------------------------ */
define({
  plugin: '@DOC', name: 'qrqc_voice_report', label: '现场语音报问题',
  description: '把车间现场语音/文字描述（如「四车间三线右后门关门声发闷，连续第三台」）结构化为标准质量问题单：自动识别产品/车间/工位/缺陷类别/等级，回填 MES 工位批次，并匹配相似历史案例。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '现场语音转写文本或口头描述' },
      reporter: { type: 'string', description: '报告人' },
    },
    required: ['text'],
  },
  write: true,
  run(args) {
    const t = args.text || '';
    const wsNames = (((store.db.settings || {}).naming || {}).workshops) || ['一车间', '二车间', '三车间', '四车间', '五车间'];
    const workshop = wsNames.find((w) => t.indexOf(w) >= 0 || t.indexOf(w.replace(' ', '')) >= 0) || '';
    const pdNames = (((store.db.settings || {}).naming || {}).products) || ['产品A', '产品B', '产品C'];
    const modelHit = pdNames.find((p) => t.indexOf(p) >= 0) || '';
    const modelMatch = modelHit ? null : t.match(/产品\s*([ABC])/);
    const model = modelHit || (modelMatch ? '产品' + modelMatch[1] : '');
    const stationMatch = t.match(/([\u4e00-\u9fa5]{0,4}(?:一线|二线|三线|线|工位|车间))/);
    const station = stationMatch ? stationMatch[0] : (workshop ? workshop + '（工位待补）' : '');
    const severity = /(安全|起火|断裂|失效|批量|出口|法规)/.test(t) ? 'A' : /(连续|第[三四五六七八九十]台|多台|批量)/.test(t) ? 'B' : 'C';
    const rec = store.col('issues').insert({
      title: t.slice(0, 40), description: '【现场语音报障】' + t, model, workshop, station,
      source: '现场', severity, owner: '待指派', status: '整改中', projectId: null, tags: [],
      quantity: 0, history: [{ ts: new Date().toISOString(), user: args.reporter || '现场报障', action: '语音报障登记', note: 'AI 结构化提取' }],
    });
    const retrieval = require('../lib/retrieval');
    const { getKbIndex } = require('./business');
    const kb = retrieval.search(getKbIndex(), t, 3).map((h) => ({ 编号: h.doc.id, 标题: h.doc.title, 相关度: h.score }));
    return {
      ok: true, 问题编号: rec.id,
      结构化结果: { 产品: model || '待确认', 车间: workshop || '待确认', 工位: station, 问题: t, 等级: severity, 定级依据: severity === 'A' ? '涉及安全/法规或已流出' : severity === 'B' ? '批量或重复发生' : '个案' },
      回填建议: { 批次: '可由 @MES 按工位+时间窗自动回填', 班次: '按报障时间自动关联' },
      相似历史案例: kb,
      下一步: '已写入问题库；如为重复发生，建议调用 project_create 立项',
    };
  },
});

module.exports = { dashboardSnapshot, monthWindow, outDir };

/** 平台显示名：初始设置里填了公司名称就用它（与 host.cjs 的 brandName 口径一致） */
function brandName() {
  try {
    const s = (store.db && store.db.settings) || {};
    const b = typeof s.brand === 'string' ? s.brand.trim() : '';
    return b || '全质开源质量平台';
  } catch (e) {
    return '全质开源质量平台';
  }
}

