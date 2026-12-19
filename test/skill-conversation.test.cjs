'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  const elements = new Map(), sent = [], saved = new Map();
  const noop = () => {};
  function get(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', hidden: true, style: {setProperty: noop}, addEventListener: noop,
      setAttribute: noop, querySelectorAll: () => [], contains: () => false,
      getBoundingClientRect: () => ({width: 490}), focus: noop, setSelectionRange: noop,
    });
    return elements.get(id);
  }
  const ctx = {
    document: {getElementById: get, querySelectorAll: () => []},
    localStorage: {getItem: k => saved.get(k), setItem: (k,v) => saved.set(k,v)},
    matchMedia: () => ({addEventListener: noop}), getComputedStyle: () => ({getPropertyValue: () => '320'}),
    addEventListener: noop, ResizeObserver: class { observe() {} }, AbortController,
    UI: {esc: String, md: String, chatConfirmations: () => '', answerStatus: () => '', toast: noop},
    XiaozhiVoice: {warm: noop, bind: () => ({active: () => false, cancel: noop})},
    API: {
      get: async () => ({ok: true, rows: []}),
      answer: async (_,payload,reply) => { sent.push(payload); reply.text = '模拟答复'; },
    },
  };
  ctx.window = ctx;
  for (const file of ['xiaozhi','pages-qtools']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/js',file+'.js'),'utf8'),ctx);
  }
  return {ctx, sent, saved, input: get('xiaozhiInput'), log: get('xiaozhiMessages')};
}

test('a quality skill replaces the draft and starts an independent chat, even after sending', async () => {
  const {ctx, sent, input, log} = setup();
  const skill = ctx.QToolsViewApi.ask;
  await skill('5Why根因分析');
  const why = input.value;
  assert.match(why,/^用 5Why/);
  await skill('8D工作法');
  assert.match(input.value,/^请以 8D/);
  assert.doesNotMatch(input.value,/5Why/);
  assert.equal(sent.length,0);
  await ctx.XiaoZhi.ask();
  assert.match(log.innerHTML,/模拟答复/);
  await skill('5Why根因分析');
  assert.equal(input.value,why);
  assert.doesNotMatch(log.innerHTML,/模拟答复|请以 8D/);
  await ctx.XiaoZhi.ask();
  assert.notEqual(sent[0].sessionId,sent[1].sessionId);
  assert.equal(sent[1].history.length,0);
  assert.equal(sent[1].text,why);
  await ctx.XiaoZhi.ask('继续');
  assert.equal(sent[2].sessionId,sent[1].sessionId);
  assert.equal(sent[2].history.length,2);
});

test('late responses cannot replace the latest skill session or its draft', async () => {
  const {ctx, sent, input, log, saved} = setup();
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const answer = ctx.API.answer;
  ctx.API.answer = async (_,payload,reply,{render}) => {
    started.resolve(payload.sessionId);
    await gate.promise;
    reply.text = '较晚返回的答复';
    render();
  };
  await ctx.QToolsViewApi.ask('8D工作法');
  const pending = ctx.XiaoZhi.ask();
  const first = await started.promise;
  await ctx.QToolsViewApi.ask('5Why根因分析');
  ctx.API.answer = answer;
  await ctx.XiaoZhi.ask();
  assert.notEqual(sent[0].sessionId,first);
  await ctx.QToolsViewApi.ask('因果图根因分析');
  const draft = input.value;
  gate.resolve();
  await pending;
  assert.doesNotMatch(log.innerHTML,/较晚返回的答复|模拟答复/);
  assert.equal(input.value,draft);
  assert.equal(saved.get('qip-real-workbench:xiaozhi-session'),sent[0].sessionId);
});

test('ordinary shortcuts keep their drafts and a file revision remains protected', async () => {
  const {ctx,input} = setup();
  await ctx.XiaoZhi.draft('第一段');
  await ctx.XiaoZhi.draft('第二段');
  assert.equal(input.value,'第一段\n\n第二段');
  input.value = '';
  await ctx.XiaoZhi.reviseFile({id:'doc-a',name:'手册'});
  await ctx.QToolsViewApi.ask('8D工作法');
  assert.equal(input.value,'请修订《手册》：');
});
