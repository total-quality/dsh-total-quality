'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function today(scan) {
  const ctx = {
    State: { bootstrap: { counts: {} } },
    API: { get: async (url) => {
      if (url.endsWith('/morning')) return { ok: true, markdown: '完整晨报正文', risks: scan };
      return { ok: true, issues: { total: 1 }, projects: {} };
    } },
  };
  ctx.window = ctx;
  for (const name of ['ui', 'pages-today']) {
    const code = fs.readFileSync(path.join(__dirname, '../public/js', name + '.js'), 'utf8');
    vm.runInNewContext(code, ctx);
  }
  const html = await ctx.Pages.today.render();
  assert.match(html, /data-act="tdBrief"[^>]*>看完整晨报</);
  const button = html.match(/data-act="tdRisks" data-args='([^']+)'>([^<]*)</);
  if (!button) return { html };
  const args = JSON.parse(button[1].replaceAll('&quot;', '"').replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
  let modal;
  ctx.UI.modal = (options) => { modal = options; };
  ctx.TodayApi.showRisks(args);
  return { html, label: button[2], ...modal };
}

test('all risks uses the full scan including grouped references beyond the morning top five', async () => {
  const store = require('../src/lib/store');
  const { registry } = require('../src/agent');
  const previous = store.db;
  try {
    const issues = Array.from({ length: 12 }, (_, i) => ({
      id: 'QI-' + i, title: '轴套外径超差', workshop: Math.floor(i / 2) + '车间', status: '整改中',
    }));
    store.db = { ...previous, spcChars: [], defects: [], issues, projects: [
      { id: 'QP-1', dueAt: '2026-12-20' }, { id: 'QP-2', dueAt: '2026-12-24' },
    ] };
    const scan = registry.get('aqi_risk_scan').run({ days: 7, asOf: '2026-12-28T00:00:00Z' });
    const result = await today(scan);
    assert.equal(result.label, '看全部风险 7');
    assert.equal(result.title, '全部风险');
    assert.equal(result.body.match(/<article /g).length, 7);
    assert.equal(result.body.match(/data-act="issueDetail"/g).length, 12);
    assert.equal(result.body.match(/data-act="projectDetail"/g).length, 2);
    assert.match(result.body, /事项 QI-11</);
    assert.match(result.body, /项目 QP-2</);
    assert.match(result.body, /建议动作/);
    assert.doesNotMatch(result.body, /完整晨报正文/);
  } finally {
    store.db = previous;
  }
});

test('empty scan opens an explicit no-risk state, unavailable scan only offers retry', async () => {
  const empty = await today({ ok: true, 风险清单: [] });
  assert.equal(empty.label, '看全部风险 0');
  assert.match(empty.body, /当前暂无质量风险/);
  for (const scan of [null, { ok: false, 风险清单: [] }]) {
    const result = await today(scan);
    assert.match(result.html, /风险扫描暂时无法加载/);
    assert.match(result.html, /重试加载/);
    assert.doesNotMatch(result.html, /看全部风险|本次扫描未发现/);
  }
});

test('risk text is escaped and a control chart uses its original identifier', async () => {
  const risk = { 特性编号: 'CT-7', 风险源: '@SPC 判异', 等级: 'A', 对象: '<img src=x>', 描述: '异常',
    数据支撑: '测量值 7 < 8', 建议动作: "复查 'A&B' 批" };
  const { body } = await today({ 风险清单: [risk] });
  assert.doesNotMatch(body, /<img/);
  assert.match(body, /测量值 7 &lt; 8/);
  assert.match(body, /复查 &#39;A&amp;B&#39; 批/);
  assert.match(body, /data-act="spcDetail"[^>]+CT-7/);
});
