/* ==========================================================
   供应商质量管理助手（SQM）
   - 面向中小企业质量员：每一步都写清楚「干什么、填什么、下一步」
   - 数据全部来自本地接口 /qip-real-workbench/api/sqm/*，不编数据
   ========================================================== */
(function (global) {
  'use strict';
  const UIx = global.UI;
  const { esc, card, day, input, readForm, toast, modal, closeModal, md } = UIx;
  const Pages = global.Pages = global.Pages || {};
  const API = global.API;

  /* ---------- 视图状态 ---------- */
  const S = global.Sqm = {
    tab: 'inspect',
    openId: '', folderId: '', library: null, suppliers: [],
    aiMsgs: [], aiDraft: '', aiSupplier: '', aiCtrl: null, aiSession:'', aiEditable:true,
  };
  const br = () => (UIx.brand ? UIx.brand() : '质量平台');
  const TABS = [
    ['library', '供应商及资料'],
    ['inspect', '来料检验'],
    ['quality', '评分与整改'],
    ['ai', '供应商管理AI助手'],
  ];
  const BASE = '/qip-real-workbench/api/sqm';
  const libraryPath = (id = S.openId) => BASE + '/library/' + id;
  const button = (label, action, args = {}, cls = 'btn', attrs = {}) =>
    '<button type="button" class="' + cls + '" data-act="' + action + '" data-args="' + esc(JSON.stringify(args)) + '"'
    + Object.entries(attrs).map(([key, value]) => ' ' + key + '="' + esc(value) + '"').join('')
    + '>' + esc(label) + '</button>';

  function tabBar() {
    return '<div class="sqm-tabs">' + TABS.map(([k, label]) =>
      button(label, 'sqmTab', { tab: k }, 'sqm-tab' + (S.tab === k ? ' on' : ''))).join('') + '</div>';
  }
  function head(title, sub, actions) {
    return `<div class="ch-head sqm-page-head"><div class="ch-head-main"><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>
      <div class="ch-head-act">${actions || ''}</div></div>`;
  }

    /* ==================== ① 来料检验登记 ==================== */
  async function renderInspect() {
    const r = await API.get('/qip-real-workbench/api/sqm/suppliers');
    const sel = `<select data-field="supplierId" class="sqm-select">`
      + (r.rows || []).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')
      + '</select>';
    return `${head('来料检验登记', '每批到货抽检后登记一次：填写来料数、实检数和不良数，按实检数计算合格率。不良率超过 3% 时自动生成整改单。',
      UIx.act('AI 生成准入审核清单', 'sqmAiDraft', { kind: 'admit' }, 'btn') + UIx.act('＋ 新增供应商', 'sqmNew', {}, 'btn'))}
      ${tabBar()}
      ${card('① 选供应商 + 填这批数据', '带 * 的必须填；其余可不填', `
        <div class="sqm-form">
          <label class="sqm-field"><span>供应商 *</span>${sel}</label>
          <label class="sqm-field"><span>零件名称 *</span>${input('part', '', { placeholder: '例：定位销 D8' })}</label>
          <label class="sqm-field"><span>批次号</span>${input('batch', '', { placeholder: '例：B2410（供应商送货单上的批号）' })}</label>
          <label class="sqm-field"><span>来料数量 *</span>${input('qty', '', { placeholder: '例：1500' })}</label>
          <label class="sqm-field"><span>实际检验数 *</span>${input('inspectedQty', '', { placeholder: '抽检填写实际件数，全检填写来料数量' })}</label>
          <label class="sqm-field"><span>不良数量 *</span>${input('defect', '', { placeholder: '抽检发现的不良件数，没有就填 0' })}</label>
          <label class="sqm-field"><span>不良描述</span>${input('note', '', { placeholder: '例：孔位偏移、毛刺' })}</label>
        </div>
        <div class="sqm-actbar">
          ${UIx.act('✔ 提交检验记录', 'sqmInspectSubmit', {}, 'btn btn-primary')}
          <span class="sqm-muted">提交后：合格率自动入台账；不良率 &gt;3% 会自动记录并标为风险项</span>
        </div>`)}
      ${card('② 如果不知道不良怎么判', '让 AI 帮着判', `
        <div class="sqm-note">把现象描述给 AI，它会告诉您这算不算不良、要不要升级处理：</div>
        <div class="sqm-actbar">${UIx.act('问 AI：这个不良要不要升级处理？', 'sqmTab', { tab: 'ai' }, 'btn')}</div>`)}
      <div class="footer-note">${esc(br())} · 来料检验</div>`;
  }

  function directoryRow(item, selected, kind) {
    const isSupplier = kind === 'supplier';
    const pick = isSupplier ? 'sqmPickSupplier' : 'sqmPickFolder';
    const edit = isSupplier ? 'sqmEditSupplier' : 'sqmFolderForm';
    const remove = isSupplier ? 'sqmDeleteSupplier' : 'sqmDeleteFolder';
    const editLabel = isSupplier ? '编辑供应商' : '重命名目录';
    const removeLabel = isSupplier ? '删除供应商' : '删除目录';
    const args = { id: item.id };
    const name = button(item.name, pick, args, 'sqm-lib-item', {
      title: item.name, 'aria-pressed': selected,
    });
    const actions = selected ? '<div class="sqm-directory-actions">'
      + button('✎', edit, args, 'sqm-directory-action', { title: editLabel, 'aria-label': editLabel })
      + button('×', remove, args, 'sqm-directory-action sqm-directory-delete', { title: removeLabel, 'aria-label': removeLabel })
      + '</div>' : '';
    return '<div class="sqm-directory-row' + (selected ? ' on' : '') + '">' + name + actions + '</div>';
  }

  async function renderLibrary() {
    const response = await API.get(BASE + '/suppliers');
    const suppliers = response.rows || [];
    S.openId = suppliers.some((s) => s.id === S.openId) ? S.openId : suppliers[0]?.id || '';
    const data = S.openId ? await API.get(libraryPath()) : null;
    S.library = data;
    const heading = head('供应商及资料', '按供应商归档资质、检验规范、审核与整改文件。',
      button('已删除', 'sqmDeletedSuppliers') + button('新增供应商', 'sqmNew', {}, 'btn btn-primary'));
    if (!data) return heading + tabBar() + card('供应商档案', '', '<p class="sqm-empty">可以新增供应商，或从「已删除」恢复档案。</p>')
      + '<div class="footer-note">' + esc(br()) + ' · 供应商及资料</div>';

    const folders = new Map(data.folders.map((folder) => [folder.id, folder]));
    if (!folders.has(S.folderId)) S.folderId = '';
    const trail = [];
    for (let f = folders.get(S.folderId); f; f = folders.get(f.parentId)) trail.unshift(f);
    const folderTrail = [{ id: '', name: '全部目录' }, ...trail];
    const active = trail.at(-1);
    const currentLevel = data.folders.filter((f) => f.parentId === (active?.parentId || ''));
    const children = active ? data.folders.filter((f) => f.parentId === active.id) : [];
    const folderList = currentLevel.map((folder) => {
      const selected = folder.id === S.folderId;
      const subfolders = selected && children.length ? '<ul class="sqm-folder-children">'
        + children.map((child) => '<li>' + directoryRow(child, false, 'folder') + '</li>').join('') + '</ul>' : '';
      return '<li>' + directoryRow(folder, selected, 'folder') + subfolders + '</li>';
    }).join('') || '<li class="sqm-empty">没有子目录</li>';
    const documents = data.documents.filter((d) => d.folderId === S.folderId);
    const indexedCount = data.documents.filter((d) => d.indexStatus !== 'metadata' || d.description).length;
    const fileList = documents.length ? documents.map((d) => {
      const status = d.indexStatus === 'indexed' ? '正文可检索'
        : d.indexStatus === 'partial' ? '前段正文可检索'
        : d.description ? '文件名与说明可检索' : '仅文件名可检索';
      return `<li class="sqm-file-row"><div><b>${esc(d.name)}</b><small>${esc(day(d.createdAt))} · ${esc(fileSize(d.size))} · ${status}</small></div>
        <div class="sqm-lib-actions"><a class="btn" href="${esc(libraryPath() + '/files/' + d.id)}" download>下载</a>
        ${button(d.description ? '编辑说明' : '添加说明', 'sqmDescribeFile', { id: d.id })}
        ${button('删除', 'sqmDeleteFile', { id: d.id })}</div></li>`;
    }).join('') : '<li class="sqm-empty">当前目录还没有文件，可以直接上传。</li>';

    return `${heading}${tabBar()}
      <div class="sqm-library">
        <section class="sqm-lib-pane" aria-label="供应商">
          <header><b>供应商</b><span>${suppliers.length} 家</span></header>
          <ul class="sqm-lib-list" id="sqmSuppliers">${suppliers.map((s) =>
            '<li>' + directoryRow(s, s.id === S.openId, 'supplier') + '</li>').join('')}</ul>
        </section>
        <section class="sqm-lib-pane" aria-label="资料目录">
          <header><b>资料目录</b>${button('新建目录', 'sqmFolderForm')}</header>
          <nav class="sqm-breadcrumb" aria-label="目录路径">${folderTrail.map((f) =>
            button(f.name, 'sqmPickFolder', { id: f.id }, 'sqm-folder-link')).join('<span aria-hidden="true">/</span>')}</nav>
          <ul class="sqm-lib-list" id="sqmFolders">${folderList}</ul>
        </section>
        <section class="sqm-lib-pane" aria-label="供应商文件">
          <header><div><b>${esc(data.supplier.name)}</b><small>${esc(active?.name || '根目录')} · ${data.documents.length} 份文件 · ${indexedCount} 份有可检索内容</small></div>
            <div class="sqm-lib-actions">${button('问助手', 'sqmAskSupplier', { id: S.openId })}
            ${button('上传文件', 'sqmChooseFiles', {}, 'btn btn-primary')}</div></header>
          <input type="file" id="sqmFileInput" multiple hidden>
          <p id="sqmUploadStatus" class="sqm-upload-status" role="status"></p>
          <ul class="sqm-lib-list">${fileList}</ul>
        </section>
      </div>
      <div class="footer-note">${esc(br())} · 供应商及资料</div>`;
  }
  function fileSize(bytes) {
    return bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MB' : Math.max(1, Math.ceil(bytes / 1024)) + ' KB';
  }

  const AI_SUG = [
    ['准入评审', '核对准入资料，列出已齐备、待补和需要现场核验的项目，给出准入建议。'],
    ['质量协议', '查找现行质量协议，整理质量目标、交付、变更通知、追溯及异常响应条款，列出需确认的责任和期限。'],
    ['现场审核', '根据供货产品、资质和历史问题，拟一份现场过程审核清单，逐项写明要查什么记录和实物。'],
    ['PPAP 齐套审查', '按该零件适用的 PPAP 提交等级核对 18 项资料，分为已见、缺失、待核实或需确认是否适用。'],
    ['来料趋势与 PPM', '分析近期来料不良数、来料数量和不合格批次，分别计算有可靠分母的 PPM 和批次指标。'],
    ['质量绩效评价', '按已覆盖的月份或季度汇总质量绩效，列出主要缺陷、未完成整改和下一周期重点。'],
    ['整改进度', '检查未关闭整改单及关联工作记录，找出超期、待回复及待验证项，并列出下一步。'],
    ['异常通报与 SCAR', '根据已登记的异常批次起草整改通知，写明受影响范围、围堵、回复时限和回传证据。'],
    ['供应商分级', '根据实际评分和证据提出分级、抽检及复审建议，说明缺失数据对结论的影响。'],
    ['新零件定点评估', '核对供货能力、特殊特性、验证和变更风险，列出定点前必须落实的条件。'],
    ['供应商月报', '生成近一个月的质量小结，写明涵盖月份、来料表现、重复问题、整改进度和下月计划。'],
    ['8D 回复评审', '逐项检查 8D 回复的围堵、根因、永久措施和效果验证，注明证据不足的位置。'],
    ['证书与有效期', '核对现有资质和合同的编号、有效期、适用范围及需续期的项目。'],
    ['不良批次追溯', '从来料记录和平台测量、工作单或项目追溯异常批次，列出已证实与待核实的边界。'],
  ];

  function questionButtons() {
    return AI_SUG.map(([label, text]) => button(label, 'sqmAsk', { text }, 'sqm-chat-question')).join('');
  }

  const historyScope = () => ({mode:'supplier',supplierId:S.aiSupplier});
  function loadHistory(row) {
    S.aiSession = row.id;
    S.aiEditable = row.editable !== false;
    S.aiMsgs = row.messages.map(({content,...message}) => ({...message,text:content}));
    S.aiDraft = '';
  }
  function resetChat() {
    S.aiSession = 'sq-'+crypto.randomUUID();
    S.aiEditable = true;
    S.aiMsgs = [];
    S.aiDraft = '';
  }

  async function renderAi() {
    const response = await API.get(BASE + '/suppliers');
    const suppliers = response.rows || [];
    S.suppliers = suppliers;
    if (S.aiSupplier && !suppliers.some((supplier) => supplier.id === S.aiSupplier)) S.aiSupplier = '';
    if (!S.aiSession) {
      const scope = historyScope();
      const row = await global.AssistantHistory.latest(scope).catch(() => null);
      if (!S.aiSession && scope.supplierId===S.aiSupplier) { if (row) loadHistory(row); else resetChat(); }
    }
    const opts = suppliers.map((s) => `<option value="${esc(s.id)}"${S.aiSupplier === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    const placeholder = S.aiSupplier ? '例如：这家供应商的 PPAP 还缺哪些资料？' : '例如：哪些供应商近期有重复来料异常？';
    return `${tabBar()}
      <section class="sqm-ai-chat" aria-label="供应商问答">
        <header class="sqm-ai-scope">
          <div class="sqm-ai-supplier">
            <label for="sqmAiSupplier">检索范围</label>
            <select class="sqm-select" id="sqmAiSupplier"${S.aiCtrl ? ' disabled' : ''}>
              <option value="">全部供应商及本机资料</option>${opts}
            </select>
          </div>
          <div>${button('历史','sqmHistory')} ${button('新对话', 'sqmResetChat')}</div>
        </header>
        <div class="sqm-chat-history" id="sqmMsgs" role="log" aria-label="对话内容">
          <div class="sqm-chat-thread">${renderMsgs()}</div>
        </div>
        <div class="sqm-chat-composer">
          <textarea id="sqmInput" aria-label="供应商问题" maxlength="6000" placeholder="${esc(placeholder)}">${esc(S.aiDraft)}</textarea>
          <div class="sqm-chat-controls">
            ${S.aiMsgs.length ? `<details class="sqm-chat-menu"><summary>常用问题</summary>
              <div class="sqm-chat-menu-panel">${questionButtons()}</div></details>` : ''}
            <span class="sqm-chat-keyboard">Enter 发送 · Shift+Enter 换行</span>
            ${S.aiCtrl ? button('停止', 'sqmStop', {}, 'sqm-chat-send') : button('发送', 'sqmSend', {}, 'sqm-chat-send')}
          </div>
        </div>
        <footer class="sqm-chat-footer">
          <span>${esc(br())} · 供应商管理AI助手</span>
          ${button('致谢', 'openThanks', {}, '')}
        </footer>
      </section>`;
  }

  async function renderQuality() {
    const [scores,scars] = await Promise.all([API.get(BASE+'/scorecard',{period:S.scorePeriod}),API.get(BASE+'/scars',{open:1})]);
    S.scorePeriod = scores.period;
    S.openScars = scars.rows;
    return tabBar()+card('供应商月度评分','实检与整改按所选月份统计，基础分取当前供应商评分',
      '<label>月份 <input class="inp" id="sqmScorePeriod" type="month" value="'+esc(scores.period)+'"></label>'+
      UIx.table(['供应商','实检批次','实检合格率','未关闭整改','逾期整改','综合分'],scores.rows.map((row) => [
        esc(row.name),row.lots,row.passRate==null?'—':row.passRate+'%',row.openScars,row.overdueScars,row.final,
      ])))+card('进行中的整改单','推进至 D7 后记录验证证据并关闭',
        UIx.table(['问题','供应商','阶段','责任人',''],scars.rows.map((row) => [esc(row.title),esc(row.supplierName),esc(row.stage),esc(row.owner),
          button('处理','sqmManageScar',{id:row.id},'btn btn-sm')])));
  }

  /* ==================== 汇总路由 ==================== */
  Pages.sqm = {
    title: '供应商质量管理助手',
    sub: '供应商及资料 · 来料检验 · 供应商管理AI助手',
    async render() {
      if (S.tab === 'library') return renderLibrary();
      if (S.tab === 'inspect') return renderInspect();
      if (S.tab === 'ai') return renderAi();
      if (S.tab === 'quality') return renderQuality();
      S.tab = 'inspect';
      return renderInspect();
    },
    mount() {
      document.getElementById('sqmFileInput')?.addEventListener('change', uploadFiles);
      const select = document.getElementById('sqmAiSupplier');
      if (select) select.addEventListener('change', () => changeSupplier(select.value));
      document.getElementById('sqmScorePeriod')?.addEventListener('change',(event) => {
        if (event.target.value) { S.scorePeriod=event.target.value; rerender(); }
      });
      const field = document.getElementById('sqmInput');
      if (field) {
        field.addEventListener('input', () => { S.aiDraft = field.value; });
        field.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            Actions.sqmSend();
          }
        });
      }
      scrollChat();
    },
  };

  /* ==================== 动作实现 ==================== */
  function rerender() { if (global.State?.page === 'sqm') return global.AppGo('sqm'); }
  async function showDirectorySelection(listId, element) {
    const keepFocus = document.activeElement === element;
    const viewports = ['content', 'sqmSuppliers', 'sqmFolders'].map((id) => ({
      id, top: document.getElementById(id)?.scrollTop || 0,
    }));
    await rerender();
    if (global.State?.page !== 'sqm' || S.tab !== 'library') return;
    for (const { id, top } of viewports) {
      const viewport = document.getElementById(id);
      if (viewport) viewport.scrollTop = top;
    }
    const list = document.getElementById(listId);
    const selected = list?.querySelector('.sqm-directory-row.on .sqm-lib-item');
    if (!selected) return;
    const bounds = list.getBoundingClientRect();
    const row = selected.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
    if (keepFocus) selected.focus({ preventScroll: true });
  }

  function changeSupplier(id) {
    if (S.aiSupplier === id) return;
    S.aiCtrl?.abort();
    S.aiCtrl = null;
    S.aiSupplier = id;
    S.aiMsgs = [];
    S.aiSession = '';
    S.aiDraft = '';
    rerender();
  }

  async function uploadFiles(event) {
    const picker = event.currentTarget;
    const files = Array.from(picker.files || []);
    if (!files.length) return;
    const scope = { supplier: S.openId, folder: S.folderId };
    const uri = libraryPath(scope.supplier) + '/files?';
    const status = document.getElementById('sqmUploadStatus');
    let saved = 0;
    let duplicate = 0;
    let filenameOnly = 0;
    const errors = [];
    for (const [i, file] of files.entries()) {
      status.textContent = '上传 ' + (i + 1) + ' / ' + files.length + ' · ' + file.name;
      try {
        if (file.size > 48 * 1024 ** 2) throw new Error('超过 48 MB');
        const query = new URLSearchParams({ folder: scope.folder, name: file.name });
        const response = await fetch(uri + query, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || '上传失败');
        if (result.duplicate) duplicate++;
        else {
          saved++;
          if (result.document.indexStatus === 'metadata') filenameOnly++;
        }
      } catch (error) { errors.push(file.name + '（' + error.message + '）'); }
    }
    picker.value = '';
    const summary = '已上传 ' + saved + ' 份' + (duplicate ? '，已跳过 ' + duplicate + ' 份重复文件' : '')
      + (filenameOnly ? '，' + filenameOnly + ' 份仅检索文件名，可补充说明' : '');
    await rerender();
    if (global.State?.page === 'sqm' && S.tab === 'library' && S.openId === scope.supplier) {
      const output = document.getElementById('sqmUploadStatus');
      if (output) output.textContent = summary + (errors.length ? '。失败：' + errors.join('；') : '。');
    } else toast(summary + (errors.length ? '，' + errors.length + ' 份失败' : ''), errors.length ? 'warn' : 'ok');
  }
  function scrollChat() {
    const log = document.getElementById('sqmMsgs');
    if (log && S.aiMsgs.length) log.scrollTop = log.scrollHeight;
  }

  const Actions = {
    sqmTab: (a) => { S.tab = a.tab || 'inspect'; rerender(); },
    sqmNew: () => openSupplierForm(null),
    sqmEditSupplier: async ({ id }, element) => {
      element.disabled = true;
      try {
        const data = await API.get(BASE + '/supplier/' + id);
        openSupplierForm(data.supplier);
      } catch (error) { toast(error.message, 'err'); }
      finally { element.disabled = false; }
    },
    sqmDeleteSupplier: async ({ id }, element) => {
      element.disabled = true;
      try {
        const data = await API.get(libraryPath(id));
        modal({ title: '删除供应商', body: '<p><b>' + esc(data.supplier.name) + '</b></p>'
          + '<p>此档案有 ' + data.folders.length + ' 个资料目录、' + data.documents.length + ' 份文件、'
          + (data.supplier.incoming || []).length + ' 批检验记录。</p>'
          + '<p>确认后移入「已删除」。恢复时可继续使用原有资料和历史记录。</p>',
          footer: button('确认删除', 'sqmConfirmDeleteSupplier', { id }, 'btn btn-primary') + button('取消', '__closeModal') });
      } catch (error) { toast(error.message, 'err'); }
      finally { element.disabled = false; }
    },
    sqmConfirmDeleteSupplier: async ({ id }, element) => {
      element.disabled = true;
      try {
        await API.del(BASE + '/supplier/' + id);
        if (S.openId === id) { S.openId = ''; S.folderId = ''; }
        if (S.aiSupplier === id) {
          S.aiCtrl?.abort();
          S.aiCtrl = null;
          S.aiSupplier = '';
          S.aiMsgs = [];
        }
        closeModal();
        toast('已移入「已删除」，可随时恢复');
        await rerender();
      } catch (error) { toast(error.message, 'err'); }
      finally { element.disabled = false; }
    },
    sqmDeletedSuppliers: async () => {
      try {
        const data = await API.get(BASE + '/deleted-suppliers');
        modal({ title: '已删除的供应商', body: data.rows.length ? '<ul class="sqm-lib-list">'
          + data.rows.map((s) => '<li class="sqm-file-row"><div><b>' + esc(s.name) + '</b><small>删除于 '
            + esc(day(s.deletedAt)) + '</small></div>' + button('恢复', 'sqmRestoreSupplier', { id: s.id }) + '</li>').join('') + '</ul>'
          : '<p class="sqm-empty">暂无已删除的供应商。</p>', footer: button('关闭', '__closeModal') });
      } catch (error) { toast(error.message, 'err'); }
    },
    sqmRestoreSupplier: async ({ id }, element) => {
      element.disabled = true;
      try {
        await API.post(BASE + '/supplier/' + id + '/restore');
        S.openId = id;
        S.folderId = '';
        closeModal();
        toast('供应商及资料已恢复');
        await rerender();
      } catch (error) { toast(error.message, 'err'); }
      finally { element.disabled = false; }
    },
    sqmPickSupplier: ({ id }, element) => {
      S.openId = id;
      S.folderId = '';
      return showDirectorySelection('sqmSuppliers', element);
    },
    sqmPickFolder: ({ id }, element) => {
      S.folderId = id;
      return showDirectorySelection('sqmFolders', element);
    },
    sqmAskSupplier: ({ id }) => { S.tab = 'ai'; if (S.aiSupplier !== id) changeSupplier(id); else rerender(); },
    sqmChooseFiles: () => document.getElementById('sqmFileInput')?.click(),
    sqmFolderForm: ({ id }) => {
      const folder = id && S.library?.folders.find((row) => row.id === id);
      const body = '<label class="sqm-field"><span>目录名称</span>' + input('name', folder?.name || '', { placeholder: '例如：审核记录' }) + '</label>';
      modal({ title: folder ? '重命名目录' : '新建目录', body, footer:
        button('保存', 'sqmSaveFolder', { supplier: S.openId, parentId: S.folderId, id }, 'btn btn-primary') + button('取消', '__closeModal') });
    },
    sqmSaveFolder: async (args, element) => {
      element.disabled = true;
      try {
        const { name } = readForm(document.querySelector('.dm-body'));
        const { folder } = await API.post(libraryPath(args.supplier) + '/folders', { name, id: args.id, parentId: args.parentId });
        closeModal();
        if (S.openId === args.supplier) S.folderId = folder.id;
        rerender();
      } catch (error) { toast(error.message, 'err'); }
      finally { element.disabled = false; }
    },
    sqmDescribeFile: ({ id }) => {
      const file = S.library?.documents.find((row) => row.id === id);
      if (!file) return;
      const body = '<label class="sqm-field"><span>文件说明或原文摘录（也会用于检索）</span>'
        + input('description', file.description || '', { type: 'textarea', placeholder: '可填写文件编号、适用范围或关键条款' }) + '</label>';
      modal({ title: file.name, body, footer:
        button('保存', 'sqmSaveDescription', { supplier: S.openId, id }, 'btn btn-primary') + button('取消', '__closeModal') });
    },
    sqmSaveDescription: async (args, element) => {
      element.disabled = true;
      try {
        const { description } = readForm(document.querySelector('.dm-body'));
        await API.put(libraryPath(args.supplier) + '/files/' + args.id, { description });
        closeModal();
        rerender();
      } catch (error) { toast(error.message, 'err'); }
      finally { element.disabled = false; }
    },
    sqmDeleteFolder: ({ id }) => confirmDelete('folders', id, S.library?.folders),
    sqmDeleteFile: ({ id }) => confirmDelete('files', id, S.library?.documents),
    sqmConfirmDelete: async (args, element) => {
      element.disabled = true;
      try {
        await API.del(libraryPath(args.supplier) + '/' + args.kind + '/' + args.id);
        if (S.folderId === args.id) S.folderId = args.parentId || '';
        closeModal();
        rerender();
      } catch (error) { toast(error.message, 'err'); }
      finally { element.disabled = false; }
    },
    sqmSave: async (_, element) => {
      const f = readForm(document.querySelector('.dm-body') || document.getElementById('content'));
      if (element) element.disabled = true;
      const scores = {};
      ['quality', 'delivery', 'cost', 'service', 'system'].forEach((k) => { scores[k] = Number(f['sc_' + k] || 70); });
      const body = {
        supplier: {
          id: f.supId || undefined, name: f.name, shortName: f.shortName, category: f.category, contact: f.contact, phone: f.phone,
          status: f.status || '合作中', notes: f.notes, scores,
        },
      };
      try {
        const r = await API.post('/qip-real-workbench/api/sqm/supplier', body);
        closeModal();
        toast('已保存供应商');
        if (S.tab === 'library') {
          if (S.openId !== r.supplier.id) S.folderId = '';
          S.openId = r.supplier.id;
        }
        rerender();
      } catch (e) { toast('保存失败：' + e.message, 'err'); }
      finally { if (element) element.disabled = false; }
    },

    /* 来料检验 */
    sqmInspectSubmit: async () => {
      const f = readForm(document.getElementById('content'));
      try {
        const r = await API.post('/qip-real-workbench/api/sqm/inspect', {
          supplierId: f.supplierId, part: f.part, batch: f.batch, qty: f.qty, inspectedQty: f.inspectedQty, defect: f.defect, note: f.note,
        });
        const extra = r.scar ? '\n\n已自动记录：' + r.scar.id + '（这条会算进该供应商的风险标签）' : '';
        modal({ title: '✔ 已登记', body: '<div style="font-size:13.5px;line-height:1.9;">本批合格率：<b>' + r.passRate + '%</b>' + extra.split('\n').map((t) => '<div>' + esc(t) + '</div>').join('') + '</div>', footer: UIx.act('好的', 'closeModal', {}, 'btn btn-primary') });
        rerender();
      } catch (e) { toast('登记失败：' + e.message, 'err'); }
    },


    /* AI */
    sqmAiAnalyze: async (a) => {
      const id = a.id || S.openId;
      if (!id) return toast('先选一家供应商', 'warn');
      openAiModal('AI 正在分析这家供应商…');
      try {
        const r = await API.post('/qip-real-workbench/api/sqm/ai/analyze', { supplierId: id });
        fillAiModal('AI 分析结果', r.text, r.note, r.model, r);
      } catch (e) { fillAiModal('AI 分析失败', e.message, '', null); }
    },
    sqmAiOverview: async () => {
      openAiModal('AI 正在汇总全部供应商…');
      try {
        const ov = await API.get('/qip-real-workbench/api/sqm/overview');
        const brief = '供应商总数 ' + ov.kpi.suppliers + '，风险 ' + ov.kpi.risk
          + '，实检件数合格率 ' + ov.kpi.incomingPass + '%，批次合格率 ' + ov.kpi.lotPass + '%。'
          + '风险清单：' + (ov.risks || []).map((r) => r.name + '（' + r.tags.join('、') + '）').join('；');
        const r = await API.post('/qip-real-workbench/api/sqm/ai/draft', { kind: 'annual', extra: brief });
        fillAiModal('AI 汇总与建议', r.text, r.note, r.model, r);
      } catch (e) { fillAiModal('AI 汇总失败', e.message, '', null); }
    },
    sqmAiDraft: async (a) => {
      openAiModal('AI 正在起草…');
      try {
        const r = await API.post('/qip-real-workbench/api/sqm/ai/draft', { kind: a.kind || 'scar', supplierId: a.id, scarId: a.scarId, name: a.name });
        fillAiModal(r.title || 'AI 起草', r.text, r.note, r.model, r);
      } catch (e) { fillAiModal('起草失败', e.message, '', null); }
    },
    sqmAiCopy: () => { const el = document.getElementById('aiDraftText'); if (el) { if (navigator.clipboard) navigator.clipboard.writeText(el.innerText); toast('已复制到剪贴板'); } },

    /* 导出评分卡 */

    /* AI 对话 */
    sqmAsk: ({ text }, element) => {
      const field = document.getElementById('sqmInput');
      const supplier = S.suppliers.find((s) => s.id === S.aiSupplier);
      S.aiDraft = (supplier ? '请根据「' + supplier.name + '」的资料，' : '请根据供应商台账和本机资料，') + text;
      if (field) {
        const menu = element?.closest('details');
        if (menu) menu.open = false;
        field.value = S.aiDraft;
        field.focus();
      }
    },
    sqmSend: () => { const el = document.getElementById('sqmInput'); const t = el ? el.value.trim() : ''; if (t) sendChat(t); },
    sqmStop: () => S.aiCtrl?.abort(),
    sqmResume: ({ i }) => {
      const message = S.aiMsgs[i];
      if (message?.answerId) return deliverSupplier((options) => API.resumeAnswer(message, options));
    },
    sqmResetChat: () => {
      S.aiCtrl?.abort();
      S.aiCtrl = null;
      resetChat();
      rerender();
    },
    sqmHistory: () => {
      if (S.aiCtrl) return toast('请先结束当前回复','warn');
      return global.AssistantHistory.open(historyScope(),(row) => { loadHistory(row);return rerender(); },
        (id) => { if (id===S.aiSession) {resetChat();return rerender();} });
    },
    sqmManageScar: ({id}) => {
      const row = S.openScars?.find((item) => item.id===id);
      if (!row) return;
      const verification = row.stage==='D7 效果验证';
      modal({title:'处理整改单',body:'<p>'+esc(row.title)+'</p><p>当前阶段 '+esc(row.stage)+'</p>'+
        '<form id="sqmScarForm"><label class="sqm-field"><span>'+(verification?'验证证据':'处理意见')+'</span>'+
        input('evidence',verification?(row.verificationEvidence || ''):'',{type:'textarea'})+'</label>'+
        (verification?'<label><input type="checkbox" name="verified" required'+(row.verified?' checked':'')+'> 效果验证已完成</label>':'')+
        '<p role="alert" class="sqm-warnbox" hidden></p></form>',
        footer:'<button class="btn" type="button" data-act="__closeModal">取消</button><button type="submit" class="btn btn-primary" form="sqmScarForm">'+
          (verification?'验证并关闭':'推进下一阶段')+'</button>',
        onMount(panel) {
          const form=panel.querySelector('#sqmScarForm');
          form.addEventListener('submit',async (event) => {
            event.preventDefault();
            if(form.inert) return;
            form.inert=true;
            const fields=new FormData(form), warning=form.querySelector('[role="alert"]');
            try {
              const evidence=readForm(form).evidence;
              const body=verification?{id,stage:'已关闭',verified:fields.has('verified'),verificationEvidence:evidence}
                :{id,advance:true,note:evidence};
              await API.post(BASE+'/scar',body);
              closeModal(); await rerender();
            } catch(error) { warning.hidden=false;warning.textContent=error.message; }
            finally { form.inert=false; }
          });
        },
      });
    },
  };

  function confirmDelete(kind, id, rows) {
    const row = rows?.find((item) => item.id === id);
    if (!row) return;
    modal({ title: '删除' + (kind === 'folders' ? '空目录' : '文件'), body: '<p>' + esc(row.name) + '</p>',
      footer: button('删除', 'sqmConfirmDelete', { supplier: S.openId, kind, id, parentId: row.parentId }, 'btn btn-primary')
        + button('取消', '__closeModal') });
  }

  function openSupplierForm(s) {
    const sc = (s && s.scores) || { quality: 80, delivery: 80, cost: 80, service: 80, system: 70 };
    const body = `<div class="sqm-form">
      <input type="hidden" data-field="supId" value="${esc(s ? s.id : '')}">
      <label class="sqm-field"><span>供应商全称 *</span>${input('name', s ? s.name : '', { placeholder: '例：宁波恒达五金制品有限公司' })}</label>
      <label class="sqm-field"><span>简称</span>${input('shortName', s ? s.shortName || '' : '', { placeholder: '例：恒达五金' })}</label>
      <label class="sqm-field"><span>类别</span><select data-field="category" class="sqm-select">${['五金件', '塑料件', '电子件', '包材', '橡胶件', '外协加工', '其他'].map((c) => `<option${s && s.category === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="sqm-field"><span>状态</span><select data-field="status" class="sqm-select">${['合作中', '试用', '暂停', '淘汰'].map((c) => `<option${s && s.status === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="sqm-field"><span>联系人</span>${input('contact', s ? s.contact || '' : '', {})}</label>
      <label class="sqm-field"><span>电话</span>${input('phone', s ? s.phone || '' : '', {})}</label>
    </div>
    <div style="margin:12px 0 6px;font-weight:600;color:#14315c;">五维评分（0~100，拿不准就按 70~80 填，后面再修）</div>
    <div class="sqm-form">${[['quality', '质量'], ['delivery', '交付'], ['cost', '价格'], ['service', '服务'], ['system', '体系']].map(([k, label]) =>
      `<label class="sqm-field"><span>${label}</span>${input('sc_' + k, String(sc[k] ?? 75), {})}</label>`).join('')}</div>
    <label class="sqm-field" style="display:block;margin-top:8px;"><span>备注</span>${input('notes', s ? s.notes || '' : '', { type: 'textarea', placeholder: '例：交期经常拖 3 天，模具由我方提供' })}</label>`;
    modal({ title: s ? '编辑供应商' : '新增供应商', body, footer: button('保存', 'sqmSave', {}, 'btn btn-primary') + button('取消', '__closeModal'), width: 'normal' });
  }

  function openAiModal(loadingText) {
    modal({
      title: '🤖 AI 供应商质量助手',
      body: `<div id="aiDraftBox" style="font-size:13.5px;line-height:1.9;">${esc(loadingText)}</div>`,
      footer: UIx.act('复制全文', 'sqmAiCopy', {}, 'btn') + UIx.act('关闭', 'closeModal', {}, 'btn'),
      width: 'wide',
    });
  }
  function fillAiModal(title, text, note, model, result) {
    const box = document.getElementById('aiDraftBox');
    if (!box) return;
    box.innerHTML = (note ? `<div class="sqm-warnbox">${esc(note)}</div>` : '')
      + `<div class="sqm-ai-hd">${esc(title)}${model ? ' · ' + esc(model) : ''}</div>`
      + `<pre id="aiDraftText" class="sqm-pre">${esc(text || '')}</pre>`;
    UIx.attachDraftContinuation(box, result);
  }

  async function sendChat(question) {
    if (!question || S.aiCtrl) return;
    if (!S.aiSession || !S.aiEditable) resetChat();
    const history = S.aiMsgs.filter((message) => message.text && message.state !== 'incomplete')
      .slice(-6).map(({ role, text }) => ({ role, text }));
    const message = { role: 'assistant', text: '' };
    S.aiMsgs.push({ role: 'user', text: question }, message);
    S.aiDraft = '';
    await deliverSupplier((options) => API.answer(BASE + '/ai/chat?stream=1', {
      question, supplierId:S.aiSupplier, sessionId:S.aiSession, history,
    }, message, options));
  }

  async function deliverSupplier(run) {
    if (S.aiCtrl) return;
    const ctrl = new AbortController();
    S.aiCtrl = ctrl;
    await rerender();
    if (S.aiCtrl !== ctrl) return;
    try {
      await run({ signal: ctrl.signal, render: () => {
        if (S.aiCtrl !== ctrl) return;
        const box = document.getElementById('sqmMsgs');
        const thread = box?.querySelector('.sqm-chat-thread');
        if (!thread) return;
        const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 72;
        thread.innerHTML = renderMsgs();
        if (follow) scrollChat();
      } });
    } finally {
      if (S.aiCtrl === ctrl) { S.aiCtrl = null; rerender(); }
    }
  }
  function renderSources(msg) {
    if (!msg.sources?.length) return '';
    const scope = msg.scope;
    return `<details class="sqm-sources"${msg.note ? ' open' : ''}><summary>查看依据（${msg.sources.length} 项）</summary>
      ${scope ? `<p>检索范围 · ${scope.suppliers} 家供应商 / 资料 ${scope.documents} 份 / 来料 ${scope.inspections} 批 / 整改 ${scope.corrections} 单 / ${scope.mode === 'all' ? '本机平台记录' : '平台关联记录'} ${scope.platform} 条</p>` : ''}
      <ul>${msg.sources.map((source) => {
        const label = '［' + source.ref + '］' + source.type + ' · ' + source.title;
        const link = /^\/qip-real-workbench\/api\/(?:sqm\/library\/|reports\/download\/)/.test(source.url || '')
          ? `<a href="${esc(source.url)}" download>下载原件</a>` : '';
        return `<li><strong>${esc(label)}</strong> ${link}
          ${source.supplier && source.supplier !== source.title ? `<small>${esc(source.supplier)}</small>` : ''}
          ${source.folder ? `<small>${esc(source.folder)}</small>` : ''}
          ${source.date ? `<small>${esc(day(source.date))}</small>` : ''}
          ${source.id && source.type !== '供应商资料' ? `<small>编号 ${esc(source.id)}</small>` : ''}
          ${source.excerpt ? `<div class="sqm-source-excerpt">${esc(source.excerpt)}</div>` : ''}</li>`;
      }).join('')}</ul></details>`;
  }
  function renderMsgs() {
    if (!S.aiMsgs.length) return `<div class="sqm-chat-welcome">
      <h1>供应商管理 AI 助手</h1>
      <p>默认综合检索全部供应商和本机资料，可在上方限定一家供应商。</p>
      <div class="sqm-chat-prompts" aria-label="常用问题">${questionButtons()}</div>
    </div>`;
    return S.aiMsgs.map((m, i) => {
      if (m.role === 'user') return `<div class="sqm-msg user"><div class="b">${esc(m.text)}</div></div>`;
      return `<div class="sqm-msg ai"><div class="b sqm-reply">${m.note ? `<p class="sqm-muted">${esc(m.note)}</p>` : ''}
        <div class="sqm-reply-text">${md(m.text)}</div>${UIx.answerStatus(m, UIx.act('继续生成', 'sqmResume', { i }, 'btn btn-sm'))}${renderSources(m)}</div></div>`;
    }).join('');
  }

  /* app.js 在本文件之后加载并会重建 Actions 对象，
     所以既有立即挂载、也在 DOMContentLoaded / 下一轮事件里再挂一次，保证两种加载顺序都生效 */
  function attach() {
    const A = global.Actions || (global.Actions = {});
    Object.assign(A, Actions);
  }
  attach();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  setTimeout(attach, 0);
  global.SqmApi = { Actions, S, renderMsgs, attach };
})(window);
