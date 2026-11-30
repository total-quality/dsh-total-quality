(function (g) {
  'use strict';
  const { esc, dt, modal, closeModal, toast, card, table, tag } = g.UI;
  const { API } = g;
  const prefix = '/qip-real-workbench/api';
  const signing = prefix + '/signing';
  const backups = prefix + '/backups';
  const state = {};
  const btn = (action, label, key = '', primary = false) => `<button type="button" class="btn ${primary ? 'btn-primary' : ''}" data-rollout="${action}" data-key="${esc(key)}">${esc(label)}</button>`;
  const field = (name, label, type='text', value='') => `<label class="qip-business-field">${esc(label)}<input class="inp" required type="${type}" name="${name}" value="${esc(value)}"></label>`;
  const select = (name, label, choices, optional=false) => `<label class="qip-business-field">${esc(label)}<select class="inp" name="${name}"${optional ? '' : ' required'}>${choices.map(([id, title])=>`<option value="${esc(id)}">${esc(title)}</option>`).join('')}</select></label>`;
  function prompt(title, body, action, { container, after, label='保存' }={}) {
    const formHtml = `<form class="qip-business-form">${body}<p class="qip-business-error full" role="alert"></p><button class="btn btn-primary" type="submit">${label}</button></form>`;
    const form = container ? (container.innerHTML = `<section class="card" style="max-width:440px;margin:5vh auto;padding:24px"><h2>${esc(title)}</h2>${formHtml}</section>`, container.querySelector('form')) :
      modal({title,body:formHtml}).querySelector('form');
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        const result = await action(Object.fromEntries(new FormData(form)));
        if (!container) closeModal();
        if (after) await after(result);
      } catch (error) { form.querySelector('[role=alert]').textContent=error.message; }
      finally { button.disabled=false; }
    };
    return form;
  }
  const load = async () => Object.assign(state, await API.get(signing));
  const roles = {worker:'普通员工',manager:'质量主管'};
  const canManage = () => !!state.managerAllowed && !g.Workbench?.employee();
  const backupButtons = ({ restore = true } = {}) => btn('backup','创建并下载备份','',true) +
    (state.actor?.role==='manager' ? btn('migrationBackup','服务器迁移备份') : '') +
    (restore ? btn('restore','从备份还原') : '') + btn('manageBackups','管理备份');
  function delegateField({ ids, direct = true } = {}) {
    const grants = (state.availableDelegations || []).filter((grant) => !ids || ids.includes(grant.id));
    if (!grants.length) return '';
    const self = direct ? '<option value="">本人 ' + esc(state.actor.name) + '</option>' : '';
    const options = grants.map((grant) => '<option value="' + esc(grant.id) + '">代 ' +
      esc(grant.name) + '（至 ' + esc(dt(grant.until)) + '）</option>').join('');
    return '<label class="qip-business-field full">签核身份<select class="inp" data-signing-delegation>' + self + options + '</select></label>';
  }
  const signingData = () => {
    const delegationId=document.querySelector('.dm-panel [data-signing-delegation]')?.value;
    return delegationId ? {delegationId} : {};
  };
  function login(container) {
    const role=new URL(location.href).searchParams.get('qipView');
    const title=role==='manager'?'主管端登录':role==='employee'?'员工端登录':'员工账号登录';
    prompt(title, field('username','账号') + field('password','密码','password'),
      (values)=>API.post(signing+'/login',values), {container, after:()=>g.location.reload(),label:'登录'});
  }
  async function boot() {
    await load();
    if (state.configured && !state.actor) {
      login(document.getElementById('content'));
      return false;
    }
    if (!state.configured && !state.managerAllowed) {
      document.getElementById('content').innerHTML = '<div class="card" style="margin:24px;padding:20px">请在 DSH 所在电脑启用员工签核后再远程使用。</div>';
      return false;
    }
    return true;
  }
  function cards() {
    const signingInfo = !state.configured ? '启用员工签核后，审批提交、退回、批准与代理操作会记录实际登录人。' :
      '当前签核人 ' + (state.actor?.name || '') + ' · ' + roles[state.actor?.role];
    const signingButtons = !state.configured ?
      (state.setupAllowed && canManage() ? btn('setup','启用员工签核','',true) : '') :
      [canManage()?btn('account','新增员工账号')+btn('accountWorkshop','设置员工岗位范围')+btn('resetPassword','重设员工密码'):'',btn('changePassword','修改密码'),btn('delegations','签核代理'),btn('logout','退出登录')].join('');
    const wrap = (title,text,buttons) => `<section class="card"><div class="card-hd"><span class="t">${title}</span></div><div style="padding:14px"><p>${esc(text)}</p><div class="qip-business-actions">${buttons}</div></div></section>`;
    const peopleLink = canManage() ? '<a class="btn" href="#employeeAccounts">人员与账号</a>' : '';
    return wrap('员工签核',signingInfo,peopleLink+signingButtons) + (canManage() ? wrap('业务备份与审计归档',
      '可在数据管理中创建和还原业务备份。',
      '<a class="btn" href="#dataManagement">前往数据管理</a>'+btn('archive','审计与归档')) : '');
  }
  function personForm(title, members, extra, submit, options) {
    const picker = members.length ? select('memberId','使用已有人员',
      [['','录入新人员姓名'],...members.map(({id,name})=>[id,name+' · '+id])],true) : '';
    const form = prompt(title,picker+field('newMemberName','姓名')+field('username','登录账号')+
      field('password','密码（至少 12 字符）','password')+extra,submit,options);
    const name=form.elements.newMemberName;
    name.maxLength=80;
    const choice=form.elements.memberId;
    if (choice) choice.onchange=()=>{
      name.disabled=!!choice.value;
      name.closest('label').hidden=name.disabled;
    };
  }
  const workshopChoices = () => [['','暂未分配'], ...(g.State.bootstrap?.naming?.workshops || []).map((name)=>[name,name])];
  function download(id) {
    const a = document.createElement('a');
    a.href = backups + '/' + encodeURIComponent(id);
    a.download = '';
    a.click();
  }
  const actions = {
    async setup() {
      await load();
      personForm('建立主管账号',state.members,select('workshop','所属车间',workshopChoices(),true),
        (values)=>API.post(signing+'/setup',values),{after:()=>g.location.reload(),label:'创建并登录'});
    },
    async account() {
      await load();
      const {accounts}=await API.get(signing+'/accounts');
      const free=state.members.filter((m)=>!accounts.some((a)=>a.memberId===m.id));
      personForm('新增员工账号',free,
        select('role','角色',Object.entries(roles))+select('workshop','所属车间',workshopChoices(),true),
        (values)=>API.post(signing+'/accounts',values),
        {label:'创建账号',after:async ({row})=>{
          toast('已创建 '+row.name+' 的账号','ok');
          if (g.State.page==='employeeAccounts') await g.AppGo('employeeAccounts');
        }});
    },
    async renameAccount(id) {
      const {accounts}=await API.get(signing+'/accounts');
      const person=accounts.find(account=>account.id===id);
      if (!person) throw Error('员工账号不存在');
      prompt('更正姓名',field('name','员工姓名','text',person.name),
        ({name})=>API.put(signing+'/accounts/'+encodeURIComponent(id)+'/name',{name}),
        {after:async ()=>{
          await load();
          g.Workbench.showIdentity();
          toast('姓名已更新','ok');
          await g.AppGo('employeeAccounts');
        }});
    },
    async accountWorkshop() {
      const { accounts } = await API.get(signing+'/accounts');
      const workshopField = select('workshop','所属车间',workshopChoices(),true);
      const productField=select('product','负责产品', [['','该车间全部产品'],...(g.State.bootstrap?.naming?.products||[]).map(name=>[name,name])],true);
      const processField='<label class="qip-business-field">工序 / 工位<input class="inp" name="process" placeholder="留空为该范围全部工序"></label>';
      const idField = select('id','员工',accounts.map((a)=>[a.id,a.name+' · '+a.username]));
      prompt('设置员工岗位范围',idField+workshopField+productField+processField,
        (v)=>API.put(signing+'/accounts/'+encodeURIComponent(v.id)+'/workshop',{workshop:v.workshop,product:v.product,process:v.process}),
        {after:async()=>{await load(); await g.AppRefresh(); toast('员工车间已更新','ok');}});
      const form = document.querySelector('.dm-panel form');
      const sync = () => {
        const person=accounts.find((a)=>a.id===form.elements.id.value);
        for (const name of ['workshop','product','process']) form.elements[name].value=person?.[name] || '';
      };
      form.elements.id.addEventListener('change',sync);
      sync();
    },
    async changePassword() {
      prompt('修改我的密码',field('currentPassword','当前密码','password')+field('password','新密码（至少 12 字符）','password'),
        (v)=>API.put(signing+'/accounts/'+encodeURIComponent(state.actor.id)+'/password',v),{after:()=>g.location.reload()});
    },
    async resetPassword() {
      const {accounts}=await API.get(signing+'/accounts');
      const others=accounts.filter((a)=>a.id!==state.actor.id);
      if (!others.length) throw Error('当前只有您的账号，可使用修改密码');
      prompt('重设员工密码',select('id','员工账号',others.map((a)=>[a.id,a.name+' · '+a.username]))+field('password','新密码（至少 12 字符）','password'),
        (v)=>API.put(signing+'/accounts/'+encodeURIComponent(v.id)+'/password',{password:v.password}),
        {after:()=>toast('密码已重设，员工需重新登录','ok')});
    },
    async logout() { await API.post(signing+'/logout'); g.location.reload(); },
    async delegations() {
      await load();
      const existing=state.ownDelegations.filter((d)=>!d.revokedAt && Date.parse(d.until)>Date.now());
      const list=existing.map((d)=>`<p>代理人 ${esc(d.name)} · 至 ${esc(dt(d.until))} ${btn('revokeDelegate','撤销代理',d.id)}</p>`).join('');
      if (!state.peers.length) return modal({title:'签核代理',body:list+'<p>请先建立同角色的员工账号，再授权代理。</p>'});
      const until = new Date(Date.now()+7*86400000).toISOString().slice(0,10);
      prompt('签核代理', list + select('accountId','代理人',state.peers.map((a)=>[a.id,a.name])) +
        field('until','代理截止日','date',until) + field('reason','代理原因'),
        (v)=>API.post(signing+'/delegations',{...v,until:new Date(v.until+'T23:59:59').toISOString()}),
        {after:async()=>{await load();toast('签核代理权限已保存','ok');}});
    },
    async revokeDelegate(id) {
      await API.del(signing+'/delegations/'+encodeURIComponent(id));
      await actions.delegations();
    },
    async backup() {
      const record = await API.post(backups);
      download(record.id);
      toast('业务备份已创建','ok');
    },
    async migrationBackup() {
      prompt('创建服务器迁移备份',
        '<p class="full">加密携带员工账号、签核角色和代理关系。业务台账、原件和人员目录一同迁移。请单独保管迁移口令。</p>'+
        field('passphrase','迁移口令（至少 16 个字符）','password'),
        (values)=>API.post(backups,{includeIdentity:true,passphrase:values.passphrase}),
        {label:'创建并下载',after:(result)=>download(result.id)});
    },
    async manageBackups() {
      const {rows} = await API.get(backups);
      const size = bytes => (bytes/1024/1024).toFixed(1)+' MB';
      const kinds = {manual:'手动备份',migration:'服务器迁移备份',safety:'还原前自动备份',legacy:'旧备份'};
      modal({title:'管理业务备份',body:'<p>本机共 '+rows.length+' 份，占用 '+size(rows.reduce((sum,row)=>sum+row.size,0))+
        '。自动备份保留最近 5 份。</p>'+rows.map(row=>'<div class="qip-business-event"><div><p>'+esc(kinds[row.kind])+
        ' · '+esc(dt(row.createdAt))+'</p><small>'+size(row.size)+'</small></div><div>'+btn('download','下载',row.id)+
        btn('removeBackup','删除',row.id)+'</div></div>').join('')});
    },
    async removeBackup(id) {
      if (!await g.AskConfirm('删除本机备份',[], '备份文件将永久删除。',{danger:true,label:'删除备份'})) return;
      const response = await fetch(backups+'/'+encodeURIComponent(id),{method:'DELETE',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:'删除备份'})});
      const result = await response.json();
      if (!response.ok || !result.ok) throw Error(result.error || '备份删除失败');
      await actions.manageBackups();
    },
    async restore() {
      const input=document.createElement('input');
      input.type='file'; input.accept='.qipbackup';
      input.onchange=async()=> {
        const file=input.files[0]; if (!file) return;
        toast('正在上传并校验业务备份…','ok');
        try {
          const r=await fetch(backups+'/restore/prepare',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});
          const preview=await r.json();
          if (!r.ok) throw Error(preview.error);
          prompt('核对并还原业务备份',
            `<p class="full">备份时间 ${esc(dt(preview.createdAt))} · ${preview.cases} 条质量问题 · ${preview.measurements} 条测量 · ${preview.documents} 份资料</p>` +
            '<p class="full">还原会替换当前业务数据。执行前将自动保存一份当前数据备份。</p>' +
            (preview.hasIdentity ? '<p class="full">含有加密员工目录，还原后员工和主管可用原账号重新登录。</p>'+
            field('passphrase','迁移口令','password') : '')+
            field('confirm','输入「还原」完成确认') + btn('cancelRestore','取消还原',preview.id),
            (v)=>API.post(backups+'/restore/'+encodeURIComponent(preview.id),v),{label:'确认还原',after:(result)=>{
              modal({title:'业务备份已还原',body:result.hasIdentity?'<p>原账号和人员权限已恢复。请重新登录。</p>':
                '<p>可打开还原后的业务记录、附件、报告和知识库。</p>',
                footer:(result.hasIdentity?'':btn('download','下载还原前备份',result.previousBackupId))+btn('reload',result.hasIdentity?'重新登录':'刷新查看','',true)});
            }});
        } catch (error) { toast(error.message,'err',8000); }
      };
      input.click();
    },
    async cancelRestore(id) { await API.del(backups+'/restore/'+encodeURIComponent(id)); closeModal(); },
    download, reload:()=>g.location.reload(),
    async archive(scope) {
      const [tab, index]=String(scope || 'recent').split(':');
      const archive=tab==='archive',offset=Number(index) || 0;
      const data=await API.get(prefix+'/audit',{archive:archive?'1':'0',limit:50,offset});
      const list='<div class="full">'+btn('archive',archive?'查看近期':'查看归档',archive?'recent':'archive')+
        `<p> ${archive?'归档记录':'近期记录'} · 共 ${data.total} 条</p>`+
        data.rows.map((r)=>`<div class="qip-business-event"><div><p>${esc(r.action)}</p><small>${esc(dt(r.ts))} · ${esc(r.user)}</small></div></div>`).join('') +
        (offset>0?btn('archive','上一页',tab+':'+(offset-50)):'') + (offset+50<data.total?btn('archive','下一页',tab+':'+(offset+50)):'') + '</div>';
      prompt('审计与归档',field('days','近期审计保留天数（到期转入归档）','number',data.retentionDays)+list,
        (v)=>API.put(prefix+'/audit/retention',{days:Number(v.days)}),
        {after:(r)=>toast('保留期已保存，已归档 '+r.archived+' 条','ok')});
    },
  };
  document.addEventListener('click',async(event)=>{
    const button=event.target.closest('[data-rollout]');
    const handler=actions[button?.dataset.rollout];
    if (!handler) return;
    event.preventDefault();
    button.disabled=true;
    try { await handler(button.dataset.key); } catch(error) { toast(error.message,'err',8000); }
    finally { button.disabled=false; }
  });
  g.Pages.employeeAccounts = {
    title:'员工账号', sub:'录入姓名、分配角色与岗位范围',
    async render() {
      await load();
      if (!canManage()) return card('员工账号','','<p>请以质量主管身份进入管理端。</p>');
      if (!state.configured) return card('建立主管账号','',
        '<p>在 B 服务器本机录入主管姓名和登录账号。创建后可在这里为员工建立账号。</p>',
        state.setupAllowed?btn('setup','建立主管账号','',true):'');
      const {accounts}=await API.get(signing+'/accounts');
      const rows=accounts.map(person=>[
        '<strong>'+esc(person.name)+'</strong>',esc(person.username),
        tag(roles[person.role]||person.role,person.role==='manager'?'blue':'gray'),
        esc(person.workshop||'待分配'),esc([person.product,person.process].filter(Boolean).join(' / ')||'—'),
        btn('renameAccount','更正姓名',person.id),
      ]);
      return card('员工账号',rows.length+' 个账号',
        table(['姓名','登录账号','角色','车间','产品 / 工序',''],rows,{empty:'暂无员工账号'})+
        '<div class="qip-business-actions">'+btn('accountWorkshop','设置员工岗位范围')+btn('resetPassword','重设员工密码')+'</div>',
        btn('account','新增员工账号','',true));
    },
  };
  g.Signing = { state, load, boot, cards, canManage, backupButtons, delegateField, signingData };
})(window);
