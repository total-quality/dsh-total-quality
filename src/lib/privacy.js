'use strict';

const store = require('./store');

/* ---------------- 敏感信息脱敏 ---------------- */
function maskSensitive(text) {
  if (!text) return text;
  return String(text)
    .replace(/(?<!\d)\d{17}[\dXx](?!\d)/g, '******************')
    .replace(/(?<![A-Z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])/gi, (m) => m.slice(0, 3) + '****' + m.slice(-4))
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, (m) => m.slice(0, 3) + '****' + m.slice(-4));
}

function outbound(value, mask = store.getSetting('agent.maskSensitive', true)) {
  if (Array.isArray(value)) return value.map((item) => outbound(item, mask));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key, /^(?:api[_-]?key|authorization|secret|password|token)$/i.test(key) ? '[已隐藏]' : outbound(item, mask),
  ]));
  if (mask !== false && (typeof value === 'string' || typeof value === 'number')) {
    const text = maskSensitive(String(value));
    return text === String(value) ? value : text;
  }
  return value;
}

module.exports = { maskSensitive, outbound };
