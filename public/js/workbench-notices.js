(function (global) {
  'use strict';
  const { esc, toast, modal, closeModal } = UI;
  const endpoint='/qip-real-workbench/api/workbench/notices';
  const button=document.getElementById('wbNotices');
  const known=new Set();
  let running=false;
  let loaded=false;
  let last={rows:[],unread:0};

  function renderPanel() {
    const panel=document.getElementById('wbNoticeList');
    if (!panel) return;
    panel.innerHTML=last.rows.length ? last.rows.map((row)=>
      '<article class="wb-notice"><div><b>'+esc(row.title)+'</b> '+(row.urgent?'<span class="tag tag-red">优先</span>':'')+
      '<p>'+esc(row.issueId+' · '+row.issueTitle)+'</p>'+
      (row.acknowledgedAt?'<small>已确认 · '+esc(row.acknowledgedBy)+'</small>':'')+'</div>'+
      '<div class="qip-business-actions"><button class="btn" type="button" data-open-issue="'+esc(row.issueId)+'">查看事项</button>'+
      (row.acknowledgedAt?'':'<button class="btn btn-primary" type="button" data-notice-ack="'+esc(row.id)+'">确认收到</button>')+'</div></article>').join('')
      : '<p>没有待处理提醒。</p>';
  }
  function show(data) {
    last=data;
    button.querySelector('span').textContent=data.unread ? ' '+Math.min(data.unread,99) : '';
    button.setAttribute('aria-label','提醒，'+data.unread+' 条待确认');
    button.classList.toggle('has-notices',data.unread>0);
  }
  async function refresh() {
    if (running || !global.Workbench?.ready() || !global.State?.bootstrap) return;
    running=true;
    try {
      const data=await API.get(endpoint);
      const incoming=data.rows.filter((row)=>!row.acknowledgedAt && !known.has(row.id));
      show(data);
      known.clear();
      data.rows.forEach((row)=>known.add(row.id));
      if (loaded && incoming.length && !document.hidden) toast('收到 '+incoming.length+' 条质量提醒','ok');
      loaded=true;
    } catch { /* Keep the latest unread count until the connection returns. */ }
    finally { running=false; }
  }
  button.onclick=async()=>{
    await refresh();
    const panel=modal({width:'narrow',title:'质量提醒',body:'<div id="wbNoticeList"></div>'});
    renderPanel();
    panel.addEventListener('click',async(event)=>{
      const issue=event.target.closest('[data-open-issue]');
      if (issue) {
        closeModal();
        await global.Actions.issueDetail({id:issue.dataset.openIssue});
        return;
      }
      const ack=event.target.closest('[data-notice-ack]');
      if (ack) {
        ack.disabled=true;
        try { show(await API.post(endpoint+'/ack',{id:ack.dataset.noticeAck})); renderPanel(); }
        catch(error) { toast(error.message,'err'); }
        finally { ack.disabled=false; }
      }
    });
  };
  setInterval(refresh,10000);
  global.addEventListener('focus',refresh);
  global.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) refresh(); });
  global.WorkbenchNotices={refresh};
})(window);
