(function (global) {
  'use strict';
  const { UI, API, Pages }=global;
  const { act,card,esc,empty,table,tag,day,modal,toast }=UI;
  const api='/qip-real-workbench/api/remote-kb';
  const grants='/qip-real-workbench/api/kb-federation/keys';
  const limit=20;
  const view={q:'',mode:'catalog',offset:0};
  const show=()=>global.AppGo('remoteKnowledge');
  const employee=()=>global.Workbench.employee();
  const label=(text,input)=>'<label class="remote-kb-field"><span>'+esc(text)+'</span>'+input+'</label>';

  function connectionCard(status,problem='') {
    const {connection,approvedEndpoint,canChooseEndpoint}=status;
    const server=connection?.endpoint || approvedEndpoint || '';
    const scope=connection && [connection.workshop,connection.product,connection.process].filter(Boolean).join(' / ');
    const detail=connection
      ? '<p><strong>'+esc(connection.brand)+'</strong> · '+esc(connection.name)+(scope?' · '+esc(scope):'')+
        ' · 授权到期 '+esc(day(connection.expiresAt))+'</p>'
      : '<p>先测试 B 服务器地址，再用主管发给你的密钥连接并读取目录。</p>';
    const fields=label('B 服务器地址','<input class="inp" name="endpoint" type="text" value="'+esc(server)+
      '" inputmode="url" spellcheck="false" autocomplete="off" placeholder="粘贴 B 的接入链接，或填写域名 / IP" '+
      (canChooseEndpoint?'required':'readonly')+'>')+
      label('访问密钥','<input class="inp" type="password" name="token" autocomplete="new-password" spellcheck="false" autocapitalize="none" '+
        'maxlength="512" placeholder="粘贴以 qkb_ 开头的密钥" required>');
    const disabled=!canChooseEndpoint&&!approvedEndpoint;
    const configuredActions=connection
      ? act('检查连接','remoteKbCheck',{},'btn')+' '+act('断开本机连接','remoteKbDisconnect',{},'btn')+
        ' <a class="btn" href="'+esc(server)+(employee()?'/?qipView=employee#today':'/?qipView=manager#companyLibrary')+
        '" target="_blank" rel="noopener noreferrer">'+(employee()?'打开 B 的员工工作台':'打开 B 的知识库管理')+'</a>' : '';
    const staffEndpoint=employee()?'':'<details class="remote-kb-staff"><summary>设置本机员工使用的 B 地址</summary>'+
      '<form id="remoteKbEndpoint" class="remote-kb-form">'+
      label('员工端使用的服务器地址','<input type="text" inputmode="url" class="inp" name="endpoint" required value="'+esc(approvedEndpoint)+
      '" placeholder="粘贴 B 的接入链接">')+'<button class="btn" type="submit">测试并保存</button></form></details>';
    const unavailable=disabled?' disabled':'';
    const setup='<form id="remoteKbConnect" class="remote-kb-form remote-kb-setup" novalidate>'+fields+
      '<div class="remote-kb-buttons"><button class="btn" type="button" data-remote-probe'+unavailable+'>测试地址</button>'+
      '<button class="btn btn-primary" type="submit" value="connect"'+unavailable+'>连接并读取目录</button></div>'+
      '<div class="remote-kb-result" aria-live="polite"><p data-remote-result></p>'+
      '<a data-remote-health href="#" target="_blank" rel="noopener noreferrer" hidden>打开服务接口</a></div></form>'+
      (disabled?'<p class="muted">请让本机插件主管先在管理端设置员工端使用的 B 地址。</p>':'');
    const state=connection?tag(problem?'读取失败':'已连接',problem?'orange':'green'):tag('未连接','gray');
    return card('服务端连接',state,detail+setup+
      (connection&&employee()?'<p class="muted">提交资料、查看共享事项时，请打开 B 的员工工作台并登录。</p>':'')+
      (configuredActions?'<div class="qip-business-actions">'+configuredActions+'</div>':'')+staffEndpoint,
      employee()?'':act('作为服务器，发放接入','remoteKbGrants',{},'btn'));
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
      const endpoint=document.getElementById('remoteKbEndpoint');
      if (endpoint) endpoint.onsubmit=event=>submit(event,async fields=>{
        await API.put(api+'/endpoint',fields);
        toast('已保存本机员工使用的地址','ok');
        await show();
      });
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
        const message=result.acceptingKeys===false ? '已找到 B 的知识库接口。请先在 B 启用员工签核并发放密钥。'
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

  function currentServerAddress() {
    return location.origin+location.pathname.replace(/\/+$/,'')+'/';
  }

  function serverLinkMarkup() {
    const address=currentServerAddress();
    const local=/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    const hint=local ? '这是这台电脑的本机地址。发给其他电脑时，请从 B 的内网 HTTPS 地址打开此页再复制。'
      : location.protocol==='https:' ? '把链接和设备密钥分别发给 A 或 C。'
      : '跨电脑需要 HTTPS。请从 B 的内网 HTTPS 地址打开此页再复制。';
    return '<div class="remote-kb-share">'+label('这台服务器的接入链接',
      '<input id="remoteKbShareUrl" class="inp" readonly value="'+esc(address)+'">')+
      (local||location.protocol==='https:' ? act('复制接入链接','remoteKbCopyEndpoint',{},'btn') : '')+
      '<p class="muted">'+esc(hint)+'</p></div>';
  }

  function workbenchLinksMarkup() {
    const base=currentServerAddress();
    const visible=location.protocol==='https:' || /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    const rows=[['employee','员工端登录链接'],['manager','主管端登录链接']].map(([role,title])=>{
      const id='remoteKbWorkbench-'+role;
      return '<div class="remote-kb-share">'+label(title,
        '<input class="inp" id="'+id+'" readonly value="'+esc(global.Workbench.companyLink(base,role))+'">')+
        (visible?act('复制链接','remoteKbCopyWorkbench',{role},'btn'):'')+'</div>';
    }).join('');
    return '<h3 class="remote-kb-share-title">企业工作台登录链接</h3>'+rows+
      '<p class="muted">员工用 B 上的员工账号提交，主管用 B 上的主管账号处理待办。</p>';
  }

  async function showGrants() {
    const data=await API.get(grants);
    if (!data.configured) {
      return modal({title:'服务端接入授权',body:serverLinkMarkup()+
        '<p>请在 B 启用员工签核，再用主管账号发放设备密钥。</p>',
        footer:act('前往员工签核设置','remoteKbSigning',{},'btn btn-primary')});
    }
    const roles={manager:'主管',worker:'员工'};
    const form='<form id="remoteKbIssueKey" class="remote-kb-form">'+label('服务端账号','<select class="inp" name="accountId" required>'+
      data.accounts.map(account=>'<option value="'+esc(account.id)+'">'+esc([account.name,roles[account.role],account.workshop].filter(Boolean).join(' · '))+'</option>').join('')+'</select>')+
      label('设备名称','<input class="inp" name="label" placeholder="例如：C 电脑" maxlength="100" required>')+
      label('有效期（天）','<input class="inp" name="days" type="number" min="1" max="365" value="30" required>')+
      '<button class="btn btn-primary" type="submit">生成访问密钥</button></form>';
    const rows=table(['账号','设备','到期',''],data.rows.map(row=>[
      esc(row.name)+' '+tag(roles[row.role]||'',row.role==='manager'?'blue':'gray'),esc(row.label),esc(day(row.expiresAt)),
      act('撤销授权','remoteKbRevoke',{id:row.id,label:row.label},'btn btn-sm'),
    ]),{empty:'暂无有效的设备授权'});
    modal({title:'服务端接入授权',width:'wide',body:workbenchLinksMarkup()+
      '<h3 class="remote-kb-share-title">远程知识库设备授权</h3>'+serverLinkMarkup()+
      '<p>为需要从本机插件读取 B 知识库的设备发放密钥。</p>'+form+rows});
    document.getElementById('remoteKbIssueKey').onsubmit=event=>submit(event,async fields=>{
      const {token}=await API.post(grants,fields);
      modal({title:'访问密钥已生成',body:serverLinkMarkup()+
        '<p>密钥只显示一次。请私下交给对应设备的使用人。</p>'+
        '<input id="remoteKbNewKey" class="inp remote-kb-key" aria-label="访问密钥" readonly value="'+esc(token)+'">',
        footer:act('复制密钥','remoteKbCopy',{},'btn btn-primary')+' '+act('返回授权列表','remoteKbGrants',{},'btn')});
      document.getElementById('remoteKbNewKey').select();
    });
  }

  async function action(button,run) {
    if (button) button.disabled=true;
    try { await run(); }
    catch (error) { toast(error.message,'err'); }
    finally { if (button) button.disabled=false; }
  }
  async function copyInput(id,message) {
    const input=document.getElementById(id);
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(input.value); toast(message,'ok'); return; } }
    catch {}
    input.focus();
    input.select();
    if (!document.execCommand('copy')) throw Error('请按 Ctrl+C 复制已选中的内容');
    toast(message,'ok');
  }
  global.RemoteKnowledge={actions:{
    remoteKbGrants:(_,button)=>action(button,showGrants),
    remoteKbSigning:()=>{UI.closeModal();return global.AppGo('settings');},
    remoteKbCopyEndpoint:(_,button)=>action(button,()=>copyInput('remoteKbShareUrl','已复制接入链接')),
    remoteKbCopyWorkbench:({role},button)=>action(button,()=>copyInput('remoteKbWorkbench-'+role,'已复制工作台链接')),
    remoteKbPage:({delta})=>{view.offset=Math.max(0,view.offset+delta*limit);return show();},
    remoteKbCheck:(_,button)=>action(button,async()=>{
      try {
        const {total}=await API.post(api+'/connection',{recheck:true});
        toast('服务端授权有效，可读目录 '+total+' 份文件','ok');
      } finally { await show(); }
    }),
    remoteKbDisconnect:(_,button)=>action(button,async()=>{await API.del(api+'/connection'); await show();}),
    remoteKbRevoke:({id,label},button)=>action(button,async()=>{
      if (!confirm('撤销「'+label+'」的授权？该设备将立即失去远程读取权限。')) return;
      await API.del(grants+'/'+encodeURIComponent(id)); await showGrants();
    }),
    remoteKbCopy:(_,button)=>action(button,()=>copyInput('remoteKbNewKey','已复制密钥')),
  }};
})(window);
