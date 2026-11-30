'use strict';

const day = 86400000;
const zone = 'Asia/Shanghai';
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const localTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dateOnly = /^\d{4}-\d\d-\d\d$/;
const { deadlineTime, isOpen } = require('./quality-state');

function deadline(raw) {
  const value = String(raw || '').trim();
  const time = deadlineTime(value);
  if (!Number.isFinite(time)) return { time: Infinity, label: '未记录' };
  return { time, label: dateOnly.test(value) ? value : localTime.format(time) };
}
function cell(value) {
  return String(value || '未记录').replace(/\|/g, '｜').replace(/[\r\n]+/g, ' ').replace(/[<>]/g, (char) => char === '<' ? '‹' : '›');
}

function build(db, scan, now = Date.now()) {
  const today = localDate.format(now);
  const endToday = Date.parse(today + 'T00:00:00+08:00') + day;
  const endSoon = endToday + 3 * day;
  const groups = [
    { name: '质量问题库', rows: db.issues, url: 'issues' },
    { name: '8D 改进项目', rows: db.projects, url: 'projects' },
    { name: '站内待办', rows: db.todos, url: 'todos' },
    { name: '供应商整改单', rows: db.scars, url: 'sqm/scars' },
    { name: '研发质量问题', rows: db.designIssues, url: 'rdq/issues' },
  ];
  const sources = [];
  const items = groups.flatMap(({ name, rows, url }) => {
    const entries = (rows || []).filter((row) => isOpen(row,now + 1)).flatMap((row) => {
      const { time, label } = deadline(row.dueAt);
      const severity = String(row.severity || row.priority || '').toUpperCase();
      const high = /^(?:A|A级|高|高风险|HIGH)$/i.test(severity);
      const status = time < now ? '已逾期' : time < endToday ? '今天到期'
        : time < endSoon ? '即将到期' : Number.isFinite(time) ? '未临期' : '未记录期限';
      if (!high && time >= endSoon) return [];
      return [{ id: row.id, related: row.issueId || row.link, title: row.title || row.name,
        owner: row.owner || row.user, label, status, time, severity, rank: high ? 1 : time < endToday ? 2 : 3 }];
    });
    if (!entries.length) return entries;
    const ref = sources.length + 1;
    sources.push({ ref, kind: '业务记录', title: name, detail: entries.length + ' 条符合条件',
      excerpt: '包含未关闭的高风险、逾期、今日及未来 3 天到期事项。', url: '/qip-real-workbench/api/' + url });
    return entries.map((entry) => ({ ...entry, ref }));
  });

  const processRisks = (scan?.风险清单 || []).filter((risk) => risk.等级 === 'A' &&
    ['@SPC 判异', '@AQI 视觉质检'].includes(risk.风险源));
  const scanRef = sources.length + 1;
  if (scan?.ok) {
    sources.push({ ref: scanRef, kind: '业务记录', title: 'SPC / AQI 质量风险扫描', detail: '近 7 天',
      excerpt: 'A级过程信号 ' + processRisks.length + ' 条。统计结果受测量与视觉质检数据覆盖范围限制。' });
  }
  for (const risk of processRisks) {
    items.push({ id: risk.对象, title: risk.描述, owner: '', label: '', status: '近期过程信号', time: Infinity,
      severity: 'A', rank: 1, ref: scanRef, detail: [risk.数据支撑, risk.建议动作].filter(Boolean).join('。') });
  }
  items.sort((a, b) => a.rank - b.rank || a.time - b.time || String(a.id).localeCompare(String(b.id)));
  return {
    asOf: localTime.format(now),
    dueThrough: localDate.format(endSoon - 1),
    scanAvailable: !!scan?.ok,
    signalCount: processRisks.length,
    scanRef: scan?.ok ? scanRef : null,
    items: items.map(({ time, ...item }) => item),
    sources,
  };
}

function formatList({ asOf, scanAvailable, signalCount, scanRef, items }) {
  const lines = ['## 今日质量优先事项', '', '截至 **' + asOf + '（北京时间）**。临期范围为今天及未来 3 个日历日，过程信号取近 7 天。', ''];
  if (!items.length) lines.push('当前台账中没有查到符合上述范围的未关闭高风险、逾期或临期事项。');
  else {
    lines.push('**' + items.length + ' 项**。先看高风险及 A 级信号，再看逾期和今天到期，其次安排未来 3 天到期的事项。', '',
      '| 优先级 | 事项与记录编号 | 等级及状态 | 责任人 | 截止时间 | 来源 |',
      '| --- | --- | --- | --- | --- | --- |');
    for (const item of items) {
      const identifier = [item.id, item.related && '关联 ' + item.related].filter(Boolean).join(' · ');
      const title = [identifier, item.title].filter(Boolean).join(' · ');
      lines.push('| P' + item.rank + ' | ' + cell(title) + ' | ' +
        cell([item.severity, item.status].filter(Boolean).join(' · ')) + ' | ' +
        cell(item.owner) + ' | ' + cell(item.label) + ' | [' + item.ref + '] |');
    }
    const details = items.filter((item) => item.detail);
    if (details.length) {
      lines.push('', '### 过程信号与建议动作', '');
      details.forEach((item) => lines.push('- **' + cell(item.id) + '** ' + cell(item.detail) + ' [' + item.ref + ']'));
    }
  }
  if (!scanAvailable) lines.push('', '本次未取得 SPC / AQI 风险扫描结果。');
  else if (!signalCount) lines.push('', '近 7 天扫描未返回 A 级过程信号，结论以实际测量和质检记录覆盖为限。 [' + scanRef + ']');
  return lines.join('\n');
}

module.exports = { build, formatList };
