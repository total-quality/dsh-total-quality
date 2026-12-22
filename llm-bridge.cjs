'use strict';
/**
 * 真实大模型桥（DeepSeek Harness 内置 LLM 服务）
 * ------------------------------------------------------------------
 * 不使用任何本地写死的回复：每一次对话都通过 ctx.llm 向真实 DeepSeek 模型发起请求，
 * 无需在本插件里另外填 API Key。
 *
 * 模型策略（2026-11 起）：
 *   ① 默认锁定最新旗舰 —— PREFERRED（deepseek-official / deepseek-flash，即 DeepSeek-V4.1-Flash）；
 *   ② 若宿主要解析不到该模型（prepareCall 失败），自动回落到 Harness 当前选中模型，
 *      并把回落的告警打到日志，不会让对话直接失败；
 *   ③ 可用环境变量覆盖锁定目标：QIP_LLM_PROVIDER / QIP_LLM_MODEL。
 */
const { outbound } = require('./src/lib/privacy');
const PREFERRED = {
  provider: process.env.QIP_LLM_PROVIDER || 'deepseek-official',
  model: process.env.QIP_LLM_MODEL || 'deepseek-flash',
  label: 'DeepSeek-V4.1-Flash',
};

function createBridge(ctx) {
  let retryPinnedAt = 0;
  let lastSuccess = null;
  let lastFailure = null;

  function unavailable(error) {
    if (['MODEL_NOT_FOUND', 'UNKNOWN_MODEL', 'PROVIDER_NOT_FOUND', 'MODEL_UNAVAILABLE', 'PROVIDER_NOT_CONFIGURED'].includes(error?.code)) return true;
    return /(?:unknown|unsupported|unconfigured) (?:model|provider)|(?:model|provider)\b.*(?:not found|not configured|unavailable)|(?:找不到|未找到|未知)(?:该|指定)?(?:模型|供应商|提供商)/i.test(error?.message || '');
  }

  function llmService() {
    try {
      return ctx.get('llm') || null;
    } catch (_) {
      return null;
    }
  }

  /** Harness 当前选中模型（用户在 Harness 里登录/切换的那一个） */
  function harnessSelection() {
    try {
      const model = ctx.get('agentDefaultModel');
      if (!llmService() || !model) return null;
      const sel = model.currentSelection();
      if (!sel || !sel.provider || !sel.model) return null;
      return { provider: sel.provider, model: sel.model, pinned: false };
    } catch (_) {
      return null;
    }
  }

  /** 对外报告的模型：优先锁定模型，锁定失效则回落到 Harness 当前模型 */
  function selection() {
    if (!llmService()) return null;
    if (Date.now() >= retryPinnedAt && PREFERRED.provider && PREFERRED.model) {
      return { provider: PREFERRED.provider, model: PREFERRED.model, label: PREFERRED.label, pinned: true };
    }
    return harnessSelection();
  }

  function noModelError() {
    const err = new Error('Harness 当前没有可用模型（请先在 Harness 里完成模型接入）');
    err.code = 'NO_MODEL';
    return err;
  }

  async function prepare(info, maxTokens, signal, reasoning) {
    const llm = llmService();
    if (!llm) throw noModelError();
    const configure = reasoning === false ? (controls, modelInfo) =>
      modelInfo.reasoning?.efforts?.some(({ id }) => id === 'off') ? { ...controls, reasoningEffort: 'off' } : controls
      : undefined;
    return llm.prepareCall({ provider: info.provider, model: info.model, maxTokens }, signal, configure);
  }

  /** 流式调用一次模型，返回完整文本。 */
  async function invoke({ system, user, maxTokens = 3200, signal, onDelta, keepPartial = false, reasoning: useReasoning, photo, photos = photo ? [photo] : [] }) {
    signal?.throwIfAborted();
    const first = selection();
    if (!first) throw noModelError();

    let info = first;
    let call;
    try {
      call = await prepare(first, maxTokens, signal, useReasoning);
    } catch (err) {
      // 锁定模型宿主解析不到（或该 provider 未登录）：回落到 Harness 当前模型，只回落一次
      signal?.throwIfAborted();
      if (!first.pinned || !unavailable(err)) throw err;
      retryPinnedAt = Date.now() + 60_000;
      const fallback = harnessSelection();
      if (!fallback || (fallback.provider === first.provider && fallback.model === first.model)) throw err;
      console.warn(
        '[qip-real-workbench] 锁定模型 ' + first.provider + ' / ' + first.model + ' 不可用（' + err.message + '），回落到 Harness 当前模型 ' + fallback.provider + ' / ' + fallback.model,
      );
      info = fallback;
      call = await prepare(fallback, maxTokens, signal, useReasoning);
    }
    if (photos.length && call.inputModalities?.includes('image') !== true) {
      const fallback=harnessSelection();
      if (fallback && (fallback.provider!==info.provider || fallback.model!==info.model)) {
        call=await prepare(fallback,maxTokens,signal,useReasoning);
        info=fallback;
      }
      if (call.inputModalities?.includes('image') !== true) {
        throw Object.assign(new Error('当前模型未声明支持图片，可填写照片中看到的现象后上报'),{status:409});
      }
    }
    const content = [{type:'text',text:outbound(String(user))}];
    if (photos.length) {
      const attachments = ctx.get('attachments');
      if (typeof attachments?.saveImage!=='function') throw Object.assign(new Error('当前 DSH 未启用图片处理服务'),{status:409});
      for (const image of photos) {
        signal?.throwIfAborted();
        const attachment = await attachments.saveImage(image);
        signal?.throwIfAborted();
        content.push({type:'image',attachment});
      }
    }

    let text = '';
    let usage = null;
    let finishReason = null;
    const stream = call.stream({
      ...call.config,
      system: outbound(system),
      messages: [{ role: 'user', content }],
      signal,
    });
    try {
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') {
          text += chunk.text;
          if (onDelta) onDelta(chunk.text);
        } else if (chunk.type === 'usage') {
          usage = chunk.usage;
        } else if (chunk.type === 'finish') {
          const kind = chunk.reason && chunk.reason.kind;
          finishReason = kind || null;
          if (kind === 'error' || kind === 'aborted') {
            const failure = (chunk.reason && chunk.reason.failure) || {};
            throw Object.assign(new Error(failure.message || (kind === 'aborted' ? '模型调用被中断' : '模型调用失败')), {
              name: kind === 'aborted' ? 'AbortError' : 'Error', code: failure.code,
            });
          }
        }
      }
    } catch (error) {
      if (!keepPartial || (!text && !signal?.aborted)) throw error;
      finishReason = signal?.aborted || error.name === 'AbortError' ? 'aborted' : 'interrupted';
    }
    if (!keepPartial) {
      signal?.throwIfAborted();
      if (!text.trim()) throw new Error('模型没有返回可用文本');
    }
    if (finishReason === 'stop') lastSuccess = { provider: info.provider, model: info.model, pinned: !!info.pinned, at: new Date().toISOString() };
    lastFailure = null;
    return { text, usage, finishReason, provider: info.provider, model: info.model, pinned: !!info.pinned };
  }

  async function complete(options) {
    try {
      return await invoke(options);
    } catch (error) {
      if (!options.signal?.aborted && error.name !== 'AbortError') {
        lastFailure = { kind: unavailable(error) ? 'model_unavailable' :
          error.name === 'TimeoutError' || error.code === 'ETIMEDOUT' ? 'timeout' : 'request_failed', at: new Date().toISOString() };
      }
      throw error;
    }
  }

  function status() {
    const candidate = selection();
    const sameModel = !!candidate && lastSuccess?.provider === candidate.provider && lastSuccess?.model === candidate.model;
    return { serviceAvailable: !!llmService(), candidate, lastSuccess, lastFailure,
      verified: sameModel && !lastFailure };
  }

  function parseJson(text) {
    const raw = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('自检要求返回 JSON 对象');
    return value;
  }

  async function ping() {
    const steps = [];
    const info = selection();
    steps.push({ name: '① 模型选择', ok: !!info,
      detail: info ? info.provider + ' / ' + info.model : 'Harness 没有可选模型', ms: 0 });
    if (!info) return { ok: false, steps, ...status() };

    const check = async (name, work) => {
      const t0 = Date.now();
      try {
        const detail = await work();
        steps.push({ name, ok: true, detail, ms: Date.now() - t0 });
      } catch (error) {
        steps.push({ name, ok: false, detail: error.message, ms: Date.now() - t0 });
      }
    };
    await check('② 对话能力', async () => {
      const reply = await complete({ system: '您是连通性自检助手。', user: '只回复两个字：正常', maxTokens: 128 });
      return '实际响应 ' + reply.provider + ' / ' + reply.model;
    });
    await check('③ 结构化输出', async () => {
      const reply = await complete({ system: '只输出一个 JSON 对象。', user: '输出 {"ok":true}', maxTokens: 256 });
      const result = parseJson(reply.text);
      if (result.ok !== true) throw new Error('应返回布尔字段 ok=true');
      return 'JSON 已解析并通过字段校验';
    });
    await check('④ 工具编排', async () => {
      const call = await complete({
        system: '只可调用固定的只读统计工具 stat_describe。请用 JSON 指定工具名 tool、参数 args。',
        user: '用 stat_describe 统计数组 [2,4,6]。只输出 {"tool":"stat_describe","args":{"values":[2,4,6]}}',
        maxTokens: 256,
      });
      const action = parseJson(call.text);
      if (action.tool !== 'stat_describe' || JSON.stringify(action.args?.values) !== '[2,4,6]') {
        throw new Error('未获得合格的只读工具调用');
      }
      const tool = require('./src/tools/registry').get('stat_describe');
      if (!tool || tool.write) throw new Error('只读自检工具未注册');
      const result = tool.run({ values: [2, 4, 6] });
      if (!result.ok || result.n !== 3 || result.统计量?.均值 !== 4) throw new Error('只读工具回执校验失败');
      return '实际执行 stat_describe，回执 n=3，均值=4';
    });
    return { ok: steps.every((step) => step.ok), steps, model: lastSuccess, ...status() };
  }

  return { selection, complete, ping, status, preferred: PREFERRED };
}

module.exports = { createBridge, PREFERRED };

