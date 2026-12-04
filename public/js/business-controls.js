(function (g) {
  'use strict';
  const { esc, dt, modal, closeModal, toast, card } = g.UI;
  const { API } = g;
  const prefix = '/qip-real-workbench/api';
  const backups = prefix + '/backups';
  const btn = (action, label, key = '', primary = false) => `<button type="button" class="btn ${primary ? 'btn-primary' : ''}" data-rollout="${action}" data-key="${esc(key)}">${esc(label)}</button>`;
  const field = (name, label, type='text', value='') => `<label class="qip-business-field">${esc(label)}<input class="inp" required type="${type}" name="${name}" value="${esc(value)}"></label>`;
  function prompt(title, body, action, { after, label='保存' }={}) {
    const formHtml = `<form class="qip-business-form">${body}<p class="qip-business-error full" role="alert"></p><button class="btn btn-primary" type="submit">${label}</button></form>`;
    const form = modal({title,body:formHtml}).querySelector('form');
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        const result = await action(Object.fromEntries(new FormData(form)));
        closeModal();
        if (after) await after(result);
      } catch (error) { form.querySelector('[role=alert]').textContent=error.message; }
      finally { button.disabled=false; }
    };
    return form;
  }
  const backupButtons = ({ restore = true } = {}) => btn('backup','创建并下载备份','',true) +
    (restore ? btn('restore','从备份还原') : '') + btn('manageBackups','管理备份');
  const cards = () => card('业务备份与审计归档','', '<p>可在数据管理中创建和还原业务备份。</p>'+
    '<div class="qip-business-actions"><a class="btn" href="#dataManagement">前往数据管理</a>'+btn('archive','审计与归档')+'</div>');
  function download(id) {
    const a = document.createElement('a');
    a.href = backups + '/' + encodeURIComponent(id);
    a.download = '';
    a.click();
  }
  const actions = {
    async backup() {
      const record = await API.post(backups);
      download(record.id);
      toast('业务备份已创建','ok');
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
            (preview.hasIdentity ? '<p class="full">此旧版备份含加密目录。请输入当时设置的迁移口令以还原业务数据。</p>'+
            field('passphrase','迁移口令','password') : '')+
            field('confirm','输入「还原」完成确认') + btn('cancelRestore','取消还原',preview.id),
            (v)=>API.post(backups+'/restore/'+encodeURIComponent(preview.id),v),{label:'确认还原',after:(result)=>{
              modal({title:'业务备份已还原',body:'<p>可打开还原后的业务记录、附件、报告和知识库。</p>',
                footer:btn('download','下载还原前备份',result.previousBackupId)+btn('reload','刷新查看','',true)});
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
  g.BusinessControls = { cards, backupButtons };
})(window);
