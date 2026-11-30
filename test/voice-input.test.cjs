'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const vm = require('node:vm');
const { createVoice } = require('../src/lib/voice');
const { formatVoiceText } = require('../src/lib/voice-text');

test('voice API requires a ready local recognizer before accepting a recording', async () => {
  const voice = createVoice();
  const stream = Readable.from([Buffer.alloc(16000)]);
  stream.headers = { 'content-type': 'application/octet-stream' };
  assert.equal(voice.status().phase, 'setup');
  await assert.rejects(voice.transcribe(stream, new AbortController().signal), (error) => error.status === 409);
  assert.throws(() => voice.startSession('operator'), (error) => error.status === 409);
});

test('voice homophone corrections use nearby manufacturing context and preserve numbers and identifiers', () => {
  assert.equal(formatVoiceText('请坐根因分析 CT-B02 核对18.4牛米'),'请做根因分析 CT-B02 核对18.4牛米');
  assert.equal(formatVoiceText('工装家具要校准，查看梁据的检定证书'),'工装夹具要校准，查看量具的检定证书');
  assert.equal(formatVoiceText('复核扭矩和弯前校验'),'复核扭矩和班前校验');
  for (const unchanged of ['工装家具下周到货', '请坐，明天下午三点开会', '折弯工位做弯前校验', '检查轮距与扭矩', '轮具待退货']) {
    assert.equal(formatVoiceText(unchanged),unchanged);
  }
});

test('stopping capture delivers the final partial chunk exactly once', () => {
  let Capture;
  const messages = [];
  const context = {
    Float32Array,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage: (value) => messages.push(value) }; } },
    registerProcessor: (name, processor) => { assert.equal(name, 'qip-draft-voice'); Capture = processor; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/voice-capture-worklet.js'), 'utf8'), context);
  const capture = new Capture();
  capture.process([[new Float32Array(2304).fill(.125)]]);
  capture.port.onmessage({ data: 'finish' });
  capture.port.onmessage({ data: 'finish' });
  capture.process([[new Float32Array(4096)]]);
  assert.deepEqual(messages.map((chunk) => typeof chunk === 'string' ? chunk : chunk.length), [2048, 256, 'finished']);
  assert.equal(messages[1][255], .125);
});
