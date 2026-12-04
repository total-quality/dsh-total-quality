(function (global) {
  'use strict';
  const { UI, API, Pages }=global;
  const { act,card,esc,empty,table,tag,day,toast }=UI;
  const api='/qip-real-workbench/api/remote-kb';
  const limit=20;
  const view={q:'',mode:'catalog',offset:0};
  const show=()=>global.AppGo('remoteKnowledge');
  const label=(text,input)=>'<label class="remote-kb-field"><span>'+esc(text)+'</span>'+input+'</label>';

  function connectionCard(status,problem='') {
    const {connection,approvedEndpoint}=status;
    const server=connection?.endpoint || approvedEndpoint || '';
    const scope=connection && [connection.workshop,connection.product,connection.process].filter(Boolean).join(' / ');
    const detail=connection
      ? '<p><strong>'+esc(connection.brand)+'</strong> · '+esc(connection.name)+(scope?' · '+esc(scope):'')+
        ' · 授权到期 '+esc(day(connection.expiresAt))+'</p>'
      : '<p>先测试 B 服务器地址，再用主管发给你的密钥连接并读取目录。</p>';
    const fields=label('B 服务器地址','<input class="inp" name="endpoint" type="text" value="'+esc(server)+
      '" inputmode="url" spellcheck="false" autocomplete="off" placeholder="粘贴 B 的接入链接，或填写域名 / IP" required>')+
      label('访问密钥','<input class="inp" type="password" name="token" autocomplete="new-password" spellcheck="false" autocapitalize="none" '+
        'maxlength="512" placeholder="粘贴以 qkb_ 开头的密钥" required>');
    const configuredActions=connection
      ? act('检查连接','remoteKbCheck',{},'btn') + ' ' + act('断开本机连接','remoteKbDisconnect',{},'btn') : '';
    const setup='<form id="remoteKbConnect" class="remote-kb-form remote-kb-setup" novalidate>'+fields+
      '<div class="remote-kb-buttons"><button class="btn" type="button" data-remote-probe>测试地址</button>'+
      '<button class="btn btn-primary" type="submit" value="connect">连接并读取目录</button></div>'+
      '<div class="remote-kb-result" aria-live="polite"><p data-remote-result></p>'+
      '<a data-remote-health href="#" target="_blank" rel="noopener noreferrer" hidden>打开服务接口</a></div></form>';
    const state=connection?tag(problem?'读取失败':'已连接',problem?'orange':'green'):tag('未连接','gray');
    return card('服务端连接',state,detail+setup+
      (configuredActions?'<div class="qip-business-actions">'+configuredActions+'</div>':''));
  }

  function documentRows(result) {
    const match=view.mode==='text';
    return table(['文件','编号 / 版次','适用范围','生效日期',''],result.rows.map(row=>[
      '<strong>'+esc(row.name)+'</strong>'+(row.folderName?'<div class="muted">'+esc(row.folderName)+'</div>':'')+
        (match?'<p class="remote-kb-excerpt">'+esc(row.excerpt)+'</p>':''),
      esc([row.documentNumber,row.revision].filter(Boolean).join(' · ')||'—'),
      esc([row.product,row.process].filter(Boolean).join(' / ')||'通用'),
      esc(day(row.effectiveFrom)),'<a class="btn btn-sm" href="'+esc(row.url)+'" download>下载原件</a>',
    ]),{empty:match?'没有找到符合问题的正文片段':'没有可读的文件'});
  }

  Pages.remoteKnowledge={
    title:'远程知识库',sub:'读取服务端授权的目录、正文和原件',
    async render(){
      const status=await API.get(api+'/status');
      if (!status.connection) return connectionCard(status);
      let result, problem='';
      try {
        result=view.mode==='text'
          ? (view.q?await API.get(api+'/search',{q:view.q}):{rows:[]})
          : await API.get(api+'/documents',{q:view.q,limit,offset:view.offset});
        if (view.mode==='catalog' && !result.rows.length && result.total && view.offset) {
          view.offset=Math.floor((result.total-1)/limit)*limit;
          result=await API.get(api+'/documents',{q:view.q,limit,offset:view.offset});
        }
      } catch (error) { problem=error.message; }
      const finder='<form id="remoteKbFind" class="remote-kb-form">'+
        label('查找方式','<select class="inp" name="mode"><option value="catalog"'+(view.mode==='catalog'?' selected':'')+
          '>文件名和编号</option><option value="text"'+(view.mode==='text'?' selected':'')+'>正文内容</option></select>')+
        label('关键词','<input class="inp" name="q" maxlength="200" value="'+esc(view.q)+'" placeholder="例如：进货检验或 WI-042">')+
        '<button class="btn btn-primary" type="submit">查找</button></form>';
      const pager=result?.total>limit ? '<div class="qip-business-actions remote-kb-pager">'+
        (view.offset?act('上一页','remoteKbPage',{delta:-1},'btn'):'')+
        '<span>第 '+(Math.floor(view.offset/limit)+1)+' / '+Math.ceil(result.total/limit)+' 页</span>'+
        (view.offset+limit<result.total?act('下一页','remoteKbPage',{delta:1},'btn'):'')+'</div>' : '';
      const body=problem?'<p class="remote-kb-problem" role="status">'+esc(problem)+'</p>':
        view.mode==='text'&&!view.q?empty('输入关键词搜索文件正文'):documentRows(result)+pager;
      return connectionCard(status,problem)+card('服务端文件',result?.total===undefined?'':result.total+' 份文件',finder+body);
    },
    mount(){
      const connect=document.getElementById('remoteKbConnect');
      connect.onsubmit=event=>{event.preventDefault();void submitConnection(connect);};
      connect.querySelector('[data-remote-probe]').onclick=()=>submitConnection(connect,true);
      connect.elements.endpoint.addEventListener('input',()=>connectionResult(connect,'',''));
      const search=document.getElementById('remoteKbFind');
      if (search) search.onsubmit=event=>submit(event,async fields=>{
        Object.assign(view,{q:fields.q.trim(),mode:fields.mode,offset:0}); await show();
      });
    },
  };

  function connectionResult(form,state,message,healthUrl='') {
    const result=form.querySelector('.remote-kb-result');
    result.dataset.state=state;
    result.querySelector('[data-remote-result]').textContent=message;
    const link=result.querySelector('[data-remote-health]');
    link.hidden=!healthUrl;
    if (healthUrl) link.href=healthUrl;
    else link.removeAttribute('href');
  }

  async function submitConnection(form,probe=false) {
    const buttons=form.querySelectorAll('.remote-kb-buttons button');
    if ([...buttons].some(button=>button.disabled)) return;
    const {endpoint,token}=form.elements;
    if (!endpoint.value.trim()) {
      connectionResult(form,'error','请先填写 B 服务器的实际地址');
      endpoint.focus();
      return;
    }
    if (!probe&&!/^qkb_[a-f0-9]{64}$/.test(token.value.trim())) {
      connectionResult(form,'error','请粘贴 B 服务器发放的访问密钥，格式以 qkb_ 开头');
      token.focus();
      return;
    }
    buttons.forEach(button=>{button.disabled=true;});
    const address=endpoint.value;
    const readonly=endpoint.readOnly;
    endpoint.readOnly=true;
    token.readOnly=true;
    connectionResult(form,'pending',probe?'正在测试 B 的服务接口…':'正在核验密钥并读取 B 的文件目录…');
    try {
      if (probe) {
        const result=await API.post(api+'/probe',{endpoint:address});
        if (!readonly) endpoint.value=result.endpoint;
        const message=result.acceptingKeys===false ? '已找到 B 的知识库接口。此服务端当前未开放访问密钥。'
          : '已找到 B 的知识库接口。请粘贴访问密钥，再点击「连接并读取目录」。';
        connectionResult(form,'ok',message,result.healthUrl);
        return;
      }
      const result=await API.post(api+'/connection',{endpoint:address,token:token.value.trim()});
      token.value='';
      Object.assign(view,{q:'',mode:'catalog',offset:0});
      toast('已连接 '+result.connection.brand+'，可读目录 '+result.total+' 份文件','ok');
      await show();
    } catch(error) {
      connectionResult(form,'error',error.message);
    } finally {
      buttons.forEach(button=>{button.disabled=false;});
      endpoint.readOnly=readonly;
      token.readOnly=false;
    }
  }

  async function submit(event,run) {
    event.preventDefault();
    const form=event.currentTarget,button=form.querySelector('button[type=submit]');
    if (button.disabled) return;
    button.disabled=true;
    try { await run(Object.fromEntries(new FormData(form))); }
    catch(error) { toast(error.message,'err'); }
    finally { button.disabled=false; }
  }

  async function action(button,run) {
    if (button) button.disabled=true;
    try { await run(); }
    catch (error) { toast(error.message,'err'); }
    finally { if (button) button.disabled=false; }
  }
  global.RemoteKnowledge={actions:{
    remoteKbPage:({delta})=>{view.offset=Math.max(0,view.offset+delta*limit);return show();},
    remoteKbCheck:(_,button)=>action(button,async()=>{
      try {
        const {total}=await API.post(api+'/connection',{recheck:true});
        toast('服务端授权有效，可读目录 '+total+' 份文件','ok');
      } finally { await show(); }
    }),
    remoteKbDisconnect:(_,button)=>action(button,async()=>{await API.del(api+'/connection'); await show();}),
  }};
})(window);
