(function (global) {
  'use strict';

  const { act, card, esc, modal, empty, table, tag, dt } = UI;
  const modes = {
    employee: { title: '员工端', subtitle: '现场质量工作', text: '上报异常，查看分派给自己的事项，跟进整改和审批进度。' },
    manager: { title: '管理端', subtitle: '质量运营', text: '查看质量总览，分派问题，发布车间预警并处理待审批。' },
  };
  const pages = new Set(['today', 'matters', 'approval', 'employeeData', 'employeeDocuments', 'remoteKnowledge', 'employeeLogin', 'settings', 'xiaozhi', 'thanks']);
  let mode;
  let viewFilter = '';
  const remoteApi='/qip-real-workbench/api/remote-kb';
  let companyStatus;

  function key() {
    return 'qip-real-workbench:workbench:' + (global.Signing.state.actor?.id || 'local');
  }

  function managerAllowed() {
    return !!global.Signing.state.managerAllowed;
  }

  function employee() {
    return mode === 'employee';
  }

  function permitted(page) {
    return !employee() || pages.has(page);
  }

  function select(value) {
    if (value !== 'employee' && (value !== 'manager' || !managerAllowed())) return;
    const url = new URL(location.href);
    try {
      localStorage.setItem(key(), value);
      url.searchParams.delete('qipView');
    } catch (_) { url.searchParams.set('qipView', value); }
    url.hash = 'today';
    history.replaceState(null, '', url);
    location.reload();
  }

  function choices() {
    return '<div class="wb-choices">' + Object.entries(modes).filter(([value]) => value !== 'manager' || managerAllowed())
      .map(([value, item]) => '<button type="button" class="wb-choice" data-wb-mode="' + value + '">' +
        '<span class="wb-choice-sub">' + esc(item.subtitle) + '</span>' +
        '<strong>' + esc(item.title) + '</strong><span>' + esc(item.text) + '</span>' +
        '<span class="wb-choice-enter">' + (mode === value ? '当前工作台' : '进入' + esc(item.title) + ' →') + '</span></button>').join('') + '</div>';
  }

  function boot() {
    let saved;
    try { saved = localStorage.getItem(key()); } catch (_) {}
    const entry = new URL(location.href).searchParams.get('qipView');
    if (Object.hasOwn(modes,entry)) saved = entry;
    mode = managerAllowed() && saved === 'manager' ? 'manager'
      : !managerAllowed() || saved === 'employee' ? 'employee' : undefined;
    if (!mode) {
      document.getElementById('content').innerHTML =
        '<section class="wb-welcome" aria-labelledby="wbTitle"><div class="wb-welcome-head">' +
        '<h1 id="wbTitle">选择工作台</h1><p>之后可在设置里切换。</p></div>' + choices() + '</section>';
      document.querySelector('[data-wb-mode]')?.focus();
      return false;
    }
    document.body.classList.remove('wb-locked');
    document.body.dataset.workbench = mode;
    document.getElementById('workbenchBadge').textContent = modes[mode].title;
    document.getElementById('workbenchBadge').hidden = false;
    showIdentity();
    return true;
  }

  function showIdentity() {
    const button = document.getElementById('workbenchEmployeeIdentity');
    const login = document.getElementById('workbenchEmployeeLogin');
    const actor = global.Signing.state.actor;
    const signedIn = employee() && !!actor;
    button.hidden=!signedIn;
    login.hidden=!employee() || signedIn;
    button.classList.toggle('wb-named-identity',signedIn);
    button.textContent=actor?.name || '我';
    button.title=signedIn ? [actor.name,actor.workshop].filter(Boolean).join(' · ') : '个人设置';
    button.setAttribute('aria-label',signedIn && actor.name ? actor.name + '，个人设置' : '个人设置');
    const address=savedCompanyAddress();
    login.href=address?companyLink(address,'employee'):'#employeeLogin';
    if (address) login.target='_blank';
    else login.removeAttribute('target');
  }

  function settingsCard() {
    const signing = global.Signing.state;
    const description = signing.actor
      ? '当前以 ' + signing.actor.name + ' 的权限使用' + (signing.actor.workshop ? ' · ' + signing.actor.workshop : '')
      : '本机单人使用，两端共用同一份业务数据。';
    return card('工作台', modes[mode]?.title, '<p>' + esc(description) + '</p>' +
      (managerAllowed() ? '<div class="qip-business-actions">' + act('切换工作台', 'switchWorkbench', {}, 'btn btn-primary') + '</div>' : ''));
  }

  function switchDialog() {
    if (!managerAllowed()) return;
    modal({ title: '切换工作台', body: choices() });
  }

  const matterAction = (id) => act('详情', 'issueDetail', { id }, 'btn btn-sm');
  function issueTable(rows, warning) {
    return table(['编号 / 事项', '等级', '车间 / 工位', warning ? '预警内容' : '进度', ''], rows.map((row) => ({
      cells: ['<b>' + esc(row.title) + '</b><div class="tz-mini">' + esc(row.id) + '</div>',
        tag(row.severity || '—', row.severity === 'A' ? 'red' : row.severity === 'B' ? 'orange' : 'gray'),
        esc([row.workshop, row.station].filter(Boolean).join(' · ')),
        warning ? esc(row.description || '') : esc(QualityWorkflow.statusLabels[row.review?.state] || row.status || '—') + ' ' + QualityWorkflow.priority(row), matterAction(row.id)],
    })));
  }

  function approvalList(rows) {
    return '<div class="wb-approval-list">' + rows.map((row) =>
      '<div class="qip-business-event"><div><b>' + esc(row.title) + '</b><div class="tz-mini">' +
      esc(row.id) + (row.urgent ? ' · 加急' : '') + ' · ' + esc(dt(row.createdAt)) + '</div></div>' +
      act('查看审批', 'wfDetail', { id: row.id }, 'btn btn-sm') + '</div>').join('') + '</div>';
  }

  function companyLink(base,role) {
    const url=new URL(base);
    url.pathname=url.pathname.replace(/\/+$/,'')+'/';
    url.search='?qipView='+role;
    url.hash=role==='manager'?'supervision':'today';
    return url.href;
  }

  function localEntry() {
    return /^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
  }

  function savedCompanyAddress(status=companyStatus) {
    let saved='';
    try { saved=localStorage.getItem(key()+':company')||''; } catch {}
    const canChoose = status?.canChooseEndpoint ?? !global.Signing.state.configured;
    const address=canChoose?(saved || status?.connection?.endpoint || status?.approvedEndpoint):status?.approvedEndpoint;
    try {
      const url=new URL(address);
      if (url.origin===location.origin || url.username || url.password || url.search || url.hash ||
          !(url.protocol==='https:' || url.protocol==='http:' && /^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname))) return '';
      return url.href;
    } catch { return ''; }
  }

  function companyShortcut(address,label='进入企业员工端') {
    return '<a class="btn btn-primary" href="'+esc(companyLink(address,'employee'))+
      '" target="_blank" rel="noopener noreferrer">'+esc(label)+'</a>';
  }

  function employeeLoginCard() {
    return card('员工登录','',
      '<p>用公司发放的员工账号查看自己的待办、审批和上报记录。</p>',
      '<a class="btn btn-primary" href="#employeeLogin">员工登录</a>');
  }

  async function renderEmployeeLogin() {
    if (!employee()) return card('员工登录','','<p>请从员工端打开此页。</p>');
    const { actor }=global.Signing.state;
    if (actor && !localEntry()) return card('已登录',esc(actor.name),
      '<p>'+esc(actor.workshop||'车间待分配')+'</p>',act('个人设置','goto',{page:'settings'},'btn'));
    companyStatus=await API.get(remoteApi+'/status');
    const address=savedCompanyAddress();
    const fixed=!companyStatus.canChooseEndpoint;
    showIdentity();
    const launch='<div id="wb-company-launch" class="qip-business-actions">'+(address?companyShortcut(address,'前往账号登录'):'')+'</div>';
    const form=fixed&&!address?'<p>请向主管获取企业员工端链接，以便登录。</p>':
      '<form id="wb-company-form" class="qip-business-actions">'+
      '<label class="wb-company-field"><span>企业员工端链接或 B 地址</span><input class="inp" name="address" inputmode="url" '+
        'autocomplete="off" value="'+esc(address)+'" placeholder="粘贴主管发给你的链接" required'+(fixed?' readonly':'')+'></label>'+
      '<button class="btn" type="submit">验证地址</button></form>';
    return '<section class="wb-company-login">'+card('登录企业员工端','',
      '<p>填写主管发给你的企业链接。连接后，使用公司员工账号和密码登录。</p>'+form+
      '<p id="wb-company-status" class="wb-profile-context" aria-live="polite"></p>'+launch)+'</section>';
  }

  function mountEmployeeLogin() {
    const form=document.getElementById('wb-company-form');
    if (!form) return;
    form.onsubmit=async event=>{
      event.preventDefault();
      const input=form.elements.address, button=form.querySelector('button'), result=document.getElementById('wb-company-status');
      if (button.disabled) return;
      let address=input.value.trim();
      try {
        const pasted=new URL(address);
        if (pasted.search==='?qipView=employee' && (!pasted.hash || pasted.hash==='#today') &&
          /\/qip-real-workbench\/?$/.test(pasted.pathname)) {
          pasted.search=''; pasted.hash=''; address=pasted.href;
        }
      } catch {}
      button.disabled=true;
      result.textContent='正在验证企业服务器…';
      try {
        const verified=await API.post(remoteApi+'/probe',{endpoint:address});
        if (new URL(verified.endpoint).origin===location.origin) throw Error('请填写企业服务器的地址');
        if (verified.acceptingKeys===false) throw Error('已找到企业服务器，请主管在 B 启用员工签核并建立员工账号');
        if (!form.isConnected) return;
        input.value=verified.endpoint;
        try { localStorage.setItem(key()+':company',verified.endpoint); } catch {}
        result.textContent='企业端验证通过。前往登录页输入员工账号和密码。';
        document.getElementById('wb-company-launch').innerHTML=companyShortcut(verified.endpoint,'前往账号登录');
        showIdentity();
      } catch(error) { result.textContent=error.message; }
      finally { button.disabled=false; }
    };
  }

  async function renderToday() {
    const local=localEntry();
    const [data,docs,status] = await Promise.all([
      API.get('/qip-real-workbench/api/workbench/employee'),
      API.get('/qip-real-workbench/api/workbench/documents'),
      local?API.get(remoteApi+'/status').catch(()=>null):null,
    ]);
    if (local && status) {
      companyStatus=status;
      showIdentity();
    }
    const company=savedCompanyAddress(status);
    const companyAction=local?(company?companyShortcut(company)+act('设置企业地址','openCompanyEntry',{},'btn btn-sm'):
      act(global.Signing.state.actor?'进入企业员工端':'员工登录','openCompanyEntry',{},'btn')):'';
    const actor = global.Signing.state.actor;
    const intro = [local?'本机员工工作台':'企业员工工作台',actor?.name || '暂未登录员工账号',actor && (actor.workshop || '车间待分配')]
      .filter(Boolean).join(' · ');
    const more = (view, count) => count ? act('查看全部 ' + count, 'employeeMatters', { view }, 'btn btn-sm') : '';
    return '<section class="ch-head wb-today-head"><div class="ch-head-main"><h1>我的质量工作</h1><p>' + esc(intro) +
      '</p></div><div class="ch-head-act">' + companyAction + act('＋ 上报异常', 'newIssue', {}, company?'btn':'btn btn-primary') +
      act('数据接入', 'goto', {page:'employeeData'}, 'btn') + act('问小质', 'openXiaozhi', {}, 'btn') + '</div></section>' +
      '<div data-live-region="employee-today">' +
      (data.approvals.length ? card('待我审批', '', approvalList(data.approvals),
        act('审批与进度', 'goto', { page: 'approval' }, 'btn btn-sm')) : '') +
      '<div class="wb-today-grid">' +
      card('我的待办', '待处理的分派事项', (data.assigned.length ? issueTable(data.assigned) : '') +
        (data.todos.length ? table(['任务', '期限', ''], data.todos.map((row) => [esc(row.title), esc(dt(row.dueAt)),
          act('完成任务','todoDone',{id:row.id},'btn btn-sm')])) : '') +
        (!data.assigned.length && !data.todos.length ? empty('目前没有分派给您的事项') : ''),
        more('assigned', data.counts.assigned)) +
      card('我上报的', '查看处理进度', data.submitted.length ? issueTable(data.submitted) : empty('上报的异常会显示在这里'),
        more('submitted', data.counts.submitted)) +
      '</div>' +
      (actor?.workshop ? card('车间质量预警', actor.workshop, data.warnings.length ? issueTable(data.warnings, true) : empty('暂无已发布的车间预警'),
        more('warning', data.counts.warning)) : '') +
      card('现行文件','适用的作业指导书和检验要求',QualityWorkflow.docsTable(docs.rows.slice(0,5)),
        act('查看文件','goto',{page:'employeeDocuments'},'btn btn-sm')) + '</div>';
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-wb-mode]');
    if (!button) return;
    if (button.dataset.wbMode === mode) return UI.closeModal();
    select(button.dataset.wbMode);
  });
  global.Pages.employeeLogin = { title:'员工登录', render:renderEmployeeLogin, mount:mountEmployeeLogin };
  global.Workbench = {
    boot, employee, permitted, settingsCard, switchDialog, renderToday, approvalList, companyLink, showIdentity, employeeLoginCard, localEntry,
    employeeCompanyLink:()=>localEntry() && savedCompanyAddress() ? companyLink(savedCompanyAddress(),'employee') : '',
    ready: () => !!mode,
    view: () => viewFilter,
    setView: (value) => { viewFilter = ['assigned','submitted','warning'].includes(value) ? value : ''; },
  };
})(window);
