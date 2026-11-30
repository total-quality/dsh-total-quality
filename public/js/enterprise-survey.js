(function (global) {
  'use strict';
  const { esc, dt, toast, modal, closeModal } = UI;
  const base = '/qip-real-workbench/api';
  const surveyDates = import('./survey-dates.js?v=2.0.8');
  const drafts = {};
  const steps = { init: 'identity', qmsSurvey: 'basis' };
  const layouts = {
    identity: { id: 'identity', title: '公司与部门' },
    workshops: { id: 'workshops', title: '车间' },
    products: { id: 'products', title: '产品' },
    note: { id: 'note', title: '补充信息' },
  };
  const tab = (current, page, label) => `<button type="button" data-act="goto" data-args='${esc(JSON.stringify({ page }))}'${page === current ? ' class="survey-current" aria-current="page"' : ''}>${label}</button>`;
  const action = (name, label, style = 'btn') => `<button type="button" class="${style}" data-enterprise-action="${name}">${label}</button>`;
  const dateHints = {
    certDate: '最早可选今天。已填审核日期时，取证日期不得早于审核日期。',
    phase1Date: '选填。不得晚于已填的正式审核日期或计划取证日期。',
    auditDate: '选填。不得早于一阶段审核日期，也不得晚于计划取证日期。',
  };

  function sectionField([key, label, type, hint], values, schema, dateRules) {
    const value = values[key] ?? '';
    const required = schema.requiredForCompletion.includes(key);
    const mark = required ? '<span class="survey-required">必填</span>' : '';
    if (key === 'company') return `<div class="survey-wide survey-company" data-field="${key}">
      <label>公司名称${mark}<input name="company" value="${esc(value)}" readonly></label>
      ${UI.act('修改企业名称', 'goto', { page: 'init' }, 'btn btn-sm')}</div>`;
    if (type === 'certs') {
      const choices = new Map(schema.certificates);
      for (const code of values.certs || []) if (!choices.has(code)) choices.set(code, code);
      return `<fieldset class="survey-wide" data-field="certs"><legend>${label}${mark}</legend>
        <div class="survey-certificates">${[...choices].map(([code, name]) =>
          `<label><input type="checkbox" name="certs" value="${esc(code)}"${values.certs?.includes(code) ? ' checked' : ''}> ${esc(name)}</label>`).join('')}</div>
        <small>可多选，也可在下方填写其他体系或版本。</small></fieldset>`;
    }
    if (type === 'orgs') return `<fieldset class="survey-wide" data-field="orgs"><legend>${label}</legend>
      <div data-list="orgs">${(values.orgs || []).map(department).join('')}</div>
      ${action('addDepartment', '+ 增加部门', 'btn btn-sm')}</fieldset>`;
    if (Object.hasOwn(dateHints, key)) {
      const day = dateRules.isCalendarDay(value) ? value : '';
      const stored = value && !day ? value : '';
      return `<div class="survey-field" data-field="${key}"><label>${label}
        <input type="date" name="${key}" value="${esc(day)}" aria-describedby="${key}-hint"${stored ? ` data-stored-period="${esc(stored)}"` : ''}></label>
        <small id="${key}-hint" class="survey-date-hint">${dateHints[key]}</small>
        ${stored ? `<div class="survey-date-legacy" data-stored-date><small>草稿原值 ${esc(stored)}，可选择具体日期更新。</small>
          ${action('clearStoredDate', '清除原值', 'btn btn-sm')}</div>` : ''}</div>`;
    }
    const options = type === 'schedule' ? schema.schedules : type === 'design' ? ['有', '无'] : null;
    const control = options ? `<select name="${key}"><option value="">请选择</option>${options.map((option) =>
      `<option${option === value ? ' selected' : ''}>${esc(option)}</option>`).join('')}</select>`
      : type === 'area' ? `<textarea name="${key}" rows="3" maxlength="4000" placeholder="${esc(hint || '')}">${esc(value)}</textarea>`
      : `<input name="${key}" type="${['date', 'tel'].includes(type) ? type : 'text'}" maxlength="${type === 'prefix' ? 8 : 400}"
        value="${esc(value)}" ${type === 'integer' || type === 'decimal' ? 'inputmode="' + (type === 'integer' ? 'numeric' : 'decimal') + '"' : ''}
        placeholder="${esc(hint || '')}">`;
    return `<div class="survey-field ${key === 'otherCert' ? 'survey-wide' : ''}" data-field="${key}"><label>${label}${mark}${control}</label>
      ${key === 'products' ? action('useProducts', '带入企业产品', 'btn btn-sm survey-use-products') : ''}</div>`;
  }

  function department(row = {}) {
    return `<div class="survey-department" data-row>
      <label>部门名称<input name="dept" value="${esc(row.dept || '')}" maxlength="160"></label>
      <label>负责人<input name="owner" value="${esc(row.owner || '')}" maxlength="100"></label>
      <label>职能与职责<textarea name="duty" rows="2" maxlength="1000">${esc(row.duty || '')}</textarea></label>
      ${action('removeRow', '移除', 'btn btn-sm')}</div>`;
  }

  function nameRow(key, name) {
    return `<div class="survey-name-row" data-row><label>${key === 'workshops' ? '车间名称' : '产品名称'}
      <input value="${esc(name)}" maxlength="40" data-list-name></label>${action('removeRow', '移除', 'btn btn-sm')}</div>`;
  }

  function enterpriseFields(section, values, schema) {
    if (section.id === 'identity') return [
      ['nameCompany','公司名称',values.company], ['nameDept','质量归口部门',values.dept],
    ].map(([key, label, value]) => `<div class="survey-field" data-field="${key}"><label>${label}<span class="survey-required">必填</span><input name="${key}" maxlength="40" value="${esc(value)}"></label></div>`).join('') +
      `<div class="survey-wide">${action('useDefaults', '带入默认名称', 'btn btn-sm')}</div>`;
    if (section.id === 'people') return section.fields.map((field) => sectionField(field, values.organization, schema)).join('');
    if (section.id === 'note') return `<div class="survey-wide"><label>企业情况补充<textarea name="note" rows="4" maxlength="4000"
      placeholder="例如厂区分布、车间职责或产品分类">${esc(values.note)}</textarea></label>
      ${action('interpretNote', '根据补充信息提取建议', 'btn btn-sm survey-use-products')}</div>`;
    return `<div class="survey-wide"><div data-list="${section.id}">${values[section.id].map((name) => nameRow(section.id, name)).join('')}</div>
      ${action(section.id === 'workshops' ? 'addWorkshop' : 'addProduct', '+ 增加' + (section.id === 'workshops' ? '车间' : '产品'), 'btn btn-sm')}</div>`;
  }

  function hasValue(values, key) {
    if (key === 'certs') return !!(values.certs?.length || values.otherCert?.trim());
    if (key === 'orgs') return values.orgs?.some((row) => row.dept?.trim());
    return !!String(values[key] ?? '').trim();
  }

  function setup(page) {
    const enterprise = page === 'init';
    const title = enterprise ? '企业基础信息' : '体系调研';
    let surveyResponse;
    let naming;
    let sections;
    let dateRules;
    let busy = false;

    function read(form) {
      const field = (key) => {
        const node = form.elements.namedItem(key);
        return node?.value?.trim() || node?.dataset?.storedPeriod || '';
      };
      const fields = (specifications) => Object.fromEntries(specifications.map(([key, , type]) => [
        key, type === 'certs' ? Array.from(form.querySelectorAll('input[name="certs"]:checked'), (node) => node.value)
          : type === 'orgs' ? Array.from(form.querySelectorAll('[data-list="orgs"] [data-row]'), (row) =>
            Object.fromEntries(['dept','owner','duty'].map((name) => [name, row.querySelector('[name="' + name + '"]').value.trim()])))
            : field(key),
      ]));
      if (!enterprise) return fields(sections.flatMap((section) => section.fields));
      const names = (key) => Array.from(form.querySelectorAll('[data-list="' + key + '"] input'), (node) => node.value.trim());
      return { company: field('nameCompany'), dept: field('nameDept'), workshops: names('workshops'), products: names('products'),
        note: field('note'), organization: fields(surveyResponse.schema.organization.fields) };
    }

    function progress(form, values = read(form)) {
      const schema = surveyResponse.schema;
      const merged = { ...surveyResponse.survey, ...values };
      const keys = enterprise ? ['company', 'dept', 'workshops', 'products', 'orgs', 'gm', 'mgmtRep'] : schema.keyFields;
      const current = enterprise ? { ...values, ...values.organization } : merged;
      const filled = (key) => ['workshops', 'products'].includes(key) && enterprise ? current[key].some(Boolean) : hasValue(current, key);
      const complete = keys.filter(filled).length;
      const required = enterprise ? keys.slice(0, 4) : schema.requiredForCompletion;
      const missing = required.filter((key) => !filled(key));
      const labels = Object.fromEntries([...schema.sections.flatMap((section) => section.fields), ['dept','质量归口部门'], ['workshops','车间']].map(([key, name]) => [key, name]));
      const bar = form.querySelector('progress');
      bar.max = keys.length;
      bar.value = complete;
      form.querySelector('[data-survey-count]').textContent = complete + ' / ' + keys.length;
      form.querySelector('[data-survey-needed]').textContent = missing.length ? '待补必填：' + missing.map((key) => labels[key]).join('、') : '必填资料已齐。';
      for (const section of sections) {
        const sectionKeys = section.fields?.filter(([key]) => key !== 'otherCert').map(([key]) => key) ||
          (section.id === 'identity' ? ['company','dept'] : [section.id]);
        form.querySelector(`[data-survey-step="${section.id}"] small`).textContent = sectionKeys.filter(filled).length + '/' + sectionKeys.length;
      }
      return missing;
    }

    function select(form, id) {
      steps[page] = id;
      form.querySelectorAll('[data-survey-step]').forEach((node) => node.setAttribute('aria-pressed', String(node.dataset.surveyStep === id)));
      form.querySelectorAll('[data-survey-panel]').forEach((node) => { node.hidden = node.dataset.surveyPanel !== id; });
      const position = sections.findIndex((section) => section.id === id);
      form.querySelector('[data-enterprise-action="previous"]').hidden = position === 0;
      form.querySelector('[data-enterprise-action="next"]').hidden = position === sections.length - 1;
    }

    function changed(form) {
      if (!enterprise) refreshDateLimits(form);
      drafts[page] = read(form);
      form.querySelector('[data-survey-status]').textContent = '有未保存的修改';
      progress(form);
    }

    function dropStoredDate(input) {
      delete input.dataset.storedPeriod;
      input.closest('[data-field]').querySelector('[data-stored-date]')?.remove();
    }

    function refreshDateLimits(form) {
      const limits = dateRules.planningDateLimits(read(form));
      for (const key of dateRules.planningDateKeys) {
        const input = form.elements.namedItem(key);
        if (input.dataset.storedPeriod && dateRules.isCalendarDay(input.value)) dropStoredDate(input);
        input.min = limits[key].min;
        input.max = limits[key].max || '9999-12-31';
      }
    }

    function applyNameFields(form, values) {
      const { company, dept, workshops, products } = values;
      if (company) form.elements.nameCompany.value = company;
      if (dept) form.elements.nameDept.value = dept;
      for (const [key, list] of Object.entries({ workshops, products })) {
        if (list?.length) form.querySelector(`[data-list="${key}"]`).innerHTML = list.map((name) => nameRow(key, name)).join('');
      }
    }

    async function interpretNote(form) {
      const text = form.elements.note.value.trim();
      if (!text) return toast('请先填写企业情况。', 'warn');
      const control = form.querySelector('[data-enterprise-action="interpretNote"]');
      control.disabled = true;
      control.textContent = '正在提取…';
      try {
        const result = await API.post(base + '/naming/interpret', { text });
        if (!form.isConnected) return;
        if (!result.ok) return toast(result.error || '暂时无法提取建议', 'err');
        const { summary, company, dept, workshops, products, extra, steps } = result.suggestion;
        const labels = { company: '公司名称', dept: '质量归口部门', workshops: '车间', products: '产品' };
        const proposals = Object.entries({ company, dept, workshops, products })
          .filter(([key, value]) => JSON.stringify(result.current[key]) !== JSON.stringify(value));
        const notes = [...(steps || []), ...(extra || []).filter(Boolean).map(({ path, value, why }) => [path, value, why].filter(Boolean).join(' · '))].filter(Boolean);
        modal({
          title: '企业信息建议',
          body: '<p>' + esc(summary) + '</p>' + proposals.map(([key, value], i) =>
            `<label class="survey-candidate"><input type="checkbox" value="${i}" checked><span><strong>${labels[key]}</strong> ${esc([value].flat().join('、'))}</span></label>`).join('') +
            (notes.length ? '<ul class="survey-advice">' + notes.map((note) => '<li>' + esc(note) + '</li>').join('') + '</ul>' : '') +
            (proposals.length ? '<p>带入后可以继续编辑，点击保存才会应用。</p>' : ''),
          footer: proposals.length ? '<button type="button" class="btn btn-primary" data-apply-naming>带入勾选项</button>' : '',
          onMount(panel) {
            panel.querySelector('[data-apply-naming]')?.addEventListener('click', () => {
              if (form.isConnected) {
                const selected = [...panel.querySelectorAll('input:checked')].map((node) => proposals[Number(node.value)]);
                if (selected.length) { applyNameFields(form, Object.fromEntries(selected)); changed(form); }
              }
              closeModal();
            });
          },
        });
      } catch (error) { toast(error.message, 'err'); }
      finally { control.disabled = false; control.textContent = '根据补充信息提取建议'; }
    }

    async function save(form, complete, confirmed = false) {
      if (busy) return;
      const values = read(form);
      if (!enterprise) {
        const badDate = dateRules.planningDateKeys.find((key) => {
          const input = form.elements.namedItem(key);
          return input.validity.badInput || (input.value && !dateRules.isCalendarDay(input.value));
        });
        const issue = badDate ? { key: badDate, message: '请选择完整有效的日期。' }
          : dateRules.planningDateIssue(values, surveyResponse.survey || {});
        if (issue) {
          select(form, 'plan');
          form.elements.namedItem(issue.key).focus();
          toast(issue.message, 'warn');
          return;
        }
      }
      const missing = progress(form, values);
      if ((enterprise || complete) && missing.length) {
        const first = missing[0];
        const section = enterprise ? ['company','dept'].includes(first) ? 'identity' : first
          : sections.find((entry) => entry.fields.some(([key]) => key === first))?.id;
        if (section) select(form, section);
        toast('请补齐标注「必填」的项目。', 'warn');
        return;
      }
      if (enterprise) {
        values.workshops = values.workshops.filter(Boolean);
        values.products = values.products.filter(Boolean);
        const changedNames = Object.keys(naming.naming).some((key) => JSON.stringify(naming.naming[key]) !== JSON.stringify(values[key]));
        if (changedNames && !confirmed) {
          modal({
            title: '应用企业名称',
            body: '<p>保存后，平台将同步更新对应业务记录中的名称。</p><dl class="survey-name-summary">' +
              [['公司名称', values.company], ['质量归口部门', values.dept], ['车间', values.workshops.join('、')], ['产品', values.products.join('、')]]
                .map(([label, value]) => '<dt>' + label + '</dt><dd>' + esc(value) + '</dd>').join('') + '</dl>',
            footer: '<button type="button" class="btn" data-act="__closeModal">取消</button><button type="button" class="btn btn-primary" data-confirm-names>确认并保存</button>',
            onMount(panel) {
              panel.querySelector('[data-confirm-names]').addEventListener('click', () => {
                closeModal();
                if (form.isConnected) save(form, complete, true);
              });
            },
          });
          return;
        }
      }
      busy = true;
      form.inert = true;
      try {
        const saved = await API.post(base + (enterprise ? '/naming' : '/qms/survey'),
          enterprise ? values : { survey: values, completed: complete, completeWorkflow: true });
        delete drafts[page];
        toast(enterprise ? '企业基础信息已保存' : complete ? '体系调研已保存' : '草稿已保存', 'ok');
        if (!form.isConnected) return;
        if (enterprise) await global.AppRefresh();
        else if (complete) await global.AppGo('qmsManual');
        else {
          surveyResponse = saved;
          form.querySelector('[data-survey-status]').textContent = '上次保存 · ' + dt(saved.savedAt);
        }
      } catch (error) { toast(error.message, 'err', 8000); }
      finally { busy = false; form.inert = false; }
    }

    function applyKnowledge(form, checked) {
      if (!form.isConnected) return closeModal();
      if (enterprise) applyNameFields(form, Object.fromEntries(checked.map(({ key, value }) => [key, value])));
      for (const { key, value } of checked) {
        if (key === 'orgs') form.querySelector('[data-list="orgs"]').innerHTML = value.map(department).join('');
        else if (key === 'certs') form.querySelectorAll('[name="certs"]').forEach((node) => { node.checked = value.includes(node.value); });
        else if (!(enterprise && ['company', 'dept', 'workshops', 'products'].includes(key)) && form.elements.namedItem(key)) {
          form.elements.namedItem(key).value = value;
        }
      }
      changed(form);
      const first = checked[0].key;
      const group = enterprise
        ? ({ company: 'identity', dept: 'identity', workshops: 'workshops', products: 'products' }[first] || 'people')
        : sections.find((section) => section.fields.some(([key]) => key === first))?.id;
      if (group) select(form, group);
      form.querySelector('[data-survey-status]').textContent = '已带入 ' + checked.length + ' 项，待保存';
      closeModal();
    }

    async function fromKnowledge(form) {
      try {
        await global.SurveyKnowledge.open({
          type: enterprise ? 'enterprise' : 'survey',
          active: () => form.isConnected,
          limits: naming?.limits,
          apply: (checked) => applyKnowledge(form, checked),
        });
      } catch (error) { toast(error.message, 'err'); }
    }

    return {
      title, sub: enterprise ? '公司名称、车间、产品及组织团队' : '按模块填写企业资料，保存后供体系文件引用',
      async render() {
        [surveyResponse, naming] = await Promise.all([API.get(base + '/qms/survey'), enterprise ? API.get(base + '/naming') : Promise.resolve(null)]);
        if (!enterprise) dateRules = await surveyDates;
        const schema = surveyResponse.schema;
        sections = enterprise ? [layouts.identity, schema.organization, layouts.workshops, layouts.products, layouts.note] : schema.sections;
        const values = drafts[page] || (enterprise
          ? { ...naming.naming, organization: naming.organization || {}, note: naming.note?.text || '' }
          : { ...surveyResponse.survey, company: surveyResponse.survey?.company || surveyResponse.defaults.company });
        if (!enterprise) {
          values.company = surveyResponse.survey?.company || surveyResponse.defaults.company;
          if (!drafts[page] && !surveyResponse.savedAt && !values.certDate) values.certDate = dateRules.localToday();
        }
        const status = drafts[page] ? '有未保存的修改' : surveyResponse.savedAt && !enterprise ? '上次保存 · ' + dt(surveyResponse.savedAt) : '';
        return `<div class="survey-shell">
          <header class="survey-hero"><div><h1>${title}</h1><p>${enterprise ? '维护公司、部门、车间和产品，统一管理组织与团队。' : '按模块填写企业资料，保存后供体系文件引用。'}</p></div>
            <nav class="survey-switch" aria-label="企业信息">${tab(page,'init','企业基础信息')}${tab(page,'qmsSurvey','体系调研')}</nav></header>
          <div class="survey-preferences"><span>已有企业手册、流程或质量方针？可从企业知识库提取候选值。</span><div class="qip-business-actions">${action('knowledge','从知识库带入')}${enterprise ? '<a class="btn" href="#dataManagement">数据管理</a>' : ''}</div></div>
          <form class="survey-form" id="qmsSurveyForm" novalidate>
            <div class="survey-layout"><aside class="survey-side">
              <div class="survey-progress"><span>关键资料</span><strong data-survey-count></strong><progress value="0" aria-label="关键资料完成度"></progress>
                <p data-survey-needed></p></div>
              <nav class="survey-steps" aria-label="填写分组">${sections.map((section) => `<button type="button" data-survey-step="${section.id}" aria-pressed="false">${section.title}<small></small></button>`).join('')}</nav>
            </aside><div class="survey-main">
              ${sections.map((section) => `<section class="survey-panel" data-survey-panel="${section.id}" hidden><h2>${section.title}</h2>
                <div class="survey-fields">${enterprise ? enterpriseFields(section, values, schema) : section.fields.map((field) => sectionField(field, values, schema, dateRules)).join('')}</div></section>`).join('')}
              <div class="survey-footer">
                <div class="survey-navigation">${action('previous','上一组')}${action('next','下一组')}</div>
                <span class="survey-status" data-survey-status aria-live="polite">${esc(status)}</span>
                <div class="survey-buttons">${enterprise ? action('save','保存企业基础信息','btn btn-primary') :
                  action('save','暂存草稿') + action('complete','填写完毕，去生成手册','btn btn-primary')}</div>
              </div>
            </div></div>
          </form></div>`;
      },
      mount() {
        const form = document.getElementById('qmsSurveyForm');
        const shell = form.closest('.survey-shell');
        select(form, steps[page]);
        if (!enterprise) refreshDateLimits(form);
        progress(form);
        form.addEventListener('input', () => changed(form));
        form.addEventListener('submit', (event) => { event.preventDefault(); });
        shell.addEventListener('click', (event) => {
          const step = event.target.closest('[data-survey-step]');
          if (step) return select(form, step.dataset.surveyStep);
          const control = event.target.closest('[data-enterprise-action]');
          if (!control) return;
          const operation = control.dataset.enterpriseAction;
          if (operation === 'save' || operation === 'complete') return save(form, operation === 'complete');
          if (operation === 'knowledge') return fromKnowledge(form);
          if (operation === 'interpretNote') return interpretNote(form);
          if (operation === 'clearStoredDate') {
            const input = control.closest('[data-field]').querySelector('input');
            dropStoredDate(input);
            changed(form);
            input.focus();
            return;
          }
          if (operation === 'previous' || operation === 'next') {
            const index = sections.findIndex((section) => section.id === steps[page]) + (operation === 'previous' ? -1 : 1);
            if (sections[index]) select(form, sections[index].id);
            return;
          }
          if (operation === 'useDefaults') {
            applyNameFields(form, naming.defaults);
          } else if (operation === 'useProducts') {
            form.elements.products.value = surveyResponse.defaults.products.join('、');
          } else if (operation === 'removeRow') {
            const row = control.closest('[data-row]');
            if (row.parentElement.dataset.list !== 'orgs' && row.parentElement.children.length <= 1) return toast('请至少保留一项。', 'warn');
            row.remove();
          } else {
            const list = { addWorkshop:'workshops',addProduct:'products',addDepartment:'orgs' }[operation];
            if (!list) return;
            const target = form.querySelector(`[data-list="${list}"]`);
            const max = list === 'orgs' ? 29 : naming.limits[list];
            if (target.children.length >= max) return toast('最多填写 ' + max + ' 项。', 'warn');
            target.insertAdjacentHTML('beforeend', list === 'orgs' ? department() : nameRow(list,''));
            target.lastElementChild.querySelector('input').focus();
          }
          changed(form);
        });
      },
    };
  }

  global.Pages.init = setup('init');
  global.Pages.qmsSurvey = setup('qmsSurvey');
})(window);
