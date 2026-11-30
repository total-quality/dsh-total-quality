(function (global) {
  'use strict';
  const { esc, md } = UI;
  const workspace = document.getElementById('qipWorkspace');
  const pane = document.getElementById('xiaozhiPane');
  const divider = document.getElementById('xiaozhiDivider');
  const input = document.getElementById('xiaozhiInput');
  const form = document.getElementById('xiaozhiForm');
  const log = document.getElementById('xiaozhiMessages');
  const toggle = document.getElementById('xiaozhiToggle');
  const context = document.getElementById('xiaozhiContext');
  const clear = document.getElementById('xiaozhiClear');
  const historyToggle = document.getElementById('xiaozhiHistoryToggle');
  const historyPanel = document.getElementById('xiaozhiHistory');
  const stop = document.getElementById('xiaozhiStop');
  const send = document.getElementById('xiaozhiSend');
  const voiceButton = document.getElementById('xiaozhiVoice');
  const voiceStatus = document.getElementById('xiaozhiVoiceStatus');
  const photoButton = document.getElementById('xiaozhiPhotoButton');
  const photoInput = document.getElementById('xiaozhiPhotoInput');
  const reportButton = document.getElementById('xiaozhiReportButton');
  const photoTray = document.getElementById('xiaozhiPhotoTray');
  const compact = matchMedia('(max-width: 760px)');
  const paneStyle = getComputedStyle(workspace);
  const minWidth = parseFloat(paneStyle.getPropertyValue('--xiaozhi-min'));
  const mainMinWidth = parseFloat(paneStyle.getPropertyValue('--xiaozhi-main-min'));
  const widthKey = 'qip-real-workbench:xiaozhi-width';
  let drag;
  try {
    const savedWidth = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(savedWidth) && savedWidth >= minWidth) {
      workspace.style.setProperty('--xiaozhi-width', savedWidth + 'px');
    }
  } catch (_) { /* Storage may be unavailable in the host. */ }
  const prompts = [
    ['今天最该处理什么', '今天有哪些高风险或即将到期的质量事项？请按优先级给我。'],
    ['查供应商资料', '怎样用平台已有的供应商资料核对来料检验要求？请列出能核实的资料和缺项。'],
    ['找相似案例与专家经验', '请结合历史案例和专家资料，查找重复发生的质量异常通常怎样排查。'],
    ['起草 8D', '根据当前最紧急的一条质量问题，帮我起草 8D 的问题描述、围堵和待核实证据。'],
  ];
  const employeePrompts = [
    ['我今天该先处理什么', '今天我有哪些待办、车间预警或待审批？请按优先级给我。'],
    ['跟进我上报的异常', '我上报的异常现在是什么进度？'],
  ];
  let messages = [];
  let request;
  const makeSession = () => 'xz-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  let session = makeSession();
  const sessionKey = () => global.Workbench?.employee() ? 'qip-real-workbench:xiaozhi-session:employee:' + (global.Signing.state.actor?.id || 'local') : 'qip-real-workbench:xiaozhi-session';
  const chatsPath = '/qip-real-workbench/api/chats';
  const historyScope = { mode: 'xiaozhi' };
  const historyDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
  let restoreTask;
  let loading = false;
  let historyView = false;
  let historyRows = [];
  let historyError = '';
  let sessionEditable = true;
  let revisionTarget;

  function rememberedSession() {
    try { return localStorage.getItem(sessionKey()); }
    catch (_) { return null; }
  }
  function rememberSession(id) {
    try { localStorage.setItem(sessionKey(), id); }
    catch (_) { /* History remains available from the server. */ }
  }
  function forgetSession(id) {
    try {
      if (rememberedSession() === id) localStorage.removeItem(sessionKey());
    } catch (_) { /* The available sessions come from the server. */ }
  }
  async function readHistory() {
    const result = await API.get(chatsPath, historyScope);
    if (!result.ok || !Array.isArray(result.rows)) throw new Error('无法载入历史会话');
    return result.rows;
  }
  async function activateSession(id) {
    const result = await API.get(chatsPath + '/' + encodeURIComponent(id), historyScope);
    if (!result.ok || !Array.isArray(result.row?.messages)) throw new Error('无法载入这段会话');
    session = result.row.id;
    sessionEditable = result.row.editable !== false;
    messages = result.row.messages.map(({ content, ...message }) => ({ ...message, text: content || '' }));
    rememberSession(session);
  }
  function restore() {
    if (restoreTask) return restoreTask;
    restoreTask = (async () => {
      loading = true;
      render();
      try {
        historyRows = await readHistory();
        const preferred = rememberedSession();
        const choice = historyRows.find(({ id,editable }) => id === preferred && editable !== false) || historyRows.find((row) => row.editable !== false);
        if (choice) await activateSession(choice.id);
      } catch (_) {
        historyError = '历史会话暂时无法载入，可点击「历史」重试。';
      } finally {
        loading = false;
        render();
        log.scrollTop = log.scrollHeight;
      }
    })();
    return restoreTask;
  }

  function sourceHtml(source) {
    const name = '[' + source.ref + '] ' + source.title;
    const recordAction = source.issueId ? 'issueDetail' : source.cardId ? 'kbDetail' : '';
    const link = recordAction ? '<button type="button" data-act="'+recordAction+'" data-args=\'' + esc(JSON.stringify({ id: source.issueId || source.cardId })) + '\'>' + esc(name) + '</button>'
      : source.url?.startsWith('/qip-real-workbench/api/') ? '<a href="' + esc(source.url) + '" target="_blank" rel="noopener">' + esc(name) + '</a>'
        : esc(name);
    return '<li class="xiaozhi-source">' + link + '<small>' + esc([source.kind, source.detail].filter(Boolean).join(' · ')) +
      '</small><p>' + esc(source.excerpt) + '</p></li>';
  }

  function renderHistory() {
    if (loading) {
      historyPanel.innerHTML = '<p class="xiaozhi-history-note" role="status">正在载入历史会话…</p>';
      return;
    }
    const error = historyError ? '<p class="xiaozhi-history-note" role="status">' + esc(historyError) + ' ' +
      '<button type="button" class="btn btn-sm" data-xz-history-retry>重试</button></p>' : '';
    historyPanel.innerHTML = error + (historyRows.length ? '<ul class="xiaozhi-history-list">' + historyRows.map((row) => {
      const time = Date.parse(row.updatedAt);
      const details = [row.count + ' 条消息', Number.isFinite(time) ? historyDate.format(time) : '',
        row.shared ? '工作区共享' : row.legacy ? '旧版历史' : ''].filter(Boolean).join(' · ');
      const title = row.title || '小质会话';
      const id = esc(row.id);
      return '<li class="xiaozhi-history-row"><button type="button" class="xiaozhi-history-open" data-xz-session="' + id + '"' +
        (row.id === session ? ' aria-current="true"' : '') + ' title="' + esc(title) + '">' +
        '<strong>' + esc(title) + '</strong><small>' + esc(details) + '</small></button>' +
        '<span>' + (row.canShare ? '<button type="button" class="btn btn-sm" data-xz-share="'+id+'">'+(row.shared?'取消共享':'共享')+'</button> ' : '') +
        (row.editable !== false ? '<button type="button" class="xiaozhi-history-delete" data-xz-delete="' + id + '" title="删除对话" aria-label="' +
        esc('删除对话「' + title + '」') + '">删除</button>' : '') + '</span></li>';
    }).join('') + '</ul>' : (!historyError ? '<p class="xiaozhi-history-note">暂无历史会话</p>' : ''));
  }
  function renderControls() {
    const busy = !!request || loading;
    log.hidden = historyView;
    form.hidden = historyView;
    historyPanel.hidden = !historyView;
    historyToggle.setAttribute('aria-expanded', String(historyView));
    historyToggle.disabled = busy;
    clear.disabled = busy || (!historyView && !messages.length && !input.value);
    send.disabled = busy || historyView || voice.active() || !input.value.trim();
    voiceButton.disabled = busy || historyView;
    stop.hidden = !request;
    reporting.updateControls(busy || historyView || voice.active());
  }
  function render() {
    const employee = global.Workbench?.employee();
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    const open = new Set(Array.from(log.querySelectorAll('details[open]'), (row) => row.dataset.message));
    log.innerHTML = messages.length ? messages.map((message, index) => {
      if (message.role === 'user') return '<div class="xiaozhi-message xiaozhi-user">' + esc(message.text) + '</div>';
      const answer = message.receipt ? '<p><strong>已完成上报</strong></p><p>'+esc(message.receipt.destination+' · '+message.receipt.issueId)+'</p>'+
        '<button type="button" class="btn btn-sm" data-act="issueDetail" data-args=\''+esc(JSON.stringify({id:message.receipt.issueId}))+'\'>查看事项</button>' :
        message.text ? md(message.text) : '';
      const status = UI.answerStatus(message, '<button type="button" class="btn btn-sm" data-xz-resume="' + index + '">继续生成</button>');
      const note = message.note ? '<p class="xiaozhi-history-note">' + esc(message.note) + '</p>' : '';
      const sources = message.sources?.length
        ? '<details class="xiaozhi-sources" data-message="' + index + '"' + (open.has(String(index)) ? ' open' : '') +
          '><summary>查看参考资料（' + message.sources.length + '）</summary><ol>' + message.sources.map(sourceHtml).join('') + '</ol></details>' : '';
      const pending = UI.chatConfirmations(message.pending, 'xzDecision', index);
      return '<article class="xiaozhi-message"><div class="xiaozhi-answer">' + answer + status + note + '</div>' + pending + sources + '</article>';
    }).join('') : '<div class="xiaozhi-welcome"><h3>想了解什么质量问题？</h3>' +
      (employee ? '<p>可查询自己的事项，也可以添加照片后请小质上报异常。</p>' :
        '<p>可查企业知识库、体系文件、专家资料、供应商资料和平台质量数据。</p>') + '</div>' +
      '<div class="xiaozhi-prompts">' + (employee ? employeePrompts : prompts).map(([label, q]) => '<button type="button" data-act="tdAsk" data-args=\'' +
        esc(JSON.stringify({ q })) + '\'>' + esc(label) + '</button>').join('') + '</div>';
    if (!historyView && loading && !messages.length) {
      log.innerHTML = '<p class="xiaozhi-history-note" role="status">正在恢复最近会话…</p>';
    } else if (!historyView && historyError) {
      log.insertAdjacentHTML('afterbegin', '<p class="xiaozhi-history-note" role="status">' + esc(historyError) + '</p>');
    }
    if (historyView) renderHistory();
    renderControls();
    if (atBottom && !pane.hidden && !historyView) log.scrollTop = log.scrollHeight;
  }

  function maxPaneWidth() {
    return Math.max(minWidth, workspace.clientWidth - mainMinWidth);
  }

  function syncDivider(width) {
    divider.setAttribute('aria-valuemin', minWidth);
    divider.setAttribute('aria-valuemax', maxPaneWidth());
    divider.setAttribute('aria-valuenow', Math.round(width));
  }

  function setWidth(requestedWidth) {
    const width = Math.round(Math.max(minWidth, Math.min(requestedWidth, maxPaneWidth())));
    workspace.style.setProperty('--xiaozhi-width', width + 'px');
    syncDivider(width);
    return width;
  }

  function rememberWidth(width) {
    try { localStorage.setItem(widthKey, String(width)); } catch (_) { /* Optional preference. */ }
  }

  function finishDrag() {
    if (!drag) return;
    const { pointerId, width } = drag;
    drag = null;
    workspace.classList.remove('xiaozhi-resizing');
    if (divider.hasPointerCapture(pointerId)) divider.releasePointerCapture(pointerId);
    if (width !== undefined) rememberWidth(width);
  }

  function resize() {
    document.getElementById('content').inert = !pane.hidden && compact.matches;
    if (pane.hidden || compact.matches) finishDrag();
    else syncDivider(pane.getBoundingClientRect().width);
  }

  divider.addEventListener('pointerdown', (event) => {
    if (compact.matches || drag || event.button !== 0) return;
    event.preventDefault();
    divider.focus({ preventScroll: true });
    divider.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, startWidth: pane.getBoundingClientRect().width };
    workspace.classList.add('xiaozhi-resizing');
  });
  window.addEventListener('pointermove', (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    drag.width = setWidth(drag.startWidth + drag.startX - event.clientX);
  });
  function finishPointerDrag(event) {
    if (drag?.pointerId === event.pointerId) finishDrag();
  }
  window.addEventListener('pointerup', finishPointerDrag);
  window.addEventListener('pointercancel', finishPointerDrag);
  divider.addEventListener('lostpointercapture', finishPointerDrag);
  divider.addEventListener('keydown', (event) => {
    const width = pane.getBoundingClientRect().width;
    const step = 24;
    const requested = {
      ArrowLeft: width + step, ArrowRight: width - step, Home: minWidth, End: maxPaneWidth(),
    }[event.key];
    if (!Number.isFinite(requested)) return;
    event.preventDefault();
    rememberWidth(setWidth(requested));
  });
  new ResizeObserver(resize).observe(workspace);

  function display(open) {
    if (pane.hidden === !open) return;
    const focusWasInside = pane.contains(document.activeElement);
    pane.hidden = !open;
    if (!open) voice.cancel();
    document.querySelectorAll('[aria-controls="xiaozhiPane"][aria-expanded]').forEach((button) => {
      button.setAttribute('aria-expanded', String(open));
    });
    resize();
    if (open) {
      global.XiaozhiVoice.warm();
      void reporting.sync();
      void restore();
      log.scrollTop = log.scrollHeight;
      if (!compact.matches && !historyView) input.focus({ preventScroll: true });
    } else if (focusWasInside) {
      const returnTo = document.querySelector('.qa-toolbar [aria-controls="xiaozhiPane"]') || toggle;
      returnTo.focus({ preventScroll: true });
    }
  }

  async function draft(text) {
    const question = String(text || '').trim();
    if (!question) return;
    display(true);
    await restore();
    if (revisionTarget) {
      UI.toast('请先处理输入框中的文件修订草稿。','warn');
      return;
    }
    if (!sessionEditable) resetConversation();
    historyView = false;
    const previous = input.value.trim();
    input.value = previous && previous !== question ? previous + '\n\n' + question : question;
    render();
    input.focus();
    input.setSelectionRange(input.value.length,input.value.length);
  }

  async function ask(text, {issueId} = {}) {
    display(true);
    await restore();
    if (request || loading) {
      if (issueId) UI.toast('请等待当前回答完成，或点击停止后再分析这条事项','warn');
      return;
    }
    if (voice.active()) {
      if (text == null) return;
      voice.cancel();
    }
    historyView = false;
    const question = String(text ?? input.value).trim();
    if (!question) { input.focus(); return; }
    if (text == null && global.Workbench?.employee() && global.XiaozhiIssue.intent(question)) {
      try {
        await reporting.begin(question,messages);
      } catch(error) { UI.toast(error.message,'err'); }
      return;
    }
    if (text == null && reporting.inspectIfAsked(question)) return;
    const revisionFileId = text == null && revisionTarget && question.startsWith(revisionTarget.prefix)
      ? revisionTarget.id : undefined;
    if (issueId || !sessionEditable) resetConversation();
    if (text == null) { input.value = ''; revisionTarget = undefined; }
    const history = messages.filter((message) => message.text && message.state !== 'incomplete')
      .map((message) => ({ role: message.role, content: message.text })).slice(-24);
    const reply = { role: 'assistant', text: '', pending: [] };
    messages.push({ role: 'user', text: question }, reply);
    await deliver(reply, (options) => API.answer('/qip-real-workbench/api/chat/stream', {
      mode: 'xiaozhi', text: question, sessionId: session, history, issueId, revisionFileId,
    }, reply, options));
    if ((reply.text || reply.answerId) && !reply.historyWarning) rememberSession(session);
  }

  async function reviseFile(file) {
    display(true);
    await restore();
    if (request || loading) {
      UI.toast('请等待当前回答完成后再修订文件。','warn');
      return;
    }
    if (input.value.trim() && input.value !== revisionTarget?.prefix) {
      UI.toast('小质还有未发送的内容，请先处理当前输入后再选文件。','warn');
      input.focus();
      return;
    }
    historyView = false;
    if (!sessionEditable) resetConversation();
    const prefix = '请修订《' + file.name + '》：';
    revisionTarget = { id:file.id, prefix };
    input.value = prefix;
    render();
    input.focus();
    input.setSelectionRange(prefix.length,prefix.length);
  }

  async function deliver(reply, run) {
    if (request) return;
    const controller = new AbortController();
    request = controller;
    log.scrollTop = log.scrollHeight;
    try {
      await run({
        signal: controller.signal,
        render: () => { if (request === controller) render(); },
        onAction: (event) => reply.pending.push(event),
      });
    } finally {
      if (request === controller) { request = null; render(); }
    }
  }

  log.addEventListener('click', (event) => {
    const button = event.target.closest('[data-xz-resume]');
    if (!button) return;
    const message = messages[Number(button.dataset.xzResume)];
    if (message?.answerId) deliver(message, (options) => API.resumeAnswer(message, options));
  });

  async function refreshHistory() {
    loading = true;
    historyError = '';
    render();
    try { historyRows = await readHistory(); }
    catch (_) { historyError = '历史会话暂时无法载入。'; }
    finally { loading = false; render(); }
  }
  historyToggle.addEventListener('click', () => {
    if (request || loading) return;
    voice.cancel();
    historyView = !historyView;
    if (historyView) void refreshHistory();
    else render();
  });
  async function deleteSession(row) {
    const accepted = await global.AskConfirm('删除对话', [['对话', row.title || '小质会话'], ['消息', row.count + ' 条']],
      '这段对话及其消息将永久删除。', { sub: '', danger: true, label: '删除对话' });
    if (!accepted || loading || request) return;
    loading = true;
    renderControls();
    try {
      const result = await API.del(chatsPath + '/' + encodeURIComponent(row.id) + '?mode=xiaozhi');
      if (!result.ok) throw new Error(result.error || '服务未确认删除');
      historyRows = historyRows.filter(({ id }) => id !== row.id);
      historyError = '';
      forgetSession(row.id);
      if (row.id === session) resetConversation();
      UI.toast('已删除这段对话', 'ok');
    } catch (error) {
      UI.toast('删除对话失败：' + error.message, 'err');
    } finally {
      loading = false;
      render();
      if (!pane.hidden) historyToggle.focus();
    }
  }
  historyPanel.addEventListener('click', async (event) => {
    if (loading || request) return;
    if (event.target.closest('[data-xz-history-retry]')) return refreshHistory();
    const share = event.target.closest('[data-xz-share]');
    if (share) {
      const row = historyRows.find(({id}) => id===share.dataset.xzShare);
      if (!row?.canShare) return;
      if (!row.shared && !global.confirm('共享后，本工作区的已登录员工可阅读这段对话。确定共享？')) return;
      try {
        await API.put(chatsPath+'/'+encodeURIComponent(row.id)+'/sharing',{shared:!row.shared});
        await refreshHistory();
      } catch (error) { UI.toast(error.message,'err'); }
      return;
    }
    const remove = event.target.closest('[data-xz-delete]');
    if (remove) {
      const row = historyRows.find(({ id }) => id === remove.dataset.xzDelete);
      if (row) await deleteSession(row);
      return;
    }
    const choice = event.target.closest('[data-xz-session]');
    if (!choice) return;
    const id = choice.dataset.xzSession;
    loading = true;
    historyError = '';
    render();
    try {
      if (id !== session) {
        await activateSession(id);
        input.value = '';
      }
      historyView = false;
    } catch (_) {
      historyError = '这段会话暂时无法载入。';
    } finally {
      loading = false;
      render();
      if (!historyView) {
        log.scrollTop = log.scrollHeight;
        if (!pane.hidden) input.focus();
      }
    }
  });
  function resetConversation() {
    voice.cancel();
    revisionTarget = undefined;
    messages = [];
    session = makeSession();
    sessionEditable = true;
    input.value = '';
  }
  const reporting = global.XiaozhiIssue.create({input,photoButton,photoInput,reportButton,tray:photoTray,onAnswer(text) {
    messages.push({role:'assistant',text:'**照片观察 · 请核对**\n\n'+text});
    render();
    log.scrollTop=log.scrollHeight;
  }});
  const voice = global.XiaozhiVoice.bind({ button: voiceButton, input, status: voiceStatus,
    canStart: () => !pane.hidden && !historyView && !request && !loading, onChange: renderControls });
  stop.addEventListener('click', () => request?.abort());
  clear.addEventListener('click', () => {
    if (request || loading) return;
    resetConversation();
    historyView = false;
    historyError = '';
    render();
    input.focus();
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); ask(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  input.addEventListener('input', renderControls);
  compact.addEventListener('change', resize);
  global.XiaoZhi = {
    open: () => display(true),
    close: () => display(false),
    toggle: () => display(pane.hidden),
    ask,
    draft,
    reviseFile,
    syncReportPhotos: () => reporting.sync(),
    reportReceipt: ({receipt}) => {
      input.value='';
      messages.push({role:'assistant',text:'已提交异常 '+receipt.issueId,receipt});
      void reporting.sync();
      render();
      log.scrollTop=log.scrollHeight;
    },
    decide: ({ i, id, approved }) => UI.decideChatConfirmation(messages[i], id, approved, render),
    setPage: (title) => { context.textContent = '当前页面 · ' + title; },
  };
  render();
})(window);
