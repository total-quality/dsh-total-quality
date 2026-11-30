(function (global) {
  'use strict';
  const { esc, modal, closeModal, toast } = UI;
  const route = '/qip-real-workbench/api/qms/survey/';

  function buildTree({ folders, sources }) {
    const byId = new Map(folders.map((folder) => [folder.id, { ...folder, children: [], files: [] }]));
    const roots = [];
    for (const folder of byId.values()) {
      const parent = byId.get(folder.parentId);
      (parent ? parent.children : roots).push(folder);
    }
    for (const file of sources) byId.get(file.folderId)?.files.push(file);
    function compact(folder) {
      folder.children = folder.children.filter(compact);
      folder.ready = [...folder.files.filter((file) => file.chunkCount > 0).map((file) => file.id),
        ...folder.children.flatMap((child) => child.ready)];
      return folder.files.length > 0 || folder.children.length > 0;
    }
    return roots.filter(compact);
  }

  const kinds = { template: '8009 模板', draft: '已生成文件', upload: '企业上传' };
  function sourceTreeHtml(folder) {
    return `<li class="survey-tree-folder" data-scope-folder="${esc(folder.id)}">
      <div class="survey-folder-row">
        <button type="button" class="survey-folder-arrow" data-scope-toggle aria-expanded="false" aria-label="${esc(folder.name)}的子目录和文件">▸</button>
        <label><input type="checkbox" data-scope-check${folder.ready.length ? '' : ' disabled'}>
          <span>${esc(folder.name)}</span><small>${folder.ready.length} 份</small></label>
      </div>
      <ul class="survey-tree-branch" hidden>
        ${folder.children.map(sourceTreeHtml).join('')}
        ${folder.files.map((file) => {
          const state = file.chunkCount > 0 ? kinds[file.kind] : file.indexStatus === 'indexing' ? '索引中' : '无可读正文';
          return `<li class="survey-tree-file" data-scope-file="${esc(file.id)}">
            <label><input type="checkbox"${file.chunkCount > 0 ? '' : ' disabled'}><span>${esc(file.name)}</span><small>${state}</small></label></li>`;
        }).join('')}
      </ul></li>`;
  }

  function mountPicker(panel, roots, sources) {
    const tree = panel.querySelector('.survey-source-tree');
    const filter = panel.querySelector('[name="sourceSearch"]');
    const count = panel.querySelector('[data-scope-count]');
    const button = panel.querySelector('[data-scope-submit]');
    const empty = panel.querySelector('[data-scope-empty]');
    const clear = panel.querySelector('[data-scope-clear]');
    const selected = new Set();
    const explicitFolders = new Set();
    const expanded = new Set(roots.length === 1 ? [roots[0].id] : []);
    const directories = new Map();
    const rows = new Map([...tree.querySelectorAll('[data-scope-folder]')].map((node) => [node.dataset.scopeFolder, node]));
    const files = new Map([...tree.querySelectorAll('[data-scope-file]')].map((node) => [node.dataset.scopeFile, node]));
    const names = new Map(sources.map((file) => [file.id, file.name.toLocaleLowerCase()]));
    const results = panel.querySelector('[data-import-results]');
    function register(folder) {
      directories.set(folder.id, folder);
      folder.children.forEach(register);
    }
    roots.forEach(register);

    function refresh() {
      for (const [id, row] of rows) {
        const ready = directories.get(id).ready;
        const amount = ready.filter((fileId) => selected.has(fileId)).length;
        const check = row.querySelector('[data-scope-check]');
        check.checked = amount > 0 && amount === ready.length;
        check.indeterminate = amount > 0 && amount < ready.length;
      }
      for (const [id, row] of files) row.querySelector('input').checked = selected.has(id);
      count.textContent = '已选 ' + selected.size + ' 份文件';
      clear.disabled = button.disabled = !selected.size;
    }
    function refreshSearch() {
      const key = filter.value.trim().toLocaleLowerCase();
      function visit(folder, ancestorMatch = false) {
        const matched = ancestorMatch || !key || folder.name.toLocaleLowerCase().includes(key);
        const visibleChildren = folder.children.map((child) => visit(child, matched));
        const visibleFiles = folder.files.map((file) => {
          const visible = matched || names.get(file.id).includes(key);
          files.get(file.id).hidden = !visible;
          return visible;
        });
        const row = rows.get(folder.id);
        row.hidden = !matched && !visibleChildren.includes(true) && !visibleFiles.includes(true);
        const open = !row.hidden && (key ? true : expanded.has(folder.id));
        row.lastElementChild.hidden = !open;
        row.querySelector('[data-scope-toggle]').setAttribute('aria-expanded', String(open));
        return !row.hidden;
      }
      const visibleRoots = roots.map((folder) => visit(folder));
      empty.hidden = visibleRoots.includes(true);
    }
    tree.addEventListener('click', (event) => {
      const toggle = event.target.closest('[data-scope-toggle]');
      if (!toggle) return;
      const row = toggle.closest('[data-scope-folder]');
      const id = row.dataset.scopeFolder;
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      if (open) expanded.add(id); else expanded.delete(id);
      toggle.setAttribute('aria-expanded', String(open));
      row.lastElementChild.hidden = !open;
    });
    tree.addEventListener('change', (event) => {
      const checkbox = event.target;
      if (checkbox.type !== 'checkbox') return;
      const fileRow = checkbox.closest('[data-scope-file]');
      if (fileRow) {
        if (checkbox.checked) selected.add(fileRow.dataset.scopeFile); else selected.delete(fileRow.dataset.scopeFile);
      } else {
        const id = checkbox.closest('[data-scope-folder]').dataset.scopeFolder;
        if (checkbox.checked) explicitFolders.add(id); else explicitFolders.delete(id);
        for (const fileId of directories.get(id).ready) {
          if (checkbox.checked) selected.add(fileId); else selected.delete(fileId);
        }
      }
      results.replaceChildren();
      refresh();
    });
    clear.addEventListener('click', () => {
      selected.clear();
      explicitFolders.clear();
      results.replaceChildren();
      refresh();
    });
    filter.addEventListener('input', refreshSearch);
    refreshSearch();
    refresh();
    return {
      refresh,
      selection() {
        const folderIds = [];
        const fileIds = new Set(selected);
        for (const { id, ready } of directories.values()) {
          if (explicitFolders.has(id) && ready.every((fileId) => fileIds.has(fileId))) {
            folderIds.push(id);
            ready.forEach((fileId) => fileIds.delete(fileId));
          }
        }
        return { fileIds: [...fileIds], folderIds };
      },
    };
  }

  function candidateGroups(records) {
    const groups = new Map();
    for (const { key, label, value, source, part, evidence } of records) {
      if (!groups.has(key)) groups.set(key, { key, label, options: new Map() });
      const { options } = groups.get(key);
      const normalized = JSON.stringify(Array.isArray(value) ? value.map((entry) => JSON.stringify(entry)).sort() : value);
      if (!options.has(normalized)) options.set(normalized, { value, references: [] });
      options.get(normalized).references.push({ source, part, evidence });
    }
    return [...groups.values()].map(({ options, ...group }) => ({ ...group, options: [...options.values()] }));
  }

  function valueText(value) {
    return Array.isArray(value) ? value.map((entry) => typeof entry === 'string' ? entry
      : [entry.dept, entry.owner, entry.duty].filter(Boolean).join(' · ')).join('、') : value;
  }

  function renderCandidates(results, records, unavailable, apply, selectionLimits, stopped) {
    const groups = candidateGroups(records);
    const combine = new Set(['certs', 'workshops', ...('products' in selectionLimits ? ['products'] : [])]);
    const unavailableHtml = unavailable.length ? `<details class="survey-import-errors"><summary>${unavailable.length} 项资料未完成提取</summary>
      <ul>${unavailable.map(({ name, reason }) => '<li>' + esc(name) + ' · ' + esc(reason) + '</li>').join('')}</ul></details>` : '';
    if (!groups.length) {
      results.innerHTML = '<p>' + (stopped ? '已停止提取。' : unavailable.length ? '本次没有得到可带入的候选值。'
        : '已读取所选资料，未找到适合当前表单的明确字段。') + '</p>' + unavailableHtml;
      return;
    }
    results.innerHTML = '<p class="survey-candidate-intro">' + (stopped ? '已停止提取。可使用已完成的候选值。'
      : '核对候选值与来源，再带入当前表单。') + '</p>' + unavailableHtml + groups.map((group, i) => {
      const multiple = group.options.length > 1;
      const merge = combine.has(group.key);
      const radio = multiple && !merge;
      return `<fieldset class="survey-candidate-group">
        <legend>${esc(group.label)}</legend>
        ${radio ? `<p class="survey-conflict-note">多个来源给出了不同值，请选择一项。</p>
          <label class="survey-keep-current"><input name="candidate-${i}" type="radio" checked> 保留当前填写</label>` : ''}
        ${group.options.map(({ value, references }, n) => {
          const preselect = !multiple && references.some(({ source }) => source.kind === 'upload');
          const citations = references.map(({ source, part, evidence }) =>
            `<small><strong>${esc(source.name)}</strong> · ${kinds[source.kind]} · 片段 ${part}<br>${esc(evidence)}</small>`).join('');
          return `<div class="survey-candidate-option">
            <label class="survey-candidate"><input type="${radio ? 'radio' : 'checkbox'}" name="candidate-${i}" data-candidate-group="${i}" value="${n}"${preselect ? ' checked' : ''}>
              <span>${esc(valueText(value))}</span></label>
            ${references.length > 1 ? '<details class="survey-candidate-evidence"><summary>查看 ' + references.length + ' 处来源</summary>' + citations + '</details>'
              : '<div class="survey-candidate-evidence">' + citations + '</div>'}</div>`;
        }).join('')}</fieldset>`;
    }).join('') + '<button type="button" class="btn btn-primary" data-apply-candidates>带入勾选项</button>';
    const button = results.querySelector('[data-apply-candidates]');
    const active = () => [...results.querySelectorAll('[data-candidate-group]:checked')];
    const update = () => { button.disabled = !active().length; };
    results.onchange = update;
    button.addEventListener('click', () => {
      const values = new Map();
      for (const input of active()) {
        const group = groups[Number(input.dataset.candidateGroup)];
        const { value } = group.options[Number(input.value)];
        values.set(group.key, combine.has(group.key) ? [...new Set([...(values.get(group.key) || []), ...value])] : value);
      }
      for (const { key, label } of groups) {
        if (selectionLimits[key] && values.get(key)?.length > selectionLimits[key]) {
          toast(label + '最多带入 ' + selectionLimits[key] + ' 项，请调整勾选。', 'warn');
          return;
        }
      }
      if (values.size) apply([...values].map(([key, value]) => ({ key, value })));
    });
    update();
  }

  async function open({ type, active, apply, limits = {} }) {
    const data = await API.get(route + 'sources');
    if (!active()) return;
    const roots = buildTree(data);
    if (!data.sources.some((file) => file.chunkCount > 0)) {
      const message = data.sources.some((file) => file.indexStatus === 'indexing')
        ? '企业资料正在建立正文索引，请稍后重新打开。' : '请在企业知识库上传带正文的公司手册、流程或质量方针。';
      modal({ title: '从知识库带入', body: '<p>' + message + '</p>',
        footer: '<button type="button" class="btn" data-open-library>打开企业知识库</button>',
        onMount(panel) {
          panel.querySelector('[data-open-library]').addEventListener('click', () => {
            closeModal();
            global.AppGo('companyLibrary');
          });
        },
      });
      return;
    }
    modal({
      title: '从知识库带入',
      width: 'wide',
      body: `<form class="survey-scope-form">
        <fieldset class="survey-source-picker">
          <div class="survey-scope-search"><label for="surveySourceSearch">搜索资料</label>
            <input id="surveySourceSearch" name="sourceSearch" type="search" placeholder="输入目录或文件名"></div>
          <p class="survey-source-note">勾选目录会包含子目录下的已索引文件。也可展开目录，逐份勾选。</p>
          <ul class="survey-source-tree">${roots.map(sourceTreeHtml).join('')}</ul>
          <p data-scope-empty hidden>没有找到匹配的目录或文件。</p>
        </fieldset>
        <div class="survey-scope-actions"><span data-scope-count aria-live="polite"></span>
          <button type="button" class="btn" data-scope-clear>清除选择</button>
          <button type="button" class="btn" data-scope-stop hidden>停止</button>
          <button type="submit" class="btn btn-primary" data-scope-submit>提取候选值</button></div>
        </form><div class="survey-import-results" data-import-results aria-live="polite"></div>`,
      onMount(panel) {
        const form = panel.querySelector('form');
        const fieldset = panel.querySelector('.survey-source-picker');
        const submit = panel.querySelector('[data-scope-submit]');
        const clear = panel.querySelector('[data-scope-clear]');
        const stop = panel.querySelector('[data-scope-stop]');
        const results = panel.querySelector('[data-import-results]');
        const picker = mountPicker(panel, roots, data.sources);
        let request = null;
        stop.addEventListener('click', () => request?.abort());
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (request || submit.disabled) return;
          const controller = request = new AbortController();
          const observer = new MutationObserver(() => { if (!panel.isConnected) controller.abort(); });
          observer.observe(document.body, { childList: true });
          fieldset.disabled = submit.disabled = clear.disabled = true;
          stop.hidden = false;
          results.textContent = '正在读取所选资料…';
          const candidates = [];
          const unavailable = [];
          let completed = false;
          let failure = '';
          try {
            await API.stream(route + 'suggest-batch', { ...picker.selection(), type }, (update) => {
              if (update.type === 'batch') {
                candidates.push(...update.candidates);
                unavailable.push(...update.unavailable);
              } else if (update.type === 'progress') {
                results.textContent = '已处理 ' + update.processed + ' / ' + update.total + ' 份文件…';
              } else if (update.type === 'done') completed = true;
              else if (update.type === 'error') failure = update.message;
            }, controller.signal);
          } catch (error) {
            if (!controller.signal.aborted) failure = error.message;
          } finally {
            observer.disconnect();
            request = null;
            stop.hidden = true;
            fieldset.disabled = false;
            picker.refresh();
          }
          if (!panel.isConnected || !active()) return;
          if (failure || (!completed && !controller.signal.aborted)) {
            if (!candidates.length) { results.textContent = failure || '提取中断，请重试。'; return; }
            unavailable.push({ name: '后续资料', reason: failure || '提取中断，可重新选择和提取' });
          }
          renderCandidates(results, candidates, unavailable, apply, limits, controller.signal.aborted);
        });
      },
    });
  }
  global.SurveyKnowledge = { open };
})(window);
