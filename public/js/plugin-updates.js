(function () {
  'use strict';

  if (window.parent === window) return;
  const button = document.getElementById('pluginUpdate');
  const origin = window.location.origin;
  const channel = 'qip-workbench-update';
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
    if (status === 'updated' && /^\d+\.\d+\.\d+$/.test(to)) {
      UI.toast('全质已更新至 ' + to, 'ok');
      return;
    }
    if (status === 'available' || status === 'updating' || status === 'failed') {
      const valid = mode === 'release' ? /^\d+\.\d+\.\d+$/ : /^\d+\.\d+\.\d+(?:\+[\w.-]+)?$/;
      if (!valid.test(to)) return;
      candidate = { to, mode };
      button.title = `${from} → ${to}`;
      button.hidden = false;
      button.disabled = status === 'updating';
      if (button.disabled) label('正在更新插件…', '更新中…');
      else label('当前版本可更新，点击更新', '更新');
      if (status === 'failed') UI.toast(event.data.error || '更新未完成，可重试或到 DSH 插件管理查看安装结果。', 'err');
      return;
    }

    candidate = undefined;
    if (status === 'restart-required') {
      button.hidden = false;
      button.disabled = true;
      button.title = `${from} → ${to}`;
      label('新版已安装，重启 DSH 后生效', '待重启');
      return;
    }
    button.hidden = true;
    button.disabled = false;
  });

  button.addEventListener('click', () => {
    if (candidate) send('update');
  });

  send('read');
})();
