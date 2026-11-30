'use strict';

const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { OnlineRecognizer } = require('sherpa-onnx-node');
const { formatVoiceText } = require('./voice-text');

const { modelDir, rate } = workerData;
let recognizer;
const streams = new Map();
const trailingSilence = new Float32Array(rate / 2);

function readyRecognizer() {
  recognizer ||= new OnlineRecognizer({
    featConfig: { sampleRate:rate, featureDim:80 },
    modelConfig: {
      transducer: {
        encoder:path.join(modelDir,'encoder.int8.onnx'),
        decoder:path.join(modelDir,'decoder.onnx'),
        joiner:path.join(modelDir,'joiner.int8.onnx'),
      },
      tokens:path.join(modelDir,'tokens.txt'), numThreads:2, provider:'cpu', debug:0,
    },
    decodingMethod:'modified_beam_search',
    maxActivePaths:4,
    hotwordsFile:path.join(__dirname,'voice-hotwords.txt'),
    hotwordsScore:1.6,
  });
  return recognizer;
}

function checkSamples(bytes) {
  const samples = new Float32Array(bytes);
  let audible = false;
  for (const sample of samples) {
    if (!Number.isFinite(sample) || Math.abs(sample) > 1.01) throw Error('invalid samples');
    if (Math.abs(sample) > 0.002) audible = true;
  }
  return { samples, audible };
}

function decode(bytes, sessionId, final) {
  const { samples, audible } = checkSamples(bytes);
  const current = streams.get(sessionId) || { stream:readyRecognizer().createStream(), audible:false };
  if (sessionId && !final) streams.set(sessionId,current);
  current.audible ||= audible;
  const { stream } = current;
  if (samples.length) stream.acceptWaveform({ sampleRate:rate,samples });
  if (final) {
    if (!current.audible) return '';
    stream.acceptWaveform({ sampleRate:rate,samples:trailingSilence });
    stream.inputFinished();
  }
  while (recognizer.isReady(stream)) recognizer.decode(stream);
  if (final) return formatVoiceText(recognizer.getResult(stream).text);
}

parentPort.on('message', ({ id, bytes, sessionId, final = true, cancel }) => {
  if (cancel) {
    streams.delete(sessionId);
    return;
  }
  try {
    if (bytes) parentPort.postMessage({ id, text:decode(bytes,sessionId,final) });
    else { readyRecognizer(); parentPort.postMessage({ id }); }
  } catch {
    streams.delete(sessionId);
    parentPort.postMessage({ id, error:true });
  } finally {
    if (final) streams.delete(sessionId);
  }
});
