/* ==================================================================
   体系文件（中小型企业版）：填写体系调研 → 一键生成手册 / 程序文件
   ================================================================== */
(function (global) {
  'use strict';
  const { esc, act, card, kpi, table, tag, dt, empty, infoGrid, input, readForm, toast, modal } = UI;
  const Pages = global.Pages;
  const QS = global.QS = { survey: null, completion: 0, orgRows: 8, docs: { manual: [], procedure: [] } };

  const CERTS = [['ISO9001', 'ISO 9001 质量管理体系'], ['IATF16949', 'IATF 16949 汽车行业质量体系'], ['ISO14001', 'ISO 14001 环境管理体系'], ['ISO45001', 'ISO 45001 职业健康安全']];

  function summaryCard(sv, goPage) {
    const b = sv || {};
    const certs = (b.certs || []).map((c) => (CERTS.find((x) => x[0] === c) || [c, c])[1]).concat(b.otherCert || []).join(' + ') || '未选择';
    return card('调研摘要', '生成文件时按这里的信息组织内容', infoGrid([
      ['公司名称', esc(b.company || '—')],
      ['认证类型', esc(certs)],
      ['覆盖产品', esc(b.products || '—')],
      ['员工规模', b.staff ? esc(b.staff) + ' 人' : '—'],
      ['管理者代表', esc(b.mgmtRep || '—')],
      ['有无设计开发', esc(b.design || '—')],
      ['质量方针', esc(b.policy || '—'), true],
      ['质量目标', esc(b.objective || '—'), true],
      ['部门设置', esc((b.orgs || []).map((o) => o.dept).filter(Boolean).join('、') || '—'), true],
    ]), act('去完善调研', 'goto', { page: goPage || 'qmsSurvey' }));
  }

  const qmsApi = '/qip-real-workbench/api/qms';
  const activeStates = ['queued', 'running', 'cancelling'];
  const resultLabels = { edited: 'AI 原位改写', partial: '部分完成 · 待核对', reference: '参考原件 · 未修改', compiled: '按调研编制', form: '配套表单', ai: '旧版模型草稿', template: '旧版草稿', company: '企业 Word 模板', original: '旧版模板套用' };
  const selectedVersion = {};
  let jobPoll;

  function download(label, url) {
    return `<a class="btn btn-sm" href="${esc(url)}" download>${esc(label)}</a>`;
  }

  function docsCard(type, docs, versions = []) {
    const isLegacy = type === 'tier3';
    const rows = (docs || []).map((d) => [
      `<b>${esc(d.template ? '' : d.code || '')}</b> ${esc(d.title || '')}${d.department ? `<small class="qms-file-owner">${esc(d.department)}</small>` : ''}`,
      tag(resultLabels[d.source] || '按调研编排', d.source === 'template' ? 'gray' : 'blue') +
        (d.reviewItems?.length && d.source !== 'partial' ? ' '+tag('待核对','orange') : ''),
      d.version ? '草稿 ' + d.version : dt(d.createdAt),
      `<div class="qms-file-actions">${act('预览', 'qmsDoc', { id: d.id }, 'btn btn-sm')}${
        download(d.source==='reference' ? '下载参考原件' : d.format==='xlsx' ? 'Excel 草稿' : 'Word 下载',
          qmsApi + '/doc/' + encodeURIComponent(d.id) + '/' + (d.format || 'docx'))}${
        d.template ? '' : download('Markdown', qmsApi + '/doc/' + encodeURIComponent(d.id) + '/md')}${
        isLegacy ? '' : act('删除', 'qmsDeleteDraft', { type, kind: 'doc', id: d.id, title: d.title }, 'btn btn-sm qms-remove')}</div>`,
    ]);
    const first = docs?.[0];
    const current = !first ? null : first.jobId
      ? versions.find((run) => run.id === first.jobId) || { id: first.jobId, version: first.version }
      : versions.find((run) => run.id === 'legacy');
    const pick = versions.length > 1 ? '<label class="qms-version-label">查看版本 <select id="qmsVersion">' +
      '<option value="">最新</option>' + versions.slice(1).map((run) => `<option value="${esc(run.id)}"${selectedVersion[type] === run.id ? ' selected' : ''}>${run.version ? '草稿 ' + run.version + ' · ' + esc(dt(run.startedAt)) : '旧版文件'}</option>`).join('') + '</select></label>' : '';
    const zip = current?.version && (type === 'procedure' || rows.length > 1) ? download('下载草稿及核对清单', qmsApi + '/jobs/' + current.id + '/zip')
      : isLegacy && rows.length ? act('下载 Markdown 汇编', 'qmsDownAll', { type }, 'btn btn-sm') : '';
    const cardTitle = type === 'manual' ? '已生成的质量手册' : (type === 'procedure' ? '已生成的程序文件' : '已生成的三层次文件（A / B / C 三层）');
    const removeVersion = current && rows.length && !isLegacy
      ? act('删除当前版本', 'qmsDeleteDraft', { type, kind: 'version', id: current.id, title: current.version ? '草稿 ' + current.version : '旧版文件' }, 'btn btn-sm qms-remove') : '';
    const trash = isLegacy ? '' : act('回收站', 'qmsOpenTrash', { type }, 'btn btn-sm');
    return card(cardTitle,
      rows.length ? rows.length + ' 份 · 发布前请核对并签核' : '',
      rows.length ? table(['文件', '编制方式', '版本', '操作'], rows) : empty('还没有生成文件'),
      '<div class="qms-file-actions">' + pick + zip + removeVersion + trash + '</div>');
  }

  function jobProgress(job) {
    if (!job) return '';
    const active = activeStates.includes(job.status);
    const state = {
      queued: '等待开始', running: '正在编制', cancelling: '正在取消', succeeded: job.files?.some(file => file.source === 'partial') ? '部分完成 · 待核对'
        : job.files?.length && job.files.every(file => file.source === 'reference') ? '检查完成 · 仅有参考原件'
        : job.files?.some(file => file.reviewItems?.length) ? '已生成 · 有待核对项' : '已生成',
      partial: job.cancelled ? '已停止 · 可下载已完成文件' : '部分成功 · 可下载已完成文件',
      failed: '生成失败', cancelled: '已取消', interrupted: '上一次任务因服务重启中断，请重新生成',
    }[job.status] || '';
    const process = active ? `<progress aria-label="生成进度" value="${job.done}" max="${job.total}"></progress>` : '';
    const cancel = ['queued', 'running'].includes(job.status) ? act('取消生成', 'qmsCancel', { id: job.id }, 'btn btn-sm') : '';
    const retry = !active && (job.failures?.length || job.files?.some(file=>file.source==='partial')) &&
      ['succeeded','partial','failed'].includes(job.status)
      ? act('重试校验未通过的文件','qmsGen',{type:job.type,family:job.family?.code,retryId:job.id},'btn btn-sm') : '';
    const failures = !active && job.failures?.length ? '<ul class="qms-job-error">' + job.failures.map((row) =>
      '<li>' + esc(row.template) + ' · ' + esc(row.reason) + '</li>').join('') + '</ul>' : '';
    const details = job.files?.length ? `<details class="qms-job-details"><summary>查看处理明细</summary><ul>${job.files.map((file) =>
      `<li><b>${esc(file.title)}</b><span>${esc(resultLabels[file.source] || '')}${Number.isInteger(file.edits) ? ' · 修改 ' + file.edits + ' 处' : ''}${file.review ? ' · ' + esc(file.review) : ''}</span></li>`).join('')}</ul></details>` : '';
    return card('生成进度', '草稿 ' + job.version + (job.surveyUpdatedAt ? ' · 调研保存于 ' + esc(dt(job.surveyUpdatedAt)) : ''),
      `<div class="qms-status" role="status"><strong>${esc(state)}</strong><span>${job.done} / ${job.total} 份${job.current ? ' · ' + esc(job.current) : ''}</span></div>` +
      process + (job.error ? `<p class="qms-job-error">${esc(job.error)}</p>` : '') + failures + details, cancel + retry);
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function showJob(page, job) {
    const panel = document.getElementById('qmsJobPanel');
    if (global.State.page !== page || !panel) return;
    panel.innerHTML = jobProgress(job);
    const start = document.getElementById('qmsStart')?.querySelector('button');
    if (start) start.disabled = activeStates.includes(job.status);
  }

  async function watchJob(page, job) {
    showJob(page, job);
    const token = jobPoll = {};
    let failed = 0;
    while (activeStates.includes(job.status)) {
      await sleep(failed ? 3500 : 1300);
      if (token !== jobPoll || !document.getElementById('qmsJobPanel') || global.State.page !== page) return;
      try {
        const result = await API.get(qmsApi + '/jobs/' + job.id);
        if (token !== jobPoll || global.State.page !== page) return;
        const open = document.querySelector('.qms-job-details')?.open;
        showJob(page, result.job);
        const details = document.querySelector('.qms-job-details');
        if (details && open) details.open = true;
        job = result.job;
        failed = 0;
      } catch (e) {
        if (++failed === 2) toast('暂时无法刷新生成进度，正在重连。', 'warn');
      }
    }
    if (['succeeded','partial'].includes(job.status) && token === jobPoll && global.State.page === page) await global.AppGo(page);
  }

  function generatorPage(type) {
    const manual = type === 'manual';
    const page = manual ? 'qmsManual' : 'qmsProc';
    const title = manual ? '一键生成手册' : '一键生成程序文件';
    let state;
    let requestedFamily;
    return {
      title,
      sub: manual ? '按认证体系和已保存调研原位编制手册' : '按已保存调研原位编制程序，按部门打包',
      async render() {
        const [survey, status, docs] = await Promise.all([
          API.get(qmsApi + '/survey'), API.get(qmsApi + '/jobs', { type, family: requestedFamily }),
          API.get(qmsApi + '/docs', { type, run: selectedVersion[type] }).catch(async (error) => {
            if (!selectedVersion[type]) throw error;
            delete selectedVersion[type];
            return API.get(qmsApi + '/docs', { type });
          }),
        ]);
        state = status;
        if (requestedFamily && !status.families?.some((option) => option.code === requestedFamily && option.available)) {
          requestedFamily = undefined;
          return this.render();
        }
        const ready = !status.missing.length;
        const families = (status.families || []).map((option) =>
          '<option value="' + esc(option.code) + '"' + (option.code === status.family?.code ? ' selected' : '') +
          (option.available ? '' : ' disabled') + '>' + esc(option.label + (option.available ? '' : ' · 缺少模板')) + '</option>').join('');
        const disabled = status.job && activeStates.includes(status.job.status);
        const start = ready
          ? `<button type="button" class="btn btn-primary" data-act="qmsGen" data-args='${esc(JSON.stringify({ type, family: status.family?.code }))}'${disabled || status.templateIssue ? ' disabled' : ''}>${esc(title)}</button>`
          : act('填写体系调研', 'goto', { page: 'qmsSurvey' }, 'btn btn-primary');
        return `
          <section class="qms-generator" aria-labelledby="qmsGenTitle">
            <div><h2 id="qmsGenTitle">${esc(manual ? '质量手册' : '程序文件')}</h2>
            <p>${manual ? '按最近保存的调研逐段检查原手册，在正文、表格及页眉页脚的原位置修改。' : '按最近保存的调研检查各部门程序及配套表单，原位更新职责、流程和记录要求，并按部门打包。'} 任务详情显示实际调整的位置和需核对的内容。</p></div>
            <div id="qmsStart">${ready && families ? '<label for="qmsFamily">生成体系 </label><select id="qmsFamily">' + families + '</select> ' : ''}${start}</div>
          </section>
          ${ready ? '' : `<div class="dm-note qms-notice">请保存以下调研信息后生成：${esc(status.missing.join('、'))}。</div>`}
          ${ready && status.templateIssue ? `<div class="dm-note qms-notice">${esc(status.templateIssue)}</div>` : ''}
          ${ready && !status.templateIssue && status.documentDate ? `<div class="dm-note qms-notice">${status.documentDate.date
            ? '本次文件日期 ' + esc(status.documentDate.date) + '（' + esc(status.documentDate.basis) + '）'
            : esc(status.documentDate.basis)}</div>` : ''}
          ${ready && !status.templateIssue && status.documentDate?.effectiveDate ? `<div class="dm-note qms-notice">拟生效日期 ${esc(status.documentDate.effectiveDate)}（${esc(status.documentDate.effectiveBasis)}）</div>` : ''}
          ${ready && status.review.length ? `<div class="dm-note qms-notice">调研待补项：${esc(status.review.join('、'))}。${act('补充调研', 'goto', { page: 'qmsSurvey' }, 'btn btn-sm')}</div>` : ''}
          <div id="qmsJobPanel">${jobProgress(status.job)}</div>
          ${docsCard(type, docs.rows, status.versions)}
          <div class="grid g2-1">
            <div>${summaryCard(survey.survey)}</div>
            <div>${card(manual ? '本次手册原件' : '本次程序原件', status.plan.length ? status.plan.length + ' 份' + (status.family ? ' · ' + status.family.label : '') : '',
              status.plan.length && status.plan.every(item => !item.folderId) ? '<p>本次使用所选体系的平台模板。上传适用的企业原件后，将优先使用企业原件。</p>' : status.plan.length ? '<ul class="qms-list qms-plan">' + status.plan.map((item) =>
                `<li>${esc(item.filename)}${item.revision ? ' · '+esc(item.revision) : ''}${item.sourcePath ? `<small>${esc(item.sourcePath)}</small>` : ''}</li>`).join('') + '</ul>' : empty('暂无适用文件'),
              act('打开知识库目录','qmsOpenSource',{type, folderId:manual ? status.plan[0]?.folderId : undefined},'btn btn-sm'))}</div>
          </div>
        `;
      },
      mount() {
        const family = document.getElementById('qmsFamily');
        if (family) family.addEventListener('change', () => {
          requestedFamily = family.value;
          global.AppGo(page);
        });
        const version = document.getElementById('qmsVersion');
        if (version) version.addEventListener('change', () => {
          selectedVersion[type] = version.value;
          global.AppGo(page);
        });
        if (state?.job && activeStates.includes(state.job.status)) watchJob(page, state.job);
      },
    };
  }

  QS.watchJob = watchJob;
  QS.selectLatest = (type) => { delete selectedVersion[type]; };
  QS.showJob = showJob;

  /* ---------------- 一键生成手册 ---------------- */
  Pages.qmsManual = generatorPage('manual');
  Pages.qmsProc = generatorPage('procedure');

  const TIER3_PLAN = [
    ['A 层', 'TL-01 三层次体系文件编制说明', '分三层、编制职责、编号规则、受控与修订'],
    ['A 层', 'TL-02 第一层文件清单', '手册 / 方针目标 / 职责分配 / 适用范围'],
    ['B 层', 'TL-03 第二层程序文件清单', 'QP-01 ~ QP-10 与过程、责任部门对应表'],
    ['C 层', 'WI-01 冲压工序作业指导书', '作业前确认、首件、过程自检、异常处理'],
    ['C 层', 'WI-02 装配工序作业指导书', '物料确认、装配顺序、扭矩复核、互检'],
    ['C 层', 'WI-03 来料检验规范', '抽样方案、检验项目、判定与让步'],
    ['C 层', 'WI-04 首件确认与过程巡检规范', '首件时机、巡检频次、判异与追溯'],
    ['C 层', 'WI-05 不合格品标识与隔离规范', '红牌、隔离区、评审与处置'],
    ['C 层', 'TL-04 第三层记录表格清单', 'QR-01 ~ QR-10 与归属文件、保存期限'],
  ];

  Pages.qmsTier3 = {
    title: '一键生成三层次文件', sub: '按调研信息生成 A 纲领 / B 程序 / C 作业与记录三层文件（Markdown，可逐个下载或打包）',
    async render() {
      let s2 = { survey: null, completion: 0 }, d = { rows: [] };
      try { s2 = await API.get('/qip-real-workbench/api/qms/survey'); } catch (e) { /* 旧后端 */ }
      try { d = await API.get('/qip-real-workbench/api/qms/docs?type=tier3'); } catch (e) { /* 旧后端 */ }
      const sv = s2.survey || null;
      const ready = !!(sv && sv.company);
      return `
      <div class="ai-strip">
        <div class="ai-ico">🗂️</div>
        <div class="ai-txt"><b>一键生成三层次文件：</b>一次生成 9 份 —— <b>A 层</b>纲领性文件（编制说明、第一层文件清单）、<b>B 层</b>程序文件清单、<b>C 层</b>作业指导书与检验规范 5 份 + 记录表格清单；每份含「目的、适用范围、职责、内容要求、相关记录、相关文件」，可直接下载 .md 转 Word 使用。接了模型由模型写，没接模型用内置模板生成骨架。</div>
        ${act(ready ? '一键生成三层次文件' : '先填写调研', ready ? 'qmsGen' : 'goto', ready ? { type: 'tier3' } : { page: 'qmsSurvey' }, 'btn btn-ai')}
      </div>
      ${ready ? '' : '<div class="dm-note" style="margin-bottom:12px;">还没有调研信息：请先到「我 · 企业设置与体系调研」填写公司名称等基本信息。</div>'}
      <div class="grid g2-1">
        <div>${summaryCard(sv)}</div>
        <div>${card('将生成的 9 份文件', 'A 层 2 份 · B 层 1 份 · C 层 6 份',
          table(['层次', '文件', '要点'], TIER3_PLAN.map(function (r) {
            return { cells: [tag(r[0], r[0] === 'A 层' ? 'blue' : (r[0] === 'B 层' ? 'orange' : 'green')), '<b>' + esc(r[1]) + '</b>', '<span style="color:#5e6b85;">' + esc(r[2]) + '</span>'] };
          })))}</div>
      </div>
      ${docsCard('tier3', d.rows || [])}`;
    },
  };
})(window);
