'use strict';

const { randomUUID } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { outbound } = require('./privacy');
const { modelProblem } = require('./model-error');
const turns = new Map();
const retention = 7 * 24 * 60 * 60 * 1000;
const maxTurns = 40;
const ownership = new AsyncLocalStorage();
let persistence;
const owner = () => ownership.getStore() || 'local';
function configurePersistence(adapter) { persistence = adapter; }
function withOwner(id, operation) { return ownership.run(id || 'local', operation); }

function checkpoint(turn) {
  if (!turn.resumable || !persistence) return;
  try {
    if (turn.state === 'complete') persistence.remove(turn.id,turn.owner);
    else persistence.save(turn);
  } catch (error) { console.error('[qip-real-workbench] 保存续写进度失败：',error.code || error.name); }
}

function resolveTurn(id) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return null;
  const saved = turns.get(id) || persistence?.load(id);
  if (!saved || saved.owner !== owner() || (!saved.active && Date.now()-saved.updatedAt >= retention)) return null;
  return saved;
}
const outputTokens = 8192;
const passes = 4;
const limitReasons = new Set(['max-tokens', 'length', 'max_tokens', 'max_output_tokens']);

function isLimit(reason) { return limitReasons.has(reason); }

function hidePrivateText(raw) {
  return String(raw || '').replace(/<(?:think|reasoning)\b[^>]*>[\s\S]*?(?:<\/(?:think|reasoning)>|$)/gi, '');
}

