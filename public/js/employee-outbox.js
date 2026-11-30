(function (global) {
  'use strict';
  const api = '/qip-real-workbench/api';
  const { esc, toast } = UI;
  let database, active, sending;
  let saving = Promise.resolve();
  const limitWait = () => AbortSignal.timeout(45000);
  const chatKey = 'xiaozhi-issue';
  const newDraft = () => ({id:crypto.randomUUID(),payload:{},files:[],sent:[]});

  function openStore() {
    if (!database) database=new Promise((resolve,reject)=>{
      const request=indexedDB.open('qip-workbench-outbox',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    return database;
  }
  async function operation(mode,id,action) {
    const db=await openStore();
    const owner=global.Signing.state.actor?.memberId || 'local';
    return new Promise((resolve,reject)=>{
      const txn=db.transaction('drafts',mode);
      const result=action(txn.objectStore('drafts'),owner+'|'+id);
      txn.oncomplete=()=>resolve(result.result);
      txn.onabort=()=>reject(txn.error);
      txn.onerror=()=>reject(txn.error);
    });
  }
  async function read(id) {
    await saving.catch(()=>{});
    return operation('readonly',id,(store,key)=>store.get(key));
  }
  function write(id,record) {
    const copy=record && structuredClone(record);
    saving=saving.catch(()=>{}).then(()=>operation('readwrite',id,
      (store,key)=>copy ? store.put(copy,key) : store.delete(key)));
    return saving;
  }
  function allowedFiles(list) {
    const files=[...list];
    if (files.length>8 || files.some((file)=>file.size>20*1024*1024)) {
      throw new Error('每批最多 8 份文件，单份文件不超过 20 MB');
    }
    if (files.some((file)=>!/\.(?:pdf|docx|xlsx|csv|txt|md|png|jpe?g)$/i.test(file.name))) {
      throw new Error('请选择支持的文档或 PNG、JPG 照片');
    }
    return files;
  }
  const chatDraft = () => read(chatKey);
  async function updateChatPhotos(edit) {
    const draft = await chatDraft() || newDraft();
    if (draft.queued || sending) throw new Error('请先继续已提交的上报，再更换照片');
    draft.files = allowedFiles(edit(draft.files));
    await write(chatKey,draft);
    return draft;
  }
  async function sendFiles(record,id) {
    while (record.sent.length<record.files.length) {
      const file=record.files[record.sent.length];
      const params=new URLSearchParams({name:file.name});
      if (record.issueId) params.set('issueId',record.issueId);
      const response=await fetch(api+'/workbench/files?'+params,{
        method:'POST',headers:{'Content-Type':'application/octet-stream','X-QIP-Workbench':'employee'},body:file,signal:limitWait(),
      });
      const result=await response.json();
      if (!response.ok) throw new Error(result.error || '上传失败');
      record.sent.push(result.id);
      record.destination=result.destination;
      await write(id,record);
    }
    if (!record.issueId && record.sent.length) {
      const result=await API.post(api+'/workbench/submissions',{documentIds:record.sent,workshop:record.workshop},limitWait());
      record.destination=result.destination;
    }
  }
  async function beforeIssue() {
    const target=await API.get(api+'/workbench/destination',{},AbortSignal.timeout(3000)).catch(()=>null);
    const entry=target?.companyEntry || global.Workbench.employeeCompanyLink();
    if (!entry) return true;
    UI.modal({width:'narrow',title:'在企业工作台提交',
      body:'<p>本机台账与企业服务器分开保存。请进入企业员工端，主管才能收到。</p><p><a class="btn btn-primary" href="'+esc(entry)+'">进入企业员工端</a></p>'});
    return false;
  }
  const message=(dialog,text)=>{ dialog.querySelector('[data-draft-message]').textContent=text; };
  function restoreForm(dialog,record) {
    for (const node of dialog.querySelectorAll('[data-field]')) {
      if (Object.hasOwn(record.payload,node.dataset.field)) node.value=record.payload[node.dataset.field];
      node.disabled=!!record.queued;
    }
    dialog.querySelector('[data-draft-files]').disabled=!!record.queued;
    const pending=record.files.length-record.sent.length;
    dialog.querySelector('[data-draft-count]').textContent=pending ? pending+' 份附件待传' : '可附照片或检验记录';
    dialog.querySelector('[data-draft-discard-files]').hidden=!pending;
    if (record.queued) message(dialog,record.issueId
      ? '事项 '+record.issueId+' 已登记，点击提交继续补传附件。'
      : '上次提交未收到回执，点击提交继续，服务器会合并重复请求。');
  }
  function markup() {
    const label=global.Workbench.localEntry() ? '当前写入本机台账' : '当前写入 '+(global.State.bootstrap?.org?.company || '企业服务器');
    return '<div class="wb-draft"><strong>'+esc(label)+'</strong><p data-draft-message role="status">草稿有改动时保存在此设备。</p>'+
      '<label class="btn">添加照片或文件<input class="wb-draft-picker" data-draft-files type="file" accept=".pdf,.docx,.xlsx,.csv,.txt,.md,.png,.jpg,.jpeg" multiple></label>'+
      '<span data-draft-count>可附照片或检验记录</span>'+
      '<button type="button" class="btn" data-draft-discard-files hidden>移除待传附件</button></div>';
  }
  async function mount(dialog, {key = 'issue', initial = {}, requireScope = false} = {}) {
    const submit=dialog.querySelector('[data-act="issueCreate"]');
    submit.setAttribute('aria-disabled','true');
    try {
      const draft=await read(key) || newDraft();
      if (!dialog.isConnected) return;
      if (!draft.queued) draft.payload={...initial,...Object.fromEntries(Object.entries(draft.payload).filter(([,value])=>value!==''))};
      active={dialog,draft,key,requireScope};
      restoreForm(dialog,draft);
      const saveFields=()=>{
        if (draft.queued || !dialog.isConnected) return;
        draft.payload=UI.readForm(dialog);
        write(key,draft).catch(()=>message(dialog,'此设备暂时无法保存草稿。请保持页面打开。'));
      };
      dialog.addEventListener('input',(event)=>{ if (event.target.matches('[data-field]')) saveFields(); });
      dialog.addEventListener('change',(event)=>{
        if (event.target.matches('[data-field]')) saveFields();
        if (!event.target.matches('[data-draft-files]')) return;
        try { draft.files=allowedFiles([...draft.files,...event.target.files]); }
        catch (error) { return message(dialog,error.message); }
        event.target.value='';
        saveFields();
        restoreForm(dialog,draft);
      });
      dialog.querySelector('[data-draft-discard-files]').onclick=async()=>{
        if (sending) return;
        draft.files=draft.files.slice(0,draft.sent.length);
        try { await write(key,draft); restoreForm(dialog,draft); }
        catch { message(dialog,'暂时无法保存附件变更。'); }
      };
      submit.removeAttribute('aria-disabled');
    } catch {
      message(dialog,'无法打开本机草稿存储。请启用站点存储后重新打开表单。');
    }
  }
  async function submitIssue(dialog) {
    if (sending || active?.dialog!==dialog) return;
    const {draft,key,requireScope}=active;
    if (!draft.queued) draft.payload=UI.readForm(dialog);
    if (!draft.payload.title?.trim()) {
      message(dialog,'请填写看到的异常现象。');
      dialog.querySelector('[data-field=title]')?.focus();
      return;
    }
    if (requireScope && !draft.queued && (!draft.payload.model || !(draft.payload.workshop || global.Signing.state.actor?.workshop))) {
      message(dialog,'请补充车间和涉及产品。产品暂不清楚时可选「待确认」。');
      dialog.querySelector(!draft.payload.model?'[data-field=model]':'[data-field=workshop]')?.focus();
      return;
    }
    const button=dialog.querySelector('[data-act="issueCreate"]');
    sending=true;
    button.setAttribute('aria-disabled','true');
    try {
      draft.queued=true;
      await write(key,draft);
      restoreForm(dialog,draft);
      const payload = {...draft.payload,clientRequestId:draft.id};
      if (payload.model==='__pending_product__') payload.model='';
      const result=await API.post(api+'/issues',payload,limitWait());
      draft.issueId=result.row.id;
      draft.destination=result.receipt.destination;
      await write(key,draft);
      await sendFiles(draft,key);
      await write(key,null);
      return result;
    } catch (error) {
      if (!draft.issueId && error.status===400) {
        draft.queued=false;
        await write(key,draft).catch(()=>{});
      }
      restoreForm(dialog,draft);
      message(dialog,error.message + (draft.issueId ? '。事项 '+draft.issueId+' 已登记，附件可继续补传。' : '。草稿保留，可再次提交。'));
    } finally {
      sending=false;
      button.removeAttribute('aria-disabled');
    }
  }
  async function resumeFiles() {
    if (sending) return null;
    sending=true;
    try {
      const record=await read('files');
      if (!record) return null;
      await sendFiles(record,'files');
      await write('files',null);
      return {count:record.sent.length,issueId:record.issueId,destination:record.destination};
    } finally { sending=false; }
  }
  async function startFiles(files,issueId,workshop) {
    if (await read('files')) throw new Error('有一批资料待补传，请先继续上次提交');
    await write('files',{files:allowedFiles(files),issueId,workshop,sent:[]});
    return resumeFiles();
  }
  global.EmployeeOutbox={beforeIssue,markup,mount,submitIssue,startFiles,resumeFiles,chatKey,chatDraft,updateChatPhotos,
    hasFiles:async()=>!!await read('files')};
})(window);
