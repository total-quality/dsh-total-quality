'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const browser = vm.createContext({});
browser.window = browser;
for (const name of ['vendor/markdown-it-15.0.3.umd.min.js', 'js/ui.js']) {
  const file = path.join(__dirname, '../public', name);
  vm.runInContext(fs.readFileSync(file, 'utf8'), browser, {filename:name});
}
const render = browser.UI.md;

test('a long root cause reply keeps tables, citations, and structured lists', () => {
  const report = [
    '# 螺纹扭矩根因分析',
    '',
    '> 范围为近期观测，两组口径仍需核查。',
    '',
    '## 已核实事实',
    '',
    '| 事实 | 数值 | 来源 |',
    '| :--- | ---: | --- |',
    '| **偏低** | 12.73 N·m | @MES [1] |',
    '| 样本 | 299 | 数据 A \\| 数据 B |',
    '',
    '## 验证办法',
    '',
    '**支持证据**\\',
    '',
    '- 两个事件相差约 2\\~3 周。',
    '-',
    '',
    '- \\',
    '',
    '- 保留原始批次号 \\#QI-S-0116',
    '',
    '1、 先查扳手校验记录。',
    '2、 复测并保存**原始记录**。',
    '',
    '假设 | 依据',
    '--- | ---',
    "暂未确认 | `quantity=4`",
  ].join('\r\n');
  const html = render(report);
  assert.equal((html.match(/class="markdown-table-scroll"/g) || []).length,2);
  assert.match(html, /<h1>螺纹扭矩根因分析<\/h1>/);
  assert.match(html, /<thead>[\s\S]*?<th style="text-align:right">数值<\/th>/);
  assert.match(html, /<td[^>]*><strong>偏低<\/strong><\/td>/);
  assert.match(html, /数据 A \| 数据 B/);
  assert.match(html, /<blockquote>[\s\S]*?范围为近期观测/);
  assert.match(html, /<ol>[\s\S]*?<\/ol>/);
  assert.match(html, /<code>quantity=4<\/code>/);
  assert(!html.includes('\\'));
  assert.doesNotMatch(html, /<li>(?:\s|<p>|<\/p>)*<\/li>/);
  assert.match(html, /2~3 周/);
  assert.match(html, /#QI-S-0116/);
});

test('literal code and untrusted model markup stay inert', () => {
  const html = render([
    '```text',
    '- \\',
    'C:\\quality\\reports',
    '```',
    '',
    '<img src="https://example.invalid" onerror="alert(1)">',
    '',
    '![原件截图](https://example.invalid/track.png)',
    '',
    '[恶意链接](javascript:alert%281%29)',
    '',
    '[原件](/qip-real-workbench/api/enterprise-kb/files/abc)',
  ].join('\n'));
  assert.match(html, /<pre><code[^>]*>- \\\nC:\\quality\\reports\n<\/code><\/pre>/);
  assert.match(html, /&lt;img src=/);
  assert.doesNotMatch(html, /<img\b|href="javascript:|src="https:/);
  assert.match(html, /href="\/qip-real-workbench\/api\/enterprise-kb\/files\/abc" target="_blank" rel="noopener noreferrer"/);
});