function protocolBody(raw) {
  const value = raw.trimStart();
  const fenced = /^(```|~~~)(?:json)?[ \t]*\r?\n/i.exec(value);
  const body = fenced && /^\s*\{/.test(value.slice(fenced[0].length))
    ? value.slice(fenced[0].length).replace(/\r?\n(?:```|~~~)\s*$/, '') : value;
  return /^\{\s*"(?:thought|reasoning|tool|args|final|answer|ready)"\s*(?::|$)/i.test(body) ||
    /^\{\s*"(?:thou|reas|too|arg|fin|ans|rea)[a-z]*$/i.test(body) ? body : null;
}

// Inspect spelling variants without normalizing legitimate text shown to the user.
function containsToolProtocol(text) {
  const normalized = text.normalize('NFKC')
    .replace(/&(?:amp;)*(?:lt|#0*60|#x0*3c);/gi, '<')
    .replace(/&(?:amp;)*(?:gt|#0*62|#x0*3e);/gi, '>')
    .replace(/\\(?=[<"])/g, '');
  if (/\|\|\s*DSML\s*\|\||<\/?\s*(?:function[_ -]?(?:results?|calls?)|tool[_ -]?(?:results?|calls?)|已执行的工具调用与真实返回|已查询的证据)(?=[\s/>]|$)|<\|[^>\r\n]{0,48}(?:function|tool)[_ ▁-]?(?:calls?|outputs?|results?)/i.test(normalized)) return true;
  if (/^ *\[已执行的工具调用与真实返回\]|^\s*\[(?:真实返回|工具)\]\s*[\w{]|<\/?\s*(?:用户当前问题|检索资料|历史对话|业务台账快照)(?=[ >]|$)/im.test(normalized)) return true;
  return /\{\s*"(?:thought|reasoning|tool|args|ready|tool_calls|function_call)"\s*:/i.test(normalized) ||
    /<\/?\s*(?:function|tool)[_ -][a-z]*$/i.test(normalized.trimEnd());
}

function visibleAnswer(raw, complete = true) {
  const text = hidePrivateText(raw);
  const envelope = protocolBody(text);
  if (!envelope) return containsToolProtocol(text) ? '' : text;
  if (!complete) return '';
  try {
    const parsed = JSON.parse(envelope);
    if (!parsed.tool && typeof (parsed.final ?? parsed.answer) === 'string') {
      const answer = hidePrivateText(parsed.final ?? parsed.answer);
      return protocolBody(answer) || containsToolProtocol(answer) ? '' : answer;
    }
  } catch (_) { /* A truncated or malformed control message is hidden. */ }
  return '';
}

function continuation(previous, returned, anchor) {
  const next = returned.replace(/^[\r\n]*(?=\S)/u, '');
  if (returned.startsWith(anchor)) return returned.slice(anchor.length);
  if (next.startsWith(anchor)) return next.slice(anchor.length);
  const limit = Math.min(previous.length, anchor.length, returned.length);
  const minimum = Math.min(previous.length, 12);
  for (let n = limit; n >= minimum; n--) {
    if (previous.endsWith(returned.slice(0, n))) return returned.slice(n);
  }
  return null;
}

function keep(turn) {
  for (const [id, item] of turns) {
    if (!item.active && Date.now() - item.updatedAt >= retention) turns.delete(id);
  }
  if (turns.size >= maxTurns && !turns.has(turn.id)) {
    const oldest = [...turns].find(([, item]) => !item.active);
    if (oldest) turns.delete(oldest[0]);
    else return false;
  }
  turns.set(turn.id, turn);
  return true;
}

function snapshot(turn) {
  return {
    text: turn.text, state: turn.state, finishReason: turn.reason, model: turn.model,
    continuationCount: turn.calls > 0 ? turn.calls - 1 : 0, usage: turn.usage,
    ...(turn.resumable ? { answerId: turn.id } : {}),
  };
}

async function generate(turn, llm, { signal, onUpdate } = {}) {
  turn.active = true;
  turn.state = 'incomplete';
  let missed = 0;
  let retryBudget = false;
  try {
    for (let pass = 0; pass < passes; pass++) {
      signal?.throwIfAborted();
      const ongoing = turn.text.length > 0;
      const previous = outbound(turn.text.slice(-5500));
      const anchor = previous.slice(-96);
      const user = ongoing ? turn.user + '\n\n' + JSON.stringify({
        已交付正文末段: previous,
        精确衔接标记: anchor,
        要求: '开头逐字输出精确衔接标记，保留其中所有换行和空格。紧接着从断点续写剩余正文，勿重复已交付内容。完成原问题所需全部章节，保持引用编号和 Markdown 表格结构。不要输出衔接说明。',
      }) : turn.user;
      const system = missed ? turn.system + '\n上一段未形成可交付的正文。重新按原问题直接写面向用户的回答，只用普通 Markdown，勿复述任何后台交互。' : turn.system;
      let part;
      try {
        turn.calls++;
        part = await llm.complete({
          system, user, signal, keepPartial: true,
          maxTokens: retryBudget || missed ? outputTokens * 2 : outputTokens,
          reasoning: retryBudget || ongoing || missed ? false : turn.reasoning,
        });
      } catch (error) {
        turn.reason = signal?.aborted ? 'aborted' : modelProblem(error)?.reason || 'interrupted';
        break;
      }
      turn.model = part.model || turn.model;
      turn.usage = part.usage || turn.usage;
      turn.reason = part.finishReason || 'interrupted';
      const natural = turn.reason === 'stop' && !signal?.aborted;
      if (['filtered', 'content-filter', 'content_filter', 'refusal'].includes(turn.reason)) break;
      const raw = visibleAnswer(part.text, natural);
      const append = raw && ongoing ? continuation(previous, raw, anchor) : raw;
      if (append && (ongoing || append.trim())) {
        const duplicate = ongoing && turn.text.endsWith(append);
        if (!duplicate) {
          turn.text += append;
          onUpdate?.(append, turn.resumable ? turn.id : undefined);
          missed = 0;
          retryBudget = false;
        } else {
          turn.reason = 'no-progress';
          if (++missed >= 2) break;
          continue;
        }
      } else {
        if (signal?.aborted) break;
        retryBudget = true;
        if (++missed >= 2) {
          if (natural) turn.reason = 'no-progress';
          break;
        }
        continue;
      }
      if (natural) { turn.state = 'complete'; break; }
      if (signal?.aborted || !isLimit(turn.reason)) break;
    }
  } catch (error) {
    if (!signal?.aborted) throw error;
  } finally {
    if (signal?.aborted && turn.state !== 'complete') turn.reason = 'aborted';
    turn.active = false;
    turn.updatedAt = Date.now();
    checkpoint(turn);
    console.info('[qip-real-workbench] 对话输出', JSON.stringify({
      state: turn.state, reason: turn.reason, calls: turn.calls, model: turn.model, usage: turn.usage,
    }));
  }
  return snapshot(turn);
}

function start(llm, options) {
  const turn = {
    id: randomUUID(), owner:owner(), system: options.system, user: options.user, reasoning: options.reasoning,
    questionOnly: options.questionOnly === true,
    text: '', model: null, reason: 'interrupted', active: false, calls: 0, updatedAt: Date.now(),
  };
  turn.resumable = keep(turn);
  if (turn.resumable) options.onStart?.(turn.id);
  return generate(turn, llm, options);
}

function discard(id) {
  const turn = resolveTurn(id);
  if (!turn) return;
  if (turn.active) throw Object.assign(new Error('这条回复正在续写，请等它结束后再删除。'),{status:409});
  persistence?.remove(id,turn.owner);
  turns.delete(id);
}
const hasActive = () => [...turns.values()].some((turn) => turn.active);
const clear = () => turns.clear();

function canResume(id) {
  const turn = resolveTurn(id);
  return !!turn && turn.state !== 'complete';
}

async function resume(llm, id, options) {
  const turn = resolveTurn(id);
  if (!turn) {
    throw Object.assign(new Error('续写已过期，请重新提问。'), { status: 410 });
  }
  if (turn.active) throw Object.assign(new Error('这条回复仍在生成，请稍后继续。'), { status: 409 });
  if (turn.state === 'complete') return snapshot(turn);
  const connector = turn.questionOnly ? options.questionModel : llm;
  if (!connector) {
    throw Object.assign(new Error(turn.questionOnly ? '暂时无法连接模型，请稍后继续。'
      : '续写需要使用这条回答的企业资料，请检查模型连接和模型数据权限。'), {status:503});
  }
  if (!keep(turn)) throw Object.assign(new Error('正在处理其他回复，请稍后继续。'),{status:409});
  return generate(turn, connector, options);
}

module.exports = { start, resume, canResume, discard, hasActive, clear, isLimit, visibleAnswer, configurePersistence, withOwner };
