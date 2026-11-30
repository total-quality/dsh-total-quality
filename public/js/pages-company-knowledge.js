(function (global) {
  'use strict';
  const { esc, toast, modal, closeModal, md, act } = UI;
  const base = '/qip-real-workbench/api/enterprise-kb';
  const chatsPath = '/qip-real-workbench/api/chats';
  const library = { data: null, left: 'manuals', selected: 'quality-manuals', collapsed: new Set(['experts']), uploading: false };
  const ask = { data: null, expert: '', profileTab: 'intro', browseTeam: false, history: null, conversations: new Map() };
  const request = () => API.get(base);
  const children = (id) => library.data.folders.filter((folder) => folder.parentId === id);
  const folder = (id) => library.data.folders.find((row) => row.id === id);
  const fileUrl = (id) => base + '/files/' + encodeURIComponent(id);
  const matterLabels = {queued:'等待 AI 识别事项',done:'事项识别完成',review:'事项识别待复核',unreadable:'无可识别的正文'};
  const button = (text, action, id = '', style = 'btn btn-sm') =>
    `<button type="button" class="${style}" data-knowledge-action="${action}" data-id="${esc(id)}">${text}</button>`;

  function lineage(id) {
    const entries = [];
    for (let current = folder(id); current; current = folder(current.parentId)) entries.unshift(current);
    return entries;
  }

  function selection() {
    if (!folder(library.left)) library.left = 'system';
    if (!folder(library.selected) || !lineage(library.selected).some((row) => row.id === library.left)) library.selected = library.left;
  }

  function directoryRow(entry, active, action) {
    const name = esc(entry.name);
    const nextCount = children(entry.id).length;
    return `<div class="ek-dir${active ? ' is-active' : ''}">
      <button type="button" class="ek-dir-name" data-knowledge-action="${action}" data-id="${esc(entry.id)}"${active ? ' aria-current="true"' : ''} title="${name}">
        <span>${name}</span>${nextCount && action === 'selectSub' ? '<small>' + nextCount + '</small>' : ''}
      </button>
      ${active && !entry.pinned ? `<div class="ek-dir-tools">
        <button type="button" data-knowledge-action="rename" data-id="${esc(entry.id)}" title="重命名" aria-label="重命名 ${name}">✎</button>
        <button type="button" data-knowledge-action="removeFolder" data-id="${esc(entry.id)}" title="删除空目录" aria-label="删除目录 ${name}">×</button>
      </div>` : ''}
    </div>`;
  }

  function middleRows(id, selectedPath) {
    return children(id).map((entry) => directoryRow(entry, entry.id === library.selected, 'selectSub') +
      (selectedPath.includes(entry.id) && children(entry.id).length ? '<div class="ek-directory-nested">' + middleRows(entry.id, selectedPath) + '</div>' : '')).join('');
  }

  function prettySize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    return bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function libraryMarkup() {
    selection();
    const current = folder(library.selected);
    const branch = folder(library.left);
    const parts = lineage(current.id);
    const showFiles = current.scope !== 'experts';
    const canEdit = showFiles;
    const files = library.data.files.filter((file) => file.folderId === current.id);
    const pathMarkup = parts.map((item) => `<button type="button" data-knowledge-action="breadcrumb" data-id="${esc(item.id)}">${esc(item.name)}</button>`).join('<span aria-hidden="true">/</span>');
    const groups = children(null).map((root) => {
      const collapsed = library.collapsed.has(root.id);
      return `<section class="ek-category">
        <div class="ek-category-head">
          <button type="button" class="ek-category-toggle" data-knowledge-action="toggle" data-id="${esc(root.id)}" aria-expanded="${!collapsed}"><span aria-hidden="true">${collapsed ? '▸' : '▾'}</span> ${esc(root.name)}</button>
          ${root.scope === 'experts' ? '' : `<button type="button" class="ek-add-root" title="新建分类" aria-label="在${esc(root.name)}中新增分类" data-knowledge-action="newFolder" data-id="${esc(root.id)}">+</button>`}
        </div>
        ${collapsed ? '' : '<div class="ek-category-items">' + (children(root.id).map((item) =>
          directoryRow(item, item.id === library.left, 'selectLeft')).join('') ||
          '<div class="ek-empty-inline">暂无分类</div>') + '</div>'}
      </section>`;
    }).join('');
    const indexing = files.some((file) => file.indexStatus === 'indexing');
    const fileRows = files.map((file) => {
      const origin = file.legacyOriginal ? '8009 导入原件' : '';
      const indexed = file.indexStatus === 'indexing' ? '正在索引正文' : file.indexStatus === 'indexed' ? file.chunkCount + ' 个文本片段' :
        file.indexStatus === 'partial' ? file.chunkCount + ' 个片段 · 部分正文已收录' : '仅按文件名检索';
      const version = file.revisionState && file.revisionState !== 'uncontrolled'
        ? [[file.documentNumber,file.revision].filter(Boolean).join(' '), file.effective ? '生效中' : ({draft:'草稿',withdrawn:'已停用',cancelled:'已取消'}[file.revisionState] || '未生效或已替代'), file.effectiveFrom].filter(Boolean).join(' · ')
        : file.effective ? '' : '已替代';
      const status = [origin, indexed, version, matterLabels[file.matterState]].filter(Boolean).join(' · ');
      return `<article class="ek-file">
        <div class="ek-file-title"><strong>${esc(file.name)}</strong><small>${file.size ? prettySize(file.size) + ' · ' : ''}${esc(status)}</small></div>
        <div class="ek-actions"><a class="btn btn-sm" href="${esc(fileUrl(file.id))}" download>下载</a>
        ${file.chunkCount > 0 ? button('索引正文', 'passages', file.id) : ''}
        ${file.matterState ? button('事项识别', 'matter', file.id) : ''}
        ${global.Signing.canManage() && current.scope === 'company' && !current.id.startsWith('business-import') &&
          file.effective && !file.legacyOriginal && /\.(docx|xlsx)$/i.test(file.name) ? button('小质修订', 'reviseFile', file.id) : ''}
        ${global.Signing.canManage() ? button('版次', 'version', file.id, 'btn btn-sm') : ''}
        ${global.Signing.canManage() && file.revisionState === 'released' && current.scope==='company' && !/^(business-import|employee-submission)/.test(current.id)
          ? act('员工阅读范围','employeeDocScope',{id:file.id},'btn btn-sm') : ''}
        ${!global.Signing.canManage() || ['released','withdrawn','cancelled'].includes(file.revisionState) ? '' : button('删除', 'removeFile', file.id, 'btn btn-sm ek-danger')}</div></article>`;
    }).join('');
    return `
      <div class="ek-toolbar"><span>归档体系文件、产品资料、工艺资料和专家资料</span><div class="ek-actions"><a class="btn btn-sm" href="#remoteKnowledge">远程知识库</a> ${button('问问题', 'openAsk', '', 'btn btn-sm')}</div></div>
      <div class="ek-grid">
        <section class="ek-panel"><header>文件分类</header><div class="ek-panel-list">${groups}</div></section>
        <section class="ek-panel"><header><span>${esc(branch.name)}</span>${canEdit ? button('+ 新建子目录', 'newFolder', current.id) : ''}</header>
          <div class="ek-panel-list">${middleRows(branch.id, parts.map((entry) => entry.id)) || '<div class="ek-empty-inline">暂无子目录</div>'}</div>
        </section>
        <section class="ek-panel ek-file-pane">
          <header><div class="ek-breadcrumb" aria-label="当前目录">${pathMarkup}</div>
            ${canEdit ? button('上传文件', 'chooseFiles', '', 'btn btn-primary btn-sm') : ''}</header>
          <input type="file" multiple class="ek-file-input" aria-label="上传企业知识库文件" hidden>
          <div class="ek-panel-list" data-ek-drop>
            ${fileRows || '<div class="ek-empty"><strong>' + (showFiles ? '当前目录还没有文件' : '请先选择具体专家') + '</strong>' +
              (canEdit ? '<p>可上传 Word、Excel、带文字的 PDF 或文本文件。</p>' : '') + '</div>'}
            <p class="ek-upload-status" role="status"></p>
          </div>
        </section>
      </div>
      <div class="ek-stats"><div><strong>${files.length}</strong><span>当前目录文档</span></div><div><strong>${files.reduce((total, file) => total + file.chunkCount, 0)}</strong><span>${indexing ? '已索引文本片段 · 索引进行中' : '当前目录已索引文本片段'}</span></div></div>`;
  }

  let indexPoll;
  function watchIndex() {
    clearTimeout(indexPoll);
    const root = document.getElementById('enterpriseKnowledge');
    if (!root || !library.data.files.some((file) => file.indexStatus === 'indexing' ||
      file.matterState === 'queued' && global.State.bootstrap?.settings?.llm?.hasApiKey)) return;
    indexPoll = setTimeout(async () => {
      if (!root.isConnected) return;
      if (library.uploading || document.querySelector('.dm-overlay')) { watchIndex(); return; }
      try { await reloadLibrary(); }
      catch { watchIndex(); }
    }, 2500);
  }

  function repaintLibrary() {
    const root = document.getElementById('enterpriseKnowledge');
    if (!root) return;
    const positions = Array.from(root.querySelectorAll('.ek-panel-list'), (pane) => pane.scrollTop);
    root.innerHTML = libraryMarkup();
    root.querySelectorAll('.ek-panel-list').forEach((pane, i) => { pane.scrollTop = positions[i] || 0; });
    watchIndex();
  }

  async function reloadLibrary() {
    library.data = await request();
    repaintLibrary();
  }
  global.addEventListener('qip:knowledge-revised', () => {
    if (document.getElementById('enterpriseKnowledge') && !library.uploading) {
      reloadLibrary().catch(error=>toast(error.message,'err'));
    }
  });

  async function showMatter(id) {
    const result = await API.get(fileUrl(id) + '/matter');
    const list = (title, entries) => entries?.length ? '<p><strong>'+title+'</strong></p><ul>' +
      entries.map((entry) => '<li>' + (entry.id ? '<button type="button" class="btn btn-sm" data-act="issueDetail" data-args=\''+
        esc(JSON.stringify({id:entry.id}))+'\'>'+esc(entry.id)+'</button> ' : '') +
        esc([entry.title,entry.part && '片段 '+entry.part,entry.reason].filter(Boolean).join(' · '))+'</li>').join('')+'</ul>' : '';
    const message = result.error || (result.state === 'queued' ? '文件已保存。模型可用时会自动识别。' :
      result.state === 'unreadable' ? '这份原件暂时没有可读取的正文。' : '未发现需要新建的质量事项。');
    const resultBody = list('已登记',result.created) + list('已有事项',result.duplicates) + list('需要复核',result.review);
    const panel = modal({title:'文件事项识别',sub:matterLabels[result.state],body:resultBody || '<p>'+esc(message)+'</p>',
      footer:result.error && global.Signing.canManage() ? '<button type="button" class="btn btn-primary" data-matter-retry>重试识别</button>' : ''});
    panel.querySelector('[data-matter-retry]')?.addEventListener('click',async(event) => {
      const button=event.currentTarget;
      button.disabled=true;
      try { await API.post(fileUrl(id)+'/matter'); closeModal(); await reloadLibrary(); }
      catch (error) { button.disabled=false; toast(error.message,'err'); }
    });
  }

  async function showPassages(id) {
    let page = 1;
    let query = '';
    const file = library.data.files.find((row) => row.id === id);
    if (!file) return;
    modal({
      title: '索引正文',
      sub: esc(file.name),
      body: `<form class="ek-passage-search"><input name="term" aria-label="搜索此文件正文" placeholder="搜索此文件正文" maxlength="180"><button class="btn" type="submit">搜索</button></form>
        <div class="ek-passages" aria-live="polite"></div><div class="ek-passage-pages"></div>`,
      onMount(panel) {
        const form = panel.querySelector('.ek-passage-search');
        const results = panel.querySelector('.ek-passages');
        const pages = panel.querySelector('.ek-passage-pages');
        let requestNumber = 0;
        async function load() {
          const number = ++requestNumber;
          results.textContent = '正在读取正文…';
          pages.replaceChildren();
          try {
            // API.get encodes its complete URL, so let URLSearchParams handle the query directly.
            const params = new URLSearchParams({ page: String(page), q: query });
            const response = await fetch(base + '/passages/' + encodeURIComponent(id) + '?' + params);
            const data = await response.json();
            if (number !== requestNumber) return;
            if (!response.ok || !data.ok) throw new Error(data.error || '无法读取索引正文');
            results.innerHTML = data.rows.length ? data.rows.map((row) =>
              `<article><strong>片段 ${row.part}</strong><p>${esc(row.text)}</p></article>`).join('') :
              '<p>' + (data.indexStatus === 'indexing' ? '正文正在索引，请稍后重试。' : '没有找到匹配的文本片段。') + '</p>';
            if (data.total > 10) {
              const count = Math.ceil(data.total / 10);
              pages.innerHTML = '<button type="button" class="btn btn-sm" data-page-step="-1"' + (page <= 1 ? ' disabled' : '') +
                '>上一页</button><span>' + page + ' / ' + count + '</span><button type="button" class="btn btn-sm" data-page-step="1"' +
                (page >= count ? ' disabled' : '') + '>下一页</button>';
            }
          } catch (error) {
            if (number === requestNumber) results.textContent = error.message;
          }
        }
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          query = form.elements.term.value.trim();
          page = 1;
          load();
        });
        pages.addEventListener('click', (event) => {
          const step = event.target.closest('button[data-page-step]');
          if (!step || step.disabled) return;
          page += Number(step.dataset.pageStep);
          load();
        });
        load();
      },
    });
  }

  function openFolderForm(id, editing) {
    const target = folder(id);
    if (!target) return;
    modal({
      title: editing ? '重命名目录' : '新建目录',
      sub: esc(target.name), width: 'narrow',
      body: `<form class="ek-edit-form"><label>目录名称<input name="folderName" value="${editing ? esc(target.name) : ''}" required maxlength="100" autocomplete="off"></label>
        <button class="btn btn-primary" type="submit">保存</button></form>`,
      onMount(panel) {
        const form = panel.querySelector('form');
        form.elements.folderName.focus();
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const submit = form.querySelector('button');
          submit.disabled = true;
          try {
            const payload = editing ? { id } : { parentId: id };
            const result = await API.post(base + '/folders', { ...payload, name: form.elements.folderName.value });
            closeModal();
            if (!editing) {
              library.selected = result.folder.id;
              if (!target.parentId) library.left = result.folder.id;
              library.collapsed.delete(target.id);
            }
            await reloadLibrary();
          } catch (error) {
            submit.disabled = false;
            toast(error.message, 'err');
          }
        });
      },
    });
  }

  function openVersionForm(id) {
    const file = library.data.files.find((row) => row.id === id);
    if (!file) return;
    const locked = ['released','withdrawn','cancelled'].includes(file.revisionState);
    const fields = [
      ['documentNumber','文件编号','text',100], ['revision','版次','text',30],
      ['effectiveFrom','生效日期','date',10], ['product','适用产品','text',80], ['process','适用工序','text',80],
    ].map(([name,label,type,max]) => `<label class="qip-business-field">${label}<input class="inp" name="${name}" type="${type}"
      maxlength="${max}" value="${esc(file[name] || '')}" ${locked ? 'readonly' : ''} ${name === 'documentNumber' || name === 'revision' ? 'required' : ''}></label>`).join('');
    const candidates = library.data.files.filter((row) => row.id !== id &&
      (['released','withdrawn'].includes(row.revisionState) || file.supersedes === row.id));
    modal({
      title:'文件版次', sub:esc(file.name),
      body:`<form class="ek-edit-form qip-business-form">${fields}
        <label class="qip-business-field">替代的版次<select class="inp" name="supersedes" ${locked ? 'disabled' : ''}><option value="">首次发布</option>
        ${candidates.map((row) => `<option value="${esc(row.id)}" ${row.id === file.supersedes ? 'selected' : ''}>${esc([row.documentNumber,row.revision,row.product,row.process,row.name].filter(Boolean).join(' · '))}</option>`).join('')}
        </select></label>
        ${file.revisionState === 'released' ? '<button class="btn" type="submit" value="withdrawn">停用此版</button>'
          : locked ? '' : '<div class="qip-business-actions"><button class="btn" type="submit" value="draft">保存草稿</button><button class="btn btn-primary" type="submit" value="released">发布版次</button></div>'}
        <p class="qip-business-error" role="alert"></p></form>`,
      onMount(panel) {
        const form = panel.querySelector('form');
        form.onsubmit = async (event) => {
          event.preventDefault();
          const button = event.submitter;
          if (!button) return;
          button.disabled = true;
          try {
            await API.put(fileUrl(id) + '/version', { ...Object.fromEntries(new FormData(form)), revisionState:button.value });
            closeModal();
            await reloadLibrary();
            toast('版次已更新','ok');
          } catch (error) { form.querySelector('[role=alert]').textContent = error.message; }
          finally { button.disabled = false; }
        };
      },
    });
  }

  function removeEntry(id, type) {
    const target = type === 'folders' ? folder(id) : library.data.files.find((file) => file.id === id);
    if (!target) return;
    modal({
      title: type === 'folders' ? '删除空目录' : '删除知识库文件',
      body: `<p>${esc(target.name)}</p><p>删除后无法恢复。</p>`, width: 'narrow',
      footer: '<button type="button" class="btn" data-ek-cancel>取消</button><button type="button" class="btn qms-confirm-remove" data-ek-confirm>确认删除</button>',
      onMount(panel) {
        panel.querySelector('[data-ek-cancel]').addEventListener('click', closeModal);
        const confirm = panel.querySelector('[data-ek-confirm]');
        confirm.addEventListener('click', async () => {
          confirm.disabled = true;
          try {
            await API.del(base + '/' + type + '/' + encodeURIComponent(id));
            if (type === 'folders' && library.selected === id) {
              library.selected = target.parentId;
              if (library.left === id) library.left = target.parentId;
            }
            closeModal();
            await reloadLibrary();
            toast('已删除', 'ok');
          } catch (error) {
            confirm.disabled = false;
            toast(error.message, 'err');
          }
        });
      },
    });
  }

  async function uploadFiles(files) {
    const selected = folder(library.selected);
    if (!files.length || library.uploading || !selected || selected.scope === 'experts') return;
    const target = library.selected;
    library.uploading = true;
    const uploadButton = document.querySelector('[data-knowledge-action="chooseFiles"]');
    if (uploadButton) uploadButton.disabled = true;
    const errors = [];
    const unique = [...files];
    let uploaded = 0;
    let removedExamples = 0;
    let cleanupPending = false;
    try {
      for (const [index, file] of unique.entries()) {
        const indicator = document.querySelector('.ek-upload-status');
        if (indicator) indicator.textContent = `正在上传并索引 ${index + 1} / ${unique.length}`;
        try {
          const data = new URLSearchParams({ folderId: target, name: file.name });
          const response = await fetch(base + '/files?' + data, { method: 'POST', body: file });
          let result;
          try { result = await response.json(); } catch { throw new Error('上传失败（' + response.status + '）'); }
          if (!response.ok || !result.ok) throw new Error(result.error || '上传失败');
          if (!result.duplicate) uploaded++;
          if (result.demoCleanup) {
            cleanupPending = result.demoCleanup.status === 'pending';
            removedExamples += Object.values(result.demoCleanup.removed || {}).reduce((sum, count) => sum + count, 0);
          }
        } catch (error) {
          errors.push(file.name + ' · ' + error.message);
        }
      }
      await reloadLibrary();
      if (uploaded) toast('已上传 ' + uploaded + ' 份文件' +
        (removedExamples ? '，已自动移除 ' + removedExamples + ' 条示例' : '') +
        (cleanupPending ? '，示例将在当前操作结束后清理' : ''), 'ok', 6500);
      if (errors.length) toast(errors.slice(0, 2).join('；'), 'err', 8000);
      if (!errors.length && !uploaded) toast('相同文件已存在', 'ok');
    } finally {
      library.uploading = false;
      if (uploadButton) uploadButton.disabled = false;
    }
  }

  global.Pages.companyLibrary = {
    openImports(target = 'measurements') {
      library.collapsed.delete('business-imports');
      library.left = library.selected = 'business-import-' + target;
      return global.AppGo('companyLibrary');
    },
    openSource(type,folderId) {
      library.collapsed.delete('system');
      library.left = type === 'manual' ? 'manuals' : 'procedures';
      library.selected = folderId || (type === 'manual' ? 'quality-manuals' : 'procedures');
      return global.AppGo('companyLibrary');
    },
    title: '企业知识库',
    sub: '管理资料目录与可检索文件',
    async render() {
      library.data = await request();
      return '<main class="enterprise-knowledge" id="enterpriseKnowledge">' + libraryMarkup() + '</main>';
    },
    mount() {
      const root = document.getElementById('enterpriseKnowledge');
      watchIndex();
      root.addEventListener('click', (event) => {
        const target = event.target.closest('[data-knowledge-action]');
        if (!target) return;
        const { knowledgeAction: action, id } = target.dataset;
        if (action === 'toggle') {
          if (library.collapsed.has(id)) library.collapsed.delete(id);
          else library.collapsed.add(id);
          repaintLibrary();
        }
        if (action === 'selectLeft') { library.left = id; library.selected = id; repaintLibrary(); }
        if (action === 'selectSub') { library.selected = id; repaintLibrary(); }
        if (action === 'breadcrumb') {
          if (!lineage(id).some((row) => row.id === library.left)) library.left = id;
          library.selected = id;
          repaintLibrary();
        }
        if (action === 'chooseFiles' && !library.uploading) root.querySelector('input[type=file]').click();
        if (action === 'newFolder' || action === 'rename') openFolderForm(id, action === 'rename');
        if (action === 'removeFolder' || action === 'removeFile') removeEntry(id, action === 'removeFolder' ? 'folders' : 'files');
        if (action === 'passages') showPassages(id);
        if (action === 'matter') showMatter(id).catch((error)=>toast(error.message,'err'));
        if (action === 'version') openVersionForm(id);
        if (action === 'reviseFile') {
          const file = library.data.files.find(row=>row.id===id);
          if (file) global.XiaoZhi.reviseFile(file);
        }
        if (action === 'openAsk') {
          const selected = folder(library.selected);
          ask.expert = selected.scope.startsWith('expert:') ? selected.scope.slice(7) : '';
          ask.profileTab = 'intro';
          ask.browseTeam = false;
          ask.history = null;
          global.AppGo('qualityQuestions');
        }
      });
      root.addEventListener('change', (event) => {
        if (event.target.type !== 'file') return;
        const files = Array.from(event.target.files);
        event.target.value = '';
        uploadFiles(files).catch((error) => toast(error.message, 'err'));
      });
      root.addEventListener('dragover', (event) => {
        if (event.target.closest('[data-ek-drop]') && event.dataTransfer.types.includes('Files')) event.preventDefault();
      });
      root.addEventListener('drop', (event) => {
        if (!event.target.closest('[data-ek-drop]') || !event.dataTransfer.files.length) return;
        event.preventDefault();
        uploadFiles(Array.from(event.dataTransfer.files)).catch((error) => toast(error.message, 'err'));
      });
    },
  };

  const newConversation = () => ({ id: null, editable:true, started:false, messages: [], draft: '', controller: null });
  const historyScope = (expert) => ({ mode: 'quality-expert', expert });

  function conversation(expert = ask.expert) {
    if (!ask.conversations.has(expert)) ask.conversations.set(expert, newConversation());
    return ask.conversations.get(expert);
  }

  async function listConversations(expert) {
    const { rows } = await API.get(chatsPath, historyScope(expert));
    return rows;
  }

  async function loadConversation(id, expert) {
    const { row } = await API.get(chatsPath + '/' + encodeURIComponent(id), historyScope(expert));
    return { ...newConversation(), id:row.id,editable:row.editable!==false,messages:row.messages.map(({content,...message}) => ({...message,text:content || ''})) };
  }

  async function restoreConversation(expert) {
    if (ask.conversations.has(expert)) return;
    const session = conversation(expert);
    try {
      const rows = await listConversations(expert);
      const owned = rows.find((row) => row.editable !== false);
      if (!owned) return;
      const restored = await loadConversation(owned.id, expert);
      if (conversation(expert) === session && !session.messages.length && !session.draft && !session.controller) {
        Object.assign(session, restored);
        return true;
      }
    } catch (error) {
      if (ask.expert === expert) toast('最近对话暂时无法恢复，可打开「历史」重试。', 'warn');
    }
  }

  function expertProfile() { return ask.data.experts.find((entry) => entry.slug === ask.expert); }
  function avatar(entry) {
    return entry.portrait
      ? `<img class="qa-avatar" src="${esc(entry.portrait)}" alt="" loading="lazy" width="64" height="64">`
      : `<span class="qa-avatar qa-initial">${esc(entry.name.slice(0, 1))}</span>`;
  }

  function renderMessage(message, index, profile) {
    const text = message.text || '';
    if (message.role === 'user') return '<article class="qa-user-message" aria-label="你">' + esc(text) + '</article>';
    const name = profile ? profile.name + ' · AI 分身' : '专家团 AI';
    const marker = profile ? avatar(profile) : '<span class="qa-avatar qa-initial">专</span>';
    const sources = message.running ? [] : (message.sources || []);
    const cited = new Set([...text.matchAll(/[\[［【]\s*(\d+(?:\s*[,，、]\s*\d+)*)\s*[\]］】]/g)]
      .flatMap(([, group]) => group.split(/[,，、]/).map(Number)));
    const lookupOnly = message.mode === 'retrieval';
    const references = lookupOnly ? sources : sources.filter((source) => cited.has(Number(source.number)));
    const refs = references.map((source) => `<details class="qa-source"><summary>[${esc(source.number)}] ${esc(source.name)}
      <small>${esc(source.expert || source.folderName)}${source.part ? ' · 片段 ' + esc(source.part) : ' · 文件名命中'}</small></summary>
      ${source.text ? '<p>' + esc(source.text) + '</p>' : ''}<a class="btn btn-sm" href="${esc(fileUrl(source.id))}" download>下载原文</a></details>`).join('');
    const status = UI.answerStatus(message, button('继续生成', 'resumeChat', index));
    const referenceList = refs ? `<details class="qa-reference-list">
      <summary>${lookupOnly ? '相关资料' : '参考资料'}（${references.length}）</summary>
      <div class="qa-sources">${refs}</div></details>` : '';
    const body = (text ? '<div class="chat-md">' + md(text) + '</div>' : '') + status + referenceList;
    return `<article class="qa-assistant-message" data-qa-message="${index}">
      <div class="qa-reply-avatar" aria-hidden="true">${marker}</div>
      <div class="qa-reply-content"><div class="qa-reply-name">${esc(name)}</div>
        ${body ? `<div class="qa-reply">${body}</div>` : ''}
      </div>
    </article>`;
  }

  function composerButton(session) {
    return session.controller ? button('停止', 'cancelChat', '', 'qa-send qa-stop') :
      '<button type="submit" class="qa-send" title="发送" aria-label="发送"' + (session.draft.trim() ? '' : ' disabled') +
      '><span aria-hidden="true">↑</span></button>';
  }

  function chatOpen() {
    const session = conversation();
    return !ask.history && !ask.browseTeam && (session.started || session.messages.length > 0);
  }

  function expertTeam() {
    const cards = ask.data.experts.map((entry) => {
      const summary = entry.summary?.length ? entry.summary : [entry.role, entry.tags.join(' · ')];
      return `<button type="button" class="qa-expert-card" data-knowledge-action="openExpert" data-id="${esc(entry.slug)}" aria-label="向${esc(entry.name)}提问">
        ${avatar(entry)}<span class="qa-card-copy"><strong>${esc(entry.name)}</strong>${summary.map((part) => '<small>' + esc(part) + '</small>').join('')}</span>
      </button>`;
    }).join('');
    return `<section class="qa-team" aria-labelledby="qaTeamTitle">
      <header><h2 id="qaTeamTitle">专家团</h2><span>${ask.data.experts.length} 位专家</span></header>
      <div class="qa-expert-grid">${cards}</div>
    </section>`;
  }

  function expertDetail(profile, docs) {
    const tabDefinitions = [['intro', '个人简介'], ['practice', '擅长领域'], ['usage', '提问方式'], ['materials', '专家资料']];
    const panels = {
      intro: '<p>' + esc(profile.biography) + '</p>',
      practice: '<p>' + esc(profile.summary?.[1] || profile.tags.join('、')) + '</p>',
      usage: '<p>可把遇到的质量现象、适用工序和已有证据写在同一个问题里。回答会检索这位专家的资料目录。</p>',
      materials: '<p>' + (docs ? '当前目录已有 ' + docs + ' 份可检索文件。' : '可以把这位专家的讲义、案例或作业方法上传到对应目录。') + '</p>' +
        button('查看资料目录', 'openLibrary'),
    };
    return `<section class="qa-profile" aria-labelledby="qaProfileTitle">
      <div class="qa-profile-identity">
        ${avatar(profile)}
        <h2 id="qaProfileTitle">${esc(profile.name)}老师 <span>AI 分身</span></h2>
        <div class="qa-profile-tags">${profile.tags.map((tag) => '<span>' + esc(tag) + '</span>').join('')}</div>
        <p>${esc(profile.role)}</p>
      </div>
      <div class="qa-profile-details">
        <div class="qa-profile-tabs" aria-label="专家信息">
          ${tabDefinitions.map(([id, label]) => `<button type="button" data-knowledge-action="profileTab" data-id="${id}" aria-pressed="${ask.profileTab === id}">${label}</button>`).join('')}
        </div>
        <div class="qa-profile-panel">${panels[ask.profileTab] || panels.intro}</div>
      </div>
    </section>`;
  }

  function questionMarkup() {
    const profile = expertProfile();
    if (!profile) ask.expert = '';
    const session = conversation();
    if (ask.history) return historyMarkup(profile, session);
    const chatting = chatOpen();
    if (ask.browseTeam && !profile) {
      return `<div class="qa-profile-nav">${button('返回专家团对话', 'backToChat', '', 'qa-back')}</div>${expertTeam()}`;
    }
    if (chatting) {
      const heading = profile ? esc(profile.name) + ' · AI 分身' : '全质专家团';
      const expanded = !document.getElementById('xiaozhiPane').hidden;
      return `<section class="qa-workspace" aria-labelledby="qaChatTitle">
        <header class="qa-toolbar">
          <h2 id="qaChatTitle">${heading}</h2>
          <div class="qa-toolbar-actions">
            ${button('专家列表', 'browseTeam', '', 'qa-tool')}
            ${button('历史', 'openHistory', '', 'qa-tool')}
            ${button('新对话', 'newChat', '', 'qa-tool qa-new-chat')}
            <span class="qa-toolbar-divider" aria-hidden="true"></span>
            <a class="qa-tool" href="platform-help.html#guide-qualityQuestions" target="_blank" rel="noopener">帮助</a>
            <button type="button" class="qa-tool" data-act="toggleXiaozhi" aria-controls="xiaozhiPane" aria-expanded="${expanded}">小质</button>
          </div>
        </header>
        <div class="qa-messages" role="log" aria-label="专家对话">
          <div class="qa-transcript">${session.messages.length ? session.messages.map((message, index) => renderMessage(message, index, profile)).join('') :
            '<p class="qa-empty-chat">描述质量现象、涉及的工序和手头的证据。</p>'}</div>
        </div>
        ${composerMarkup(session)}
      </section>`;
    }
    const scope = profile ? '仅检索' + profile.name + '的资料' : '检索全部专家资料';
    const folderIds = new Set(ask.data.folders.filter((entry) => !profile || entry.scope === 'expert:' + profile.slug).map((entry) => entry.id));
    const indexed = ask.data.files.filter((file) => file.chunkCount > 0 && file.effective !== 0 && folderIds.has(file.folderId)).length;
    return `
      ${profile ? `<nav class="qa-profile-nav" aria-label="专家导航">
        <button type="button" class="qa-back" data-knowledge-action="teamMode">← 返回专家团</button>
        ${button('该专家资料', 'openLibrary')}
      </nav>` : ''}
      ${profile ? expertDetail(profile, indexed) : expertTeam()}
      <section class="qa-workspace">
        <header class="qa-intro">
          <div><h2>${profile ? '向' + esc(profile.name) + '老师提问' : '向全质专家团提问'}</h2>
          <p>${profile ? esc(profile.summary?.[1] || '可以围绕该专家的专长提问。') : '直接输入质量问题，或点击上方专家进入个人问答。'}</p></div>
          <div class="ek-actions">${profile ? '' : button('专家资料', 'openLibrary')}${button('历史', 'openHistory')}</div>
        </header>
        ${composerMarkup(session, scope + ' · ' + (indexed ? indexed + ' 份可检索文件' : '暂无可检索正文'))}
      </section>`;
  }

  function composerMarkup(session, scope = '') {
    return `<form class="qa-compose">
      <label class="qa-sr" for="qualityQuestionText">输入质量问题</label>
      <div class="qa-compose-input">
        <textarea id="qualityQuestionText" name="question" placeholder="输入质量问题…" maxlength="6000" rows="2">${esc(session.draft)}</textarea>
        ${composerButton(session)}
      </div>
      <div class="qa-compose-controls">${scope ? '<span class="qa-scope">' + esc(scope) + '</span>' : ''}
        <span class="qa-keyboard">Enter 发送 · Shift+Enter 换行</span></div>
    </form>`;
  }

  function updateComposer(input) {
    if (!input) return;
    const send = input.form.querySelector('.qa-send[type="submit"]');
    if (send) send.disabled = !input.value.trim();
    if (!CSS.supports('field-sizing: content')) {
      input.style.height = 'auto';
      input.style.height = input.scrollHeight + 'px';
    }
  }

  function historyMarkup(profile, session) {
    const { rows, busy, error } = ask.history;
    return `<section class="qa-history" aria-labelledby="qaHistoryTitle" aria-busy="${busy}">
      <header class="qa-intro"><h2 id="qaHistoryTitle">${profile ? esc(profile.name) + '的对话历史' : '专家团对话历史'}</h2>
        ${button('返回对话', 'closeHistory')}</header>
      ${busy ? '<p class="qa-history-note" role="status">正在处理…</p>' : ''}
      ${error ? '<p class="qa-history-note" role="status">' + esc(error) + ' ' + button('重试', 'openHistory') + '</p>' : ''}
      ${rows.length ? '<ul class="qa-history-list">' + rows.map((row) => `<li>
        <button type="button" class="qa-history-open" data-knowledge-action="loadChat" data-id="${esc(row.id)}"${row.id === session.id ? ' aria-current="true"' : ''}>
          <strong>${esc(row.title || '质量问答')}</strong><small>${esc(row.count + ' 条消息' + (row.updatedAt ? ' · ' + UI.dt(row.updatedAt) : ''))}</small></button>
        ${row.editable!==false?button('删除', 'deleteChat', row.id, 'btn btn-sm qa-history-delete'):''}</li>`).join('') + '</ul>'
        : (!busy && !error ? '<p class="qa-history-note">暂无历史对话</p>' : '')}</section>`;
  }

  async function showHistory() {
    const view = { expert: ask.expert, rows: [], busy: true, error: '' };
    ask.history = view;
    repaintQuestions();
    try { view.rows = await listConversations(view.expert); }
    catch (error) { view.error = error.message || '暂时无法载入历史对话。'; }
    finally {
      view.busy = false;
      if (ask.history === view) repaintQuestions();
    }
  }

  async function manageHistory(action, id) {
    const view = ask.history;
    const row = view?.rows.find((entry) => entry.id === id);
    if (!row || view.busy) return;
    const session = conversation(view.expert);
    if (session.controller) return toast('请等当前回复结束后再切换或删除对话。', 'warn');
    if (action === 'deleteChat') {
      const accepted = await global.AskConfirm('删除对话', [['对话', row.title || '质量问答'], ['消息', row.count + ' 条']],
        '这段对话及其消息将永久删除。', { danger: true, label: '删除对话' });
      if (!accepted || ask.history !== view || view.busy) return;
    }
    view.busy = true;
    repaintQuestions();
    try {
      if (action === 'loadChat') {
        const restored = await loadConversation(id, view.expert);
        if (ask.history !== view) return;
        if (id === session.id) restored.draft = session.draft;
        ask.conversations.set(view.expert, restored);
        ask.history = null;
        repaintQuestions(true);
      } else {
        const result = await API.del(chatsPath + '/' + encodeURIComponent(id) + '?' + new URLSearchParams(historyScope(view.expert)));
        if (!result.ok) throw new Error(result.error || '服务未确认删除。');
        view.rows = view.rows.filter((entry) => entry.id !== id);
        if (conversation(view.expert).id === id) ask.conversations.set(view.expert, newConversation());
        toast('已删除这段对话', 'ok');
      }
    } catch (error) { toast(error.message, 'err'); }
    finally {
      view.busy = false;
      if (ask.history === view) repaintQuestions();
    }
  }

  function repaintQuestions(focus = false) {
    const root = document.getElementById('qualityQuestions');
    if (!root) return;
    root.innerHTML = questionMarkup();
    root.classList.toggle('qa-personal', !!ask.expert);
    root.classList.toggle('qa-active', chatOpen());
    if (chatOpen()) root.parentElement.scrollTop = 0;
    const history = root.querySelector('.qa-messages');
    if (history) history.scrollTop = history.scrollHeight;
    const input = root.querySelector('textarea');
    updateComposer(input);
    if (focus) input?.focus({ preventScroll: chatOpen() });
  }

  async function sendQuestion() {
    let session = conversation();
    const question = session.draft.trim();
    if (!question || session.controller) return;
    if (!session.editable) { session = newConversation(); ask.conversations.set(ask.expert,session); }
    const history = session.messages.filter((message) => message.state !== 'incomplete').slice(-12)
      .map((message) => ({ role: message.role, content: message.text }));
    const expert = ask.expert;
    const message = { role: 'assistant', text: '' };
    session.draft = '';
    session.messages.push({ role: 'user', text: question }, message);
    await deliverExpert(session, message, (options) => API.answer(base + '/ask?stream=1', {
      expert, text: question, history, sessionId: session.id,
    }, message, options));
  }

  async function deliverExpert(session, message, run) {
    if (session.controller) return;
    const controller = new AbortController();
    session.controller = controller;
    const index = session.messages.indexOf(message);
    repaintQuestions(true);
    try {
      await run({ signal: controller.signal, render: () => {
        if (message.sessionId) session.id = message.sessionId;
        if (conversation() !== session) return;
        const list = document.querySelector('#qualityQuestions .qa-messages');
        const row = list?.querySelector(`[data-qa-message="${index}"]`);
        if (!row) return;
        const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 72;
        row.outerHTML = renderMessage(message, index, expertProfile());
        if (follow) list.scrollTop = list.scrollHeight;
      } });
    } finally {
      session.controller = null;
      if (conversation() === session) {
        const send = document.querySelector('#qualityQuestions .qa-send');
        if (send) {
          const focus = document.activeElement === send || document.activeElement === document.body;
          const form = send.closest('form');
          send.outerHTML = composerButton(session);
          const input = form.querySelector('textarea');
          updateComposer(input);
          if (focus) input.focus({ preventScroll: true });
        }
      }
    }
  }

  global.Pages.qualityQuestions = {
    title: '问问题',
    sub: '质量管理专家团',
    async render() {
      ask.data = await API.get(base + '/experts');
      await restoreConversation(ask.expert);
      const markup = questionMarkup();
      return '<section class="quality-questions' + (ask.expert ? ' qa-personal' : '') + (chatOpen() ? ' qa-active' : '') + '" id="qualityQuestions">' + markup + '</section>';
    },
    mount() {
      const root = document.getElementById('qualityQuestions');
      const history = root.querySelector('.qa-messages');
      updateComposer(root.querySelector('textarea'));
      if (history) history.scrollTop = history.scrollHeight;
      root.addEventListener('click', async (event) => {
        const control = event.target.closest('[data-knowledge-action]');
        if (!control) return;
        const { knowledgeAction: action, id } = control.dataset;
        if (action === 'teamMode' || action === 'browseTeam' || action === 'backToChat') {
          ask.expert = '';
          await restoreConversation('');
          if (ask.expert || !root.isConnected) return;
          ask.browseTeam = action === 'browseTeam';
          if (action === 'backToChat') conversation().started = true;
          repaintQuestions(action === 'backToChat');
        }
        if (action === 'openExpert') {
          ask.expert = id;
          ask.browseTeam = false;
          ask.profileTab = 'intro';
          const restored = restoreConversation(id);
          repaintQuestions();
          const loaded = await restored;
          if (ask.expert !== id || !root.isConnected) return;
          if (loaded) repaintQuestions();
          root.querySelector('.qa-profile h2')?.scrollIntoView({ block: 'nearest' });
        }
        if (action === 'profileTab') {
          ask.profileTab = id;
          repaintQuestions();
        }
        if (action === 'openLibrary') {
          library.collapsed.delete('experts');
          library.left = ask.expert ? 'expert-' + ask.expert : 'experts';
          library.selected = library.left;
          global.AppGo('companyLibrary');
        }
        if (action === 'cancelChat') conversation().controller?.abort();
        if (action === 'openHistory') return showHistory();
        if (action === 'closeHistory') {
          ask.history = null;
          repaintQuestions(true);
        }
        if (action === 'loadChat' || action === 'deleteChat') return manageHistory(action, id);
        if (action === 'resumeChat') {
          const session = conversation();
          const message = session.messages[Number(id)];
          if (message?.answerId) deliverExpert(session, message, (options) => API.resumeAnswer(message, options));
        }
        if (action === 'newChat') {
          if (conversation().controller) return toast('请等当前回复结束，或点击「停止」。', 'warn');
          ask.conversations.set(ask.expert, { ...newConversation(), started:true });
          repaintQuestions(true);
        }
      });
      root.addEventListener('input', (event) => {
        if (event.target.name !== 'question') return;
        conversation().draft = event.target.value;
        updateComposer(event.target);
      });
      root.addEventListener('keydown', (event) => {
        if (event.target.name !== 'question' || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        sendQuestion();
      });
      root.addEventListener('submit', (event) => {
        if (!event.target.matches('.qa-compose')) return;
        event.preventDefault();
        sendQuestion();
      });
    },
  };
})(window);
