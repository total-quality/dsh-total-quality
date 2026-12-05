(function () {
  'use strict';

  if (window.parent === window) return;
  const button = document.getElementById('pluginUpdate');
  const origin = window.location.origin;
  const channel = 'qip-workbench-update';
  const releaseRoot = 'https://github.com/total-quality/dsh-total-quality/releases/tag/v';
  const full = document.createElement('span');
  const short = document.createElement('span');
  full.className = 'update-label';
  short.className = 'update-short';
  button.replaceChildren(full, short);
  const send = action => window.parent.postMessage({ channel, action }, origin);
  let candidate;

  function label(text, shortText) {
    full.textContent = text;
    short.textContent = shortText;
    button.setAttribute('aria-label', text);
  }

  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== window.parent || event.data?.channel !== channel) return;
    const { status, from, to, mode } = event.data;
    if (status === 'available' || status === 'updating' || status === 'failed') {
      const valid = mode === 'release' ? /^\d+\.\d+\.\d+$/ : /^\d+\.\d+\.\d+(?:\+[\w.-]+)?$/;
      if (!valid.test(to)) return;
      candidate = { to, mode };
      button.title = `${from} → ${to}`;
      button.hidden = false;
      button.disabled = status === 'updating';
      if (button.disabled) label('正在更新插件…', '更新中…');
      else label('当前版本可更新，点击更新', '更新');
      if (status === 'failed') UI.toast('更新未完成，可重试或到 DSH 插件管理查看安装结果。', 'err');
      return;
    }

    candidate = undefined;
    button.hidden = true;
    button.disabled = false;
    if (status === 'applied') window.location.reload();
    else if (status === 'restart-required') UI.toast('新版已安装，重启 DSH 后生效。', 'ok');
    else if (status === 'overridden') UI.toast('新版已安装，请在 DSH 插件管理中启用。');
  });

  button.addEventListener('click', () => {
    if (candidate?.mode === 'npm') send('update');
    if (candidate?.mode === 'release') window.open(releaseRoot + candidate.to, '_blank', 'noopener,noreferrer');
  });

  send('read');
})();
