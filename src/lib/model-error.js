'use strict';

function modelProblem(error) {
  const message = String(error?.message || '');
  if (/insufficient (?:balance|quota)|余额不足|额度不足/i.test(message)) {
    return { reason:'model-balance', message:'DeepSeek 调用额度不足。恢复额度或接入可用模型后可重试。' };
  }
  if (error?.code==='NO_MODEL' || /no API key|missing API key|not authenticated/i.test(message)) {
    return { reason:'model-credentials', message:'DSH 当前没有可用的模型接入。请在 DSH 模型设置中检查接入状态。' };
  }
  return null;
}

module.exports = { modelProblem };
