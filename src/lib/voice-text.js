'use strict';

// Restrict homophone edits to nearby manufacturing context. Quantities, names,
// identifiers and standalone words are left as the recognizer heard them.
function formatVoiceText(text) {
  return String(text || '').trim()
    .replace(/(请|帮我|先|要)坐(?=根因分析)/g,'$1做')
    .replace(/工装家具(?=[^，。！？\n]{0,12}(?:过程能力|工序|校准|精度))/g,'工装夹具')
    .replace(/梁据(?=的?(?:校准|检定)(?:记录|报告|证书))/g,'量具')
    .replace(/((?:扭矩|扳手)[^，。！？\n]{0,8})弯前校验/g,'$1班前校验');
}

module.exports = { formatVoiceText };
