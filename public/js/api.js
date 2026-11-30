/* ==================================================================
   API 客户端：REST 封装 + SSE 流式对话
   ================================================================== */
(function (global) {
  'use strict';

  function scopedHeaders() {
    return global.Workbench?.employee() ? { 'X-QIP-Workbench': 'employee' } : {};
  }
  function checkSession(response) {
    if (response.status === 401 && global.Signing?.state.actor) location.reload();
  }
  async function req(method, path, body, signal) {
    const opt = { method, headers: scopedHeaders(), signal };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const res = await fetch(path, opt);
    if (!path.startsWith('/qip-real-workbench/api/signing')) checkSession(res);
    const txt = await res.text();
    let json;
    try { json = txt ? JSON.parse(txt) : {}; } catch (e) { throw new Error('服务端返回了非 JSON 内容（HTTP ' + res.status + '）：' + txt.slice(0, 200)); }
    if (!res.ok) throw Object.assign(new Error(json.error || '请求失败（HTTP ' + res.status + '）'),{status:res.status});
    return json;
  }
  function qs(params) {
    const p = new URLSearchParams();
    Object.keys(params || {}).forEach((k) => { if (params[k] !== undefined && params[k] !== null && params[k] !== '') p.set(k, params[k]); });
    const s = p.toString();
    return s ? '?' + s : '';
  }

  const API = {
    get: (path, params, signal) => req('GET', path + qs(params), undefined, signal),
    post: (path, body, signal) => req('POST', path, body || {}, signal),
    put: (path, body) => req('PUT', path, body || {}),
    del: (path) => req('DELETE', path),
    bootstrap: () => req('GET', '/qip-real-workbench/api/bootstrap'),
    health: () => req('GET', '/qip-real-workbench/api/health'),

    /** 工具直接调用（界面按钮） */
    tool: (name, args) => req('POST', '/qip-real-workbench/api/tools/' + name, args || {}),

    chat(payload, onEvent, signal) {
      return API.stream('/qip-real-workbench/api/chat/stream', payload, onEvent, signal);
    },

    async stream(path, payload, onEvent, signal, requireTerminal = false) {
      const res = await fetch(path, {
        method: 'POST', headers: { ...scopedHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal,
      });
      checkSession(res);
      if (!res.ok) {
        let msg = 'HTTP ' + res.status;
        try { const j = await res.json(); msg = j.error || msg; } catch (e) {}
        onEvent({ type: 'error', message: msg, status: res.status });
        return;
      }
      if (requireTerminal && res.headers?.get('Content-Type')?.includes('application/json')) {
        const result = await res.json();
        if (!result.ok) throw new Error(result.error || '回答失败。');
        onEvent({ ...result, type: 'done', content: result.content ?? result.text ?? '' });
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8');
      let buf = '';
      let terminal = false;
      const dispatch = (block) => {
        const payload = block.split(/\r?\n/).filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, '')).join('\n');
        if (!payload || payload === '[DONE]') return;
        const event = JSON.parse(payload);
        if (event.type === 'done' || event.type === 'error') terminal = true;
        onEvent(event);
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          buf += done ? dec.decode() : dec.decode(value, { stream: true });
          let boundary;
          while ((boundary = /\r?\n\r?\n/.exec(buf))) {
            dispatch(buf.slice(0, boundary.index));
            buf = buf.slice(boundary.index + boundary[0].length);
          }
          if (done) break;
        }
        if (buf.trim()) dispatch(buf);
      } finally { reader.releaseLock?.(); }
      if (requireTerminal && !terminal && !signal?.aborted) {
        throw new Error('连接中断，回复尚未完成。');
      }
    },

    async answer(path, payload, message, { field = 'text', signal, render, onAction } = {}) {
      message.running = true;
      message.error = '';
      render?.();
      try {
        await API.stream(path, payload, (event) => {
          if (event.answerId) message.answerId = event.answerId;
          if (event.sessionId) message.sessionId = event.sessionId;
          switch (event.type) {
            case 'status': message.status = event.message; break;
            case 'session': break;
            case 'notice': message.sourceNotice = event.message; break;
            case 'sources': message.sources = event.sources; break;
            case 'content':
              message[field] = (message[field] || '') + event.text;
              message.status = '';
              break;
            case 'done':
              message[field] = event.content;
              message.state = event.state || 'complete';
              for (const key of ['note', 'mode', 'scope', 'sources', 'finishReason', 'historyWarning']) {
                if (event[key] !== undefined) message[key] = event[key];
              }
              break;
            case 'error':
              message.error = event.message;
              message.state = 'incomplete';
              if (event.status === 410) delete message.answerId;
              break;
            case 'confirm_required': onAction?.(event); break;
            default: return;
          }
          render?.();
        }, signal, true);
      } catch (error) {
        message.state = 'incomplete';
        if (!signal?.aborted) message.error = error.message || '连接中断，回复尚未完成。';
      } finally {
        if (signal?.aborted && message.state !== 'complete') {
          message.state = 'incomplete';
          message.error = '已停止生成。';
        }
        message.running = false;
        message.status = '';
        render?.();
      }
    },

    resumeAnswer(message, options) {
      return API.answer('/qip-real-workbench/api/chat/resume?stream=1', { answerId: message.answerId }, message, options);
    },


    /** 文件导入：转 base64 上传 */
    async importFile(file, target, options = {}) {
      const b64 = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result).split(',')[1]);
        fr.onerror = reject;
        fr.readAsDataURL(file);
      });
      return req('POST', '/qip-real-workbench/api/import', { filename: file.name, base64: b64, target, ...options });
    },
  };

  global.API = API;
})(window);
