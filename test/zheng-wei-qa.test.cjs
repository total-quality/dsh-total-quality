'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { open, answer, expertFolder, experts } = require('../src/lib/company-library');
const topics = require('../src/data/zheng-wei-qa.json');
const scope = 'expert:zheng-wei';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qip-qa-'));
  const lib = open(root);
  t.after(() => {
    lib.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { lib, root };
}

test('every question retrieves its complete answer including guest attributions', t => {
  const { lib } = fixture(t);
  const rows = topics.flatMap(topic => topic.entries);
  for (const { topic, entries } of topics) {
    assert.doesNotMatch([topic, ...entries].join('\n'), /(?:股份有限公司|有限责任公司|有限公司|集团公司|(?:19|20)\d{2}年|https?:\/\/|\.docx|1[3-9]\d{9})/u);
  }
  assert.equal(topics.length, 34);
  assert.equal(new Set(rows).size, 547);
  assert.equal(rows.filter(text => text.includes('【郑伟老师的回复】')).length, 519);
  for (const entry of rows) {
    const question = entry.match(/^(?:问题|交流案例（嘉宾或配套资料）)　(.+？)\n【/)[1];
    assert.equal(lib.expertEvidence(question, scope)[0], entry);
  }
});

test('bundled evidence stays out of company files, search, and other experts after reopening', t => {
  const { lib, root } = fixture(t);
  const q = '四道质量检查环节分别看什么';
  const other = experts.find(profile => profile.slug !== 'zheng-wei');
  assert.match(lib.expertEvidence(q, scope)[0], /^交流案例.*四道质量检查环节/);
  assert.deepEqual(lib.expertEvidence(q, 'team'), lib.expertEvidence(q, scope));
  assert.deepEqual(lib.expertEvidence(q, 'expert:' + other.slug), []);
  assert.deepEqual(lib.expertEvidence(q, 'company'), []);
  assert.deepEqual(lib.search(q, 'company'), []);
  assert.deepEqual(lib.list().files, []);
  assert.equal(lib.searchableCount(), 0);
  const reopened = open(root);
  try {
    assert.deepEqual(reopened.expertEvidence(q, scope), lib.expertEvidence(q, scope));
    assert.deepEqual(reopened.list('company').files, []);
    assert.deepEqual(fs.readdirSync(path.join(root, 'enterprise-knowledge-files')), []);
  } finally { reopened.close(); }
});

test('expert chat uses the bundled answer and deduplicates existing local copies without revealing files', async t => {
  const { lib } = fixture(t);
  const entry = topics[0].entries[0];
  const question = entry.split('\n')[0].split('　')[1];
  const ask = async (text, expert) => {
    let sent;
    const result = await answer(lib, { async complete({ user, system }) {
      if (text !== '你好') assert.match(system, /不要猜测、确认或复述真实名称/);
      sent = JSON.parse(user);
      return { text: '请核对岗位责任。', finishReason: 'stop' };
    } }, { text, expert }, new AbortController().signal);
    assert.deepEqual(result.sources, []);
    assert(!JSON.stringify(sent).includes('local-copy.txt'));
    return { evidence: sent.evidence, mode: result.mode };
  };
  const fresh = await ask(question, 'zheng-wei');
  assert.equal(fresh.mode, 'grounded');
  assert.equal(fresh.evidence[0], entry);
  assert.deepEqual((await ask('你好', 'zheng-wei')).evidence, []);
  assert.deepEqual((await ask(question, experts[1].slug)).evidence, []);
  await lib.upload(expertFolder('zheng-wei'), 'local-copy.txt', Readable.from([Buffer.from(entry)]));
  for (const expert of ['zheng-wei', '']) {
    const { evidence } = await ask(question, expert);
    assert.equal(evidence.filter(text => text === entry).length, 1);
    assert(evidence.length <= 8);
  }
  assert.deepEqual(lib.list('company').files, []);
});
