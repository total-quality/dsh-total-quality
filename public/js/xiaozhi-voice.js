(function (global) {
  'use strict';

  const endpoint = '/qip-real-workbench/api/voice';
  const worklet = '/qip-real-workbench/js/voice-capture-worklet.js';
  const rate = 16000;
  const maxSeconds = 45;
  const chunkSamples = rate * 0.75;
  const pcmHeaders = { 'Content-Type': 'application/octet-stream' };
  const labels = { opening: '取消开启麦克风', recording: '停止录音', processing: '取消转写' };

  function joinSamples(chunks, length) {
    const source = new Float32Array(length);
    let offset = 0;
    for (const chunk of chunks) { source.set(chunk, offset); offset += chunk.length; }
    return source;
  }

  function audioSamples(capture) {
    const source = joinSamples(capture.chunks, capture.count);
    const ratio = capture.context.sampleRate / rate;
    if (ratio === 1) return source;
    const result = new Float32Array(Math.min(Math.floor(source.length / ratio), rate * maxSeconds));
    for (let i = 0; i < result.length; i++) {
      const start = Math.floor(i * ratio);
      result[i] = source[start] + (source[Math.min(start + 1, source.length - 1)] - source[start]) * (i * ratio - start);
    }
    return result;
  }

  function insertDraft(input, { draft, cursor }, text) {
    const index = input.value === draft ? cursor : input.value.length;
    const room = input.maxLength < 0 ? Infinity : input.maxLength - input.value.length;
    if (room <= 0) throw Error('输入框已达字数上限。');
    const before = input.value.slice(0, index);
    const after = input.value.slice(index);
    const prefix = /[a-z\d]$/i.test(before) && /^[a-z\d]/i.test(text) ? ' ' : '';
    const suffix = /^[a-z\d]/i.test(after) && /[a-z\d]$/i.test(text) ? ' ' : '';
    const addition = prefix + text + suffix;
    input.setRangeText(addition.slice(0, room), index, index, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus({ preventScroll: true });
    return addition.length > room;
  }

  async function request(path, options, signal) {
    const headers = new Headers(options?.headers);
    if (global.Workbench?.employee()) headers.set('X-QIP-Workbench','employee');
    const response = await fetch(endpoint + path, { ...options, headers, signal, cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw Error(body?.error || '语音服务暂不可用，请重试。');
    return body;
  }

  function bind({ button, input, status, canStart, onChange }) {
    let current;

    function show(phase, message = '') {
      button.dataset.phase = phase;
      button.setAttribute('aria-pressed', String(phase === 'recording'));
      button.setAttribute('aria-label', labels[phase] || '语音输入');
      button.title = labels[phase] || '语音输入';
      status.textContent = message;
      onChange();
    }

    function release(capture) {
      if (capture.released) return;
      capture.released = true;
      clearInterval(capture.tick);
      clearTimeout(capture.flush);
      capture.stream?.getTracks().forEach((track) => track.stop());
      capture.source?.disconnect();
      capture.node?.disconnect();
      capture.node?.port.close();
      capture.gain?.disconnect();
      if (capture.context?.state !== 'closed') capture.context?.close().catch(() => {});
    }

    function closeSession(capture) {
      if (!capture.sessionPath) return;
      const path = capture.sessionPath;
      capture.sessionPath = '';
      void request(path, { method: 'DELETE', keepalive: true }).catch(() => {});
    }

    function cancel(message = '', phase = 'idle') {
      const capture = current;
      if (capture) {
        current = null;
        capture.controller.abort();
        release(capture);
        closeSession(capture);
      }
      show(phase, message);
    }

    async function prepare(capture) {
      const { signal } = capture.controller;
      let engine = await request('/prepare', { method: 'POST' }, signal);
      while (engine.phase !== 'ready') {
        signal.throwIfAborted();
        if (engine.phase === 'error') throw Error(engine.error || '暂时无法启动语音识别。');
        capture.preparing = engine.phase === 'downloading' ? '正在下载中文语音模型…' : '正在启动语音识别…';
        if (capture.stopping) show('processing', capture.preparing);
        await new Promise((resolve) => setTimeout(resolve, engine.phase === 'downloading' ? 650 : 150));
        signal.throwIfAborted();
        engine = await request('', {}, signal);
      }
      capture.preparing = '';
    }

    function openSession(capture) {
      if (capture.context.sampleRate !== rate) return null;
      return capture.ready.then(async (error) => {
        if (error || current !== capture) return null;
        const { id } = await request('/sessions', { method: 'POST' }, AbortSignal.timeout(5000));
        capture.sessionPath = '/sessions/' + encodeURIComponent(id);
        if (current !== capture) { closeSession(capture); return null; }
        return true;
      }).catch(() => null);
    }

    function enqueue(capture, final) {
      if (!capture.queue) return;
      const { uploadIndex, uploadedCount, count } = capture;
      const length = count - uploadedCount;
      if (!final && length < chunkSamples) return;
      const chunks = capture.chunks.slice(uploadIndex);
      capture.uploadIndex = capture.chunks.length;
      capture.uploadedCount = count;
      capture.queue = capture.queue.then((previous) => {
        if (!previous || current !== capture || !capture.sessionPath) return null;
        return request(capture.sessionPath, {
          method: final ? 'POST' : 'PUT',
          headers: pcmHeaders,
          body: joinSamples(chunks, length).buffer,
        }, capture.controller.signal);
      }).catch(() => { closeSession(capture); return null; });
    }

    async function transcribe(capture) {
      if (current !== capture || capture.transcribing) return;
      capture.transcribing = true;
      release(capture);
      try {
        if (capture.count < capture.context.sampleRate / 4) throw Error('录音太短，请再说一次。');
        enqueue(capture, true);
        const failed = await capture.ready;
        if (current !== capture) return;
        if (failed) throw failed;
        show('processing', '正在转成文字…');
        const streamed = await capture.queue;
        if (current !== capture) return;
        const { text } = streamed || await request('/transcribe', {
          method: 'POST', headers: pcmHeaders, body: audioSamples(capture).buffer,
        }, capture.controller.signal);
        capture.sessionPath = '';
        capture.chunks = [];
        if (current !== capture || !input.isConnected) return;
        const recognized = String(text || '').trim();
        if (!recognized) throw Error('没听清，请靠近麦克风再试。');
        const truncated = insertDraft(input, capture, recognized);
        current = null;
        show('idle', truncated ? '已填至字数上限。' : '');
      } catch (error) {
        if (current === capture) cancel(error.message, 'error');
      }
    }

    function receive(capture, data) {
      if (current !== capture) return;
      if (data === 'finished') { void transcribe(capture); return; }
      if (!(data instanceof Float32Array)) return;
      const take = Math.min(capture.context.sampleRate * maxSeconds - capture.count, data.length);
      if (take <= 0) return;
      capture.chunks.push(data.subarray(0, take));
      capture.count += take;
      if (!capture.stopping) enqueue(capture, false);
    }

    function stop(capture) {
      if (current !== capture || capture.stopping || !capture.node) return;
      capture.stopping = true;
      clearInterval(capture.tick);
      show('processing', capture.preparing || '正在转成文字…');
      capture.flush = setTimeout(() => transcribe(capture), 300);
      capture.node.port.postMessage('finish');
    }

    async function start() {
      const { AudioContext, AudioWorkletNode } = global;
      if (!global.isSecureContext || !navigator.mediaDevices?.getUserMedia || !AudioContext || !AudioWorkletNode) {
        show('error', '此页面无法使用麦克风，请在本机 localhost 或 HTTPS 打开。');
        return;
      }
      const capture = current = { controller: new AbortController(), chunks: [], count: 0, uploadIndex: 0,
        uploadedCount: 0, draft: input.value, cursor: input.selectionEnd };
      try {
        show('opening', '正在开启麦克风…');
        capture.ready = prepare(capture).catch((error) => {
          if (current === capture && !capture.stopping) cancel(error.message, 'error');
          return error;
        });
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
        if (current !== capture) { stream.getTracks().forEach((track) => track.stop()); return; }
        capture.stream = stream;
        stream.getAudioTracks().forEach((track) => track.addEventListener('ended', () => {
          if (current === capture && !capture.stopping) cancel('麦克风已断开，请重试。', 'error');
        }, { once: true }));
        try { capture.context = new AudioContext({ sampleRate: rate }); }
        catch (error) {
          if (error.name !== 'NotSupportedError') throw error;
          capture.context = new AudioContext();
        }
        await capture.context.audioWorklet.addModule(worklet);
        if (current !== capture) return;
        await capture.context.resume();
        if (current !== capture) return;
        capture.source = capture.context.createMediaStreamSource(stream);
        capture.node = new AudioWorkletNode(capture.context, 'qip-draft-voice', { channelCount: 1, channelCountMode: 'explicit' });
        capture.gain = capture.context.createGain();
        capture.gain.gain.value = 0;
        capture.source.connect(capture.node).connect(capture.gain).connect(capture.context.destination);
        capture.queue = openSession(capture);
        capture.node.port.onmessage = ({ data }) => receive(capture, data);
        show('recording', '正在录音 0:00');
        const started = performance.now();
        capture.tick = setInterval(() => {
          const seconds = Math.floor((performance.now() - started) / 1000);
          if (seconds >= maxSeconds) stop(capture);
          else {
            const message = '正在录音 0:' + String(seconds).padStart(2, '0');
            if (status.textContent !== message) status.textContent = message;
          }
        }, 250);
      } catch (error) {
        if (current !== capture) return;
        const message = {
          NotAllowedError: '请在浏览器中允许使用麦克风后重试。',
          NotFoundError: '没有找到可用麦克风。',
          NotReadableError: '麦克风暂不可用，请检查设备。',
        }[error.name] || '无法开启录音，请检查麦克风后重试。';
        cancel(message, 'error');
      }
    }

    button.addEventListener('click', () => {
      if (button.dataset.phase === 'recording') stop(current);
      else if (current) cancel();
      else if (canStart()) void start();
    });
    global.addEventListener('pagehide', () => cancel());
    return { active: () => !!current, cancel: () => cancel() };
  }

  function warm() {
    if (global.isSecureContext && navigator.mediaDevices?.getUserMedia && global.AudioWorkletNode) {
      void request('/warm', { method: 'POST' }).catch(() => {});
    }
  }

  global.XiaozhiVoice = { bind, warm };
})(window);
