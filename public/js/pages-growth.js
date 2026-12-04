(function (global) {
  'use strict';
  const { act, bar, brand, card, closeModal, empty, esc, kpi, modal, table, toast } = UI;
  const endpoint = '/qip-real-workbench/api/growth';
  const stages = [
    ['第 1 周', '基础认知', '完成 8D、SPC、因果图和 5W2H 等基础学习'],
    ['第 2 周', '辅做', '在带教下撰写 8D 的 D1–D3'],
    ['第 3 周', '独立跟单', '独立跟踪一个 C 级问题并按期闭环'],
    ['30 天', '阶段考核', '核对基础工具应用与问题处理记录'],
    ['60 天', '独立项目', '独立承担项目并复核项目提交质量'],
    ['90 天', '带教他人', '复盘处理经验并协助新员工'],
  ];

  function dashboard(data) {
    const { goals, averages } = data;
    const weeks = goals.independentWeeks == null ? '未设置' : goals.independentWeeks + ' 周';
    const firstPass = goals.firstPassTarget == null ? '未设置' : goals.firstPassTarget + '%';
    const charts = averages.map(({ skill, value, count }) => `<div class="growth-skill">
      <div><span>${esc(skill)}</span><b>${value ?? '未记录'}</b></div>
      ${count ? bar(value) : ''}</div>`).join('');
    return `<div data-live-region="growth">
      <div class="ai-strip">
        <div class="ai-ico" aria-hidden="true">🎓</div>
        <div class="ai-txt"><b>AI 带教</b> · 结合企业知识库，练习问题排查、8D 编写和现场取证。</div>
        ${act('问小质', 'aiQuick', { q: '请结合企业知识库里与岗位有关的资料，给质量新人安排一周的实操学习计划，列出练习、参考资料和验收办法。' }, 'btn btn-ai')}
      </div>
      <div class="grid g4 growth-kpis">
        ${kpi({ ico:'🎓', label:'部门人数', value:data.headcount, delta:'司龄 ≤2 年 ' + data.recentHires + ' 人 · 司龄未录 ' + data.unrecordedSeniority + ' 人' })}
        ${kpi({ ico:'📚', label:'可检索知识条目', value:data.experienceCount + data.documentCount, delta:'经验库 ' + data.experienceCount + ' 条 · 正文已索引 ' + data.documentCount + ' 份' })}
        ${kpi({ ico:'⚡', label:'独立上手目标周期', value:weeks, color:'#12754c', icoBg:'#e8f7ee' })}
        ${kpi({ ico:'✓', label:'8D 一次通过率目标', value:firstPass, color:'#08796f', icoBg:'#e0f6f2' })}
      </div>
      <div class="grid g2-1">
        ${card('30 / 60 / 90 天成长地图', '已记录进度 ' + data.tracked + ' / ' + data.headcount + ' 人',
          table(['阶段', '任务', '已完成'], stages.map(([when, title, task], index) => [
            '<b>' + when + ' · ' + title + '</b>', task, data.tracked ? data.completed[index] + ' 人' : '—',
          ])))}
        ${card('团队能力', '各项按已评分人员取平均',
          averages.some(({ count }) => count) ? charts : empty('暂无能力评分'))}
      </div>
    </div>`;
  }

  const numberField = (name, label, value, min, max, step = 'any') =>
    `<label>${esc(label)}<input class="inp" type="number" name="${esc(name)}" min="${min}" max="${max}" step="${step}" value="${esc(value ?? '')}"></label>`;
  const numericValue = (form, name) => form.elements.namedItem(name).value === '' ? null : form.elements.namedItem(name).valueAsNumber;

  function editor(title, body, save) {
    const dialog = modal({ width:'narrow', title, body:`<form class="growth-form">${body}<p role="alert"></p>
      <div class="qip-business-actions"><button class="btn btn-primary" type="submit">保存</button></div></form>` });
    const form = dialog.querySelector('form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await save(form);
        if (dialog.isConnected) closeModal();
        toast('已保存到当前服务器', 'ok');
        if (global.State.page === 'growth') await global.AppRefreshLive();
      } catch (error) {
        form.querySelector('[role="alert"]').textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
    return form;
  }

  async function editGoals() {
    const { goals } = await API.get(endpoint);
    editor('设置带教目标', '<div class="growth-fields">' +
      numberField('independentWeeks', '独立上手（周）', goals.independentWeeks, 1, 104, 1) +
      numberField('firstPassTarget', '8D 一次通过率（%）', goals.firstPassTarget, 0, 100) + '</div>',
    (form) => API.put(endpoint + '/goals', {
      independentWeeks: numericValue(form, 'independentWeeks'), firstPassTarget: numericValue(form, 'firstPassTarget'),
    }));
  }

  function addMember(dept = global.State.bootstrap?.org?.dept || '') {
    editor('新增团队成员', '<label>姓名<input class="inp" name="name" required maxlength="80"></label>' +
      '<label>部门<input class="inp" name="dept" maxlength="80" value="'+esc(dept)+'"></label>',
      async (form) => {
        const name=form.elements.name.value.trim();
        if (!name) throw Error('请输入姓名');
        await API.post('/qip-real-workbench/api/members',{name,dept:form.elements.dept.value.trim()});
        await global.AppRefresh();
      });
  }

  async function editMember() {
    const data = await API.get(endpoint);
    if (!data.members.length) return addMember(data.dept);
    const ordered = data.members.slice().sort((a, b) => Number(b.dept === data.dept) - Number(a.dept === data.dept) || a.name.localeCompare(b.name, 'zh'));
    const label = (member) => [member.name, member.dept || '未分部门', member.id].join(' · ');
    const form = editor('维护成员带教档案', `<label>选择成员<select class="inp" name="member">${ordered.map((m) =>
      `<option value="${esc(m.id)}">${esc(label(m))}</option>`).join('')}</select></label><div class="growth-fields" data-growth-profile></div>`,
    (form) => {
      const member = ordered.find(({ id }) => id === form.elements.member.value);
      const stage = form.elements.growthStage.value;
      return API.put(endpoint + '/members/' + encodeURIComponent(member.id), {
        updatedAt: member.updatedAt, joinDepartment: form.elements.joinDepartment?.checked === true,
        seniority: numericValue(form, 'seniority'), growthStage: stage === '' ? null : Number(stage),
        skills: Object.fromEntries(data.averages.map(({ skill }) => [skill, numericValue(form, 'skill-' + skill)])),
      });
    });
    const picker = form.elements.member;
    function selectMember() {
      const member = ordered.find(({ id }) => id === picker.value);
      const stageOptions = ['未记录', '尚未完成第 1 周', ...stages.map(([when, title]) => when + ' · ' + title)].map((title, index) => {
        const value = index ? index - 1 : '';
        return `<option value="${value}"${value === (member.growthStage ?? '') ? ' selected' : ''}>${title}</option>`;
      }).join('');
      form.querySelector('[data-growth-profile]').innerHTML =
        (data.dept && member.dept !== data.dept ? '<label class="growth-assign"><input type="checkbox" name="joinDepartment">调入 ' + esc(data.dept) + '</label>' : '') +
        numberField('seniority', '司龄（年）', member.seniority, 0, 80) +
        '<label>已完成阶段<select class="inp" name="growthStage">' + stageOptions + '</select></label>' +
        data.averages.map(({ skill }) => numberField('skill-' + skill, skill + '（0–100）', member.skills?.[skill], 0, 100)).join('');
    }
    picker.addEventListener('change', selectMember);
    selectMember();
  }

  global.Pages.growth = {
    title:'员工成长中心', sub:'带教目标 · 成长进度 · 团队能力',
    async render() {
      const data = await API.get(endpoint);
      return '<div class="growth-header"><h2 data-live-region="growth-department">' + esc(data.dept || '部门带教') +
        '</h2><div class="qip-business-actions"><button class="btn" type="button" data-growth-edit="goals">设置带教目标</button>' +
        '<button class="btn" type="button" data-growth-edit="add">新增团队成员</button>' +
        '<button class="btn btn-primary" type="button" data-growth-edit="member">维护成员档案</button></div></div>' +
        dashboard(data) + card('AI 模拟演练', '', '<div class="qip-business-actions">' +
          ['漆面颗粒流出', '模组绝缘电阻偏低', '焊点虚焊流出', '客户投诉高压快充异常'].map((scenario) =>
            act(scenario, 'aiQuick', {q:'开始模拟演练：' + scenario + '。请先给出虚构的现场背景，再逐步考察我的排查和处置思路，最后点评沟通、取证与合规。'})).join('') +
          '</div>') + '<div class="footer-note">' + brand() + ' · 成长中心</div>';
    },
    mount() {
      document.querySelectorAll('[data-growth-edit]').forEach((button) => {
        button.onclick = async () => {
          button.disabled = true;
          try { await {goals:editGoals, member:editMember, add:addMember}[button.dataset.growthEdit](); }
          catch (error) { toast(error.message, 'err'); }
          finally { button.disabled = false; }
        };
      });
    },
  };
})(window);
