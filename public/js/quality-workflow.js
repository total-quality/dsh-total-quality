(function (global) {
  'use strict';
  const { UI, API, Pages } = global;
  const { act, card, empty, esc, dt, table, modal, closeModal, toast, tag, infoGrid } = UI;
  const api='/qip-real-workbench/api';
  const wb=api+'/workbench';
  const labels={issues:'问题清单',measurements:'测量数据',defects:'质检缺陷'};
  const packetStates={queued:'等待识别',waiting_model:'等待模型连接',review:'待人工复核',failed:'识别失败',done:'已核对'};
  const statusLabels={pending:'待主管验收',returned:'已退回整改',accepted:'验收通过'};
  const sourceStates={complete:'已同步',failed:'连接或同步失败',blocked:'有待校验记录'};
  const date=value=>value ? (/^\d{4}-\d{2}-\d{2}$/.test(value)?value:dt(value)) : '—';
  const filesFor=(files,manager=false)=>files.map(({id,name})=>'<a class="btn btn-sm" href="'+
    (manager?api+'/enterprise-kb/files/':wb+'/files/')+encodeURIComponent(id)+'" download>'+esc(name)+'</a>').join(' ');
  const workshops=()=>global.State.bootstrap?.naming?.workshops || [];
  let reviewRows=[], sources=[], sourceFields={};
  const docFilter={product:'',process:''};

  function docsTable(rows) {
    return table(['文件','编号 / 版次','适用范围','生效日期',''],rows.map(row=>[
      esc(row.name),esc([row.documentNumber,row.revision].filter(Boolean).join(' · ')),
      esc([row.product,row.process].filter(Boolean).join(' / ') || '本车间通用'),esc(date(row.effectiveFrom)),
      '<a class="btn btn-sm" href="'+wb+'/documents/'+encodeURIComponent(row.id)+'" download>打开现行文件</a>',
    ]),{empty:'本车间暂无符合条件的现行文件'});
  }

  Pages.employeeDocuments={
    title:'现行文件',sub:'本车间适用的作业指导书、检验规范和控制计划',
    async render(){
      const {rows}=await API.get(wb+'/documents',docFilter);
      return card('现行文件','按产品或工序找适用文件',
        '<form id="wbDocFilter" class="qip-business-actions"><input class="inp" name="product" placeholder="产品" value="'+esc(docFilter.product)+
        '"><input class="inp" name="process" placeholder="工序 / 工位" value="'+esc(docFilter.process)+'"><button class="btn" type="submit">筛选</button></form>'+docsTable(rows),
        '<a class="btn btn-sm" href="#remoteKnowledge">远程知识库</a>');
    },
    mount(){
      document.getElementById('wbDocFilter').onsubmit=event=>{
        event.preventDefault();
        Object.assign(docFilter,Object.fromEntries(new FormData(event.target)));
        void global.AppGo('employeeDocuments');
      };
    },
  };

  const priority=(row)=>row.priority==='overdue'?tag('已超期','red'):row.priority==='soon'?tag('三天内到期','orange'):'';
  const issueLink=(id)=>act('打开事项','issueDetail',{id},'btn btn-sm');
  function cases(rows,queue=false) {
    return table(['事项','等级','车间','上报人','责任人','期限','操作'],rows.map(r=>[
      '<b>'+esc(r.title)+'</b><div class="tz-mini">'+esc(r.id)+'</div>',tag(r.severity || '—',r.severity==='A'?'red':'blue'),
      esc(r.workshop || '—'),esc(r.reporterName || '—'),esc(r.owner || '待指派'),esc(date(r.dueAt))+' '+priority(r),
      queue ? act('指派','issueAssignment',{id:r.id},'btn btn-sm btn-primary')+issueLink(r.id) :
        r.review==='pending' ? act('验收','caseReviewDecision',{id:r.id},'btn btn-sm btn-primary')+issueLink(r.id) : issueLink(r.id),
    ]));
  }
  function packetLinks(row) {
    if (row.state==='done' && !row.results.length) return '<span class="wb-profile-context">未发现可登记异常</span>';
    if (row.state==='failed' && row.failure) return esc(row.failure);
    return row.results.map(r=>r.issueId ? act(esc(r.title || r.issueId),'issueDetail',{id:r.issueId},'btn btn-sm') :
      tag(({linked:'已补入证据',duplicate:'重复记录已跳过',dismissed:'复核完毕',created:'已登记'})[r.state]||r.state,'gray')).join(' ');
  }
  function packetTable(rows,manager=false) {
    return table(['提交时间','原件','进度','处理结果',''],rows.map(row=>[
      esc(dt(row.createdAt)),filesFor(row.files,manager),tag(packetStates[row.state] || row.state,row.state==='review'?'orange':'blue'),
      packetLinks(row),manager ? act('处理','packetReview',{id:row.id},'btn btn-sm') :
        row.state==='failed' ? act('重试识别','packetRetry',{id:row.id},'btn btn-sm') : '',
    ]),{empty:manager?'暂无待复核资料':'暂无批量提交资料'});
  }

  Pages.supervision={
    title:'质量待处理',sub:'收件分派、资料复核、验收和风险跟进',
    async render(){
      const [data,packets]=await Promise.all([API.get(wb+'/supervision'),API.get(wb+'/intake-review')]);
      reviewRows=packets.rows;
      return '<div data-live-region="quality-supervision">'+card('待分派','共 '+data.counts.queue+' 条',cases(data.queue,true))+
        card('待验收','共 '+data.counts.approvals+' 条',cases(data.approvals))+
        card('资料复核',packets.modelAvailable?'':'模型未连接，可由主管人工处理',packetTable(packets.rows,true))+
        card('超期与重点风险','共 '+data.counts.risks+' 条',cases(data.risks))+'</div>';
    },
  };
  function caseReviewMarkup(row,manager=false) {
    const r=row.review;
    const deadline=row.dueAt ? '<p>整改期限 '+esc(date(row.dueAt))+' '+priority(row)+'</p>' : '';
    if (!r) return deadline;
    const person=r.decidedBy || r.submittedBy;
    return deadline+'<section class="wb-flow-summary"><h4><span>'+esc(statusLabels[r.state])+'</span></h4>'+
      '<p>'+esc(person?.name || '本机使用者')+' · '+esc(dt(r.decidedAt || r.requestedAt))+'</p>'+
      '<p class="wb-history-note">'+esc(r.opinion || r.note)+'</p>'+
      (r.evidence?.length ? '<p>验收时提交的附件 '+filesFor(r.evidence,manager)+'</p>' : '')+'</section>'+
      (row.reviewHistory?.length ? '<details><summary>往轮验收记录（'+row.reviewHistory.length+'）</summary>'+
        row.reviewHistory.map(previous=>'<div class="wb-flow-summary"><b>'+esc(statusLabels[previous.state])+'</b><p>'+
          esc(previous.submittedBy?.name)+' → '+esc(previous.decidedBy?.name || '—')+' · '+esc(dt(previous.decidedAt || previous.requestedAt))+
          '</p><p>'+esc(previous.opinion || previous.note)+'</p>'+filesFor(previous.evidence || [],manager)+'</div>').join('')+'</details>' : '');
  }

  async function requestReview({id}) {
    modal({title:'提交主管验收',sub:id,body:'<label class="qip-business-field">整改完成情况及验收依据'+
      UI.input('note','',{type:'textarea',rows:4,placeholder:'记录复测批次、结果和现场证据'})+'</label>',
      footer:act('提交申请','caseReviewSubmit',{id,requestId:crypto.randomUUID()},'btn btn-primary')});
  }
  async function submitReview({id,requestId}) {
    const {note}=UI.readForm(document.querySelector('.dm-panel'));
    await API.post(wb+'/cases/'+encodeURIComponent(id)+'/request-review',{requestId,note});
    closeModal(); toast('已提交主管验收','ok'); await global.AppRefresh();
  }
  async function reviewCase({id}) {
    const {row}=await API.get(api+'/issues/'+encodeURIComponent(id));
    const r=row.review;
    if (r?.state!=='pending') return toast('事项已处理，请刷新','warn');
    modal({title:'验收 · '+row.title,sub:id,
      body:infoGrid([['提交人',esc(r.submittedBy?.name)],['提交时间',esc(dt(r.requestedAt))],
        ['整改说明',esc(r.note),true],['临时措施',esc(r.containment || '—'),true],['复测结果',esc(r.verifyResult || '—'),true]])+
        '<div class="qip-business-actions">'+filesFor(r.evidence || [],true)+'</div>'+
        '<label class="qip-business-field">验收结论 / 退回原因'+UI.input('opinion','',{type:'textarea',rows:4})+'</label>',
      footer:act('退回整改','caseReviewSave',{id,reviewId:r.id,decision:'returned'},'btn')+
        act('通过并结案','caseReviewSave',{id,reviewId:r.id,decision:'accepted'},'btn btn-primary')});
  }
  async function saveReview({id,reviewId,decision},button) {
    const {opinion}=UI.readForm(document.querySelector('.dm-panel'));
    button.disabled=true;
    try {
      await API.post(wb+'/cases/'+encodeURIComponent(id)+'/decision',{reviewId,decision,opinion});
      closeModal(); toast(decision==='accepted'?'已验收结案':'已退回整改','ok'); await global.AppRefresh();
    } finally {button.disabled=false;}
  }

  function packetReview({id}) {
    const row=reviewRows.find(packet=>packet.id===id);
    if (!row) return;
    const details=(row.items||[]).filter(item=>!item.resolved).map(item=>
      '<div class="wb-flow-summary"><b>'+esc(item.title || '待核对资料')+'</b><p>'+esc(item.reason)+'</p>'+
        (item.evidence?'<p class="wb-history-note">'+esc(item.evidence)+'</p>':'')+
        act('核对这条','packetReviewItem',{packetId:id,itemId:item.id},'btn btn-sm')+'</div>').join('');
    modal({title:'核对员工提交资料',sub:id,body:'<p>'+esc([row.person,row.workshop].filter(Boolean).join(' · '))+
      '</p>'+filesFor(row.files,true)+(row.note?'<p>'+esc(row.note)+'</p>':'')+details,
      footer:row.state==='failed'||row.state==='queued' ? act('转人工复核','packetResolve',{packetId:id,action:'manual'},'btn btn-primary')+
        (row.state==='failed'?act('重试 AI','packetRetry',{id},'btn'):'') : ''});
  }
  function packetItem({packetId,itemId}) {
    const packet=reviewRows.find(row=>row.id===packetId), row=packet?.items.find(item=>item.id===itemId);
    if (!row) return;
    modal({title:'复核提交条目',sub:row.reason,
      body:'<div class="qip-business-form"><label class="qip-business-field full">新事项标题'+UI.input('title',row.title||'')+'</label>'+
        '<label class="qip-business-field">车间'+UI.input('workshop',packet.workshop || row.workshop || workshops()[0],{type:'select',options:workshops()})+'</label>'+
        '<label class="qip-business-field">关联现有事项编号'+UI.input('issueId',row.issueId||'')+'</label>'+
        '<label class="qip-business-field full">复核意见'+UI.input('opinion','',{type:'textarea',rows:3})+'</label></div>',
      footer:act('结束复核','packetResolve',{packetId,itemId,action:'dismiss'},'btn')+
        act('关联已有事项','packetResolve',{packetId,itemId,action:'link'},'btn')+
        act('登记新事项','packetResolve',{packetId,itemId,action:'create'},'btn btn-primary')});
  }
  async function resolvePacket({packetId,itemId,action}) {
    const body=UI.readForm(document.querySelector('.dm-panel'));
    await API.post(wb+'/submissions/'+encodeURIComponent(packetId)+'/resolve',{...body,itemId,action});
    closeModal(); toast('复核已保存','ok'); await global.AppRefresh();
  }
  async function retryPacket({id}) {
    await API.post(wb+'/submissions/'+encodeURIComponent(id)+'/retry');
    closeModal(); toast('已加入识别队列','ok'); await global.AppRefresh();
  }
  async function publish({id}) {
    const {workshops:current}=await API.get(wb+'/documents/'+encodeURIComponent(id)+'/scope');
    modal({title:'员工阅读范围',sub:'现行版本生效后，对勾选的车间开放',
      body:workshops().map(name=>'<label class="qip-business-field"><span><input type="checkbox" name="wbDocScope" value="'+esc(name)+'"'+
        (current.includes(name)?' checked':'')+'> '+esc(name)+'</span></label>').join(''),
      footer:act('保存范围','employeeDocScopeSave',{id},'btn btn-primary')});
  }
  async function savePublish({id}) {
    const workshops=[...document.querySelectorAll('.dm-panel [name=wbDocScope]:checked')].map(node=>node.value);
    await API.put(wb+'/documents/'+encodeURIComponent(id)+'/scope',{workshops});
    closeModal(); toast('员工阅读范围已更新','ok');
  }
  function sourceTable(rows,manager=false) {
    return table(['数据源','类型 / 车间','最近运行','状态',...(manager?['操作']:[])],rows.map(r=>[
      esc(r.name),esc([labels[r.target],r.workshop].filter(Boolean).join(' · ')),esc(date(r.last?.at)),
      tag(!r.enabled && manager?'暂停':sourceStates[r.last?.state] || '待首次同步',r.last?.state==='complete'?'green':'gray'),
      ...(manager?[act('设置','sourceEdit',{id:r.id},'btn btn-sm')+act('试同步','sourceRun',{id:r.id,mode:'preview'},'btn btn-sm')+
        act('立即同步','sourceRun',{id:r.id,mode:'sync'},'btn btn-sm btn-primary')+act('记录','sourceLogs',{id:r.id},'btn btn-sm')]:[]),
    ]),{empty:manager?'暂无数据源，可以先新建并试同步':'本车间暂无已启用的数据源'});
  }
  Pages.dataSources={
    title:'业务数据源',sub:'设置字段映射、试同步和增量同步',
    async render(){
      const result=await API.get(wb+'/sources');
      sources=result.rows;
      sourceFields=result.fields;
      return card('业务数据源','支持 HTTP JSON 接口和 SQLite 只读数据源',sourceTable(sources,true),
        act('＋ 新建数据源','sourceEdit',{},'btn btn-primary'));
    },
  };
  function dataFields(target) {
    return sourceFields[target] || [];
  }
  function editSource({id}) {
    const source=sources.find(row=>row.id===id)||{};
    modal({title:id?'设置数据源':'新建数据源',width:'wide',
      body:'<div class="qip-business-form"><label class="qip-business-field">数据源名称'+UI.input('name',source.name||'')+'</label>'+
      '<label class="qip-business-field">车间'+UI.input('workshop',source.workshop||workshops()[0],{type:'select',options:workshops()})+'</label>'+
      '<label class="qip-business-field">来源类型'+UI.input('kind',source.kind||'http',{type:'select',options:[
        {value:'http',label:'HTTP JSON（MES / ERP / 数据库网关）'},{value:'sqlite',label:'SQLite 文件（只读）'}]})+'</label>'+
      '<label class="qip-business-field">导入的数据'+UI.input('target',source.target||'issues',{type:'select',options:Object.entries(labels).map(([value,label])=>({value,label}))})+'</label>'+
      '<label class="qip-business-field">递增的整数 ID 列'+UI.input('cursorField',source.cursorField||'id')+'</label>'+
      '<label class="qip-business-field">同步间隔（分钟）'+UI.input('minutes',source.minutes||30,{type:'number'})+'</label>'+
      '<div class="full" data-source-connection></div><div class="full" data-source-mapping></div>'+
      '<div class="full">'+UI.input('enabled',source.enabled===true,{type:'checkbox',label:'启用定时同步'})+'</div></div>',
      footer:act('保存配置','sourceSave',{id},'btn btn-primary')});
    const panel=document.querySelector('.dm-panel');
    const selected=name=>panel.querySelector('[data-field='+name+']').value;
    const drawConnection=()=>{
      panel.querySelector('[data-source-connection]').innerHTML=selected('kind')==='http' ?
        '<label class="qip-business-field">JSON 接口地址'+UI.input('endpoint',source.endpoint||'',{placeholder:'https://mes.example/api/quality'})+'</label>'+
        '<label class="qip-business-field">访问令牌'+UI.input('apiKey','',{type:'password',placeholder:source.hasKey?'已配置，留空继续使用':'需要时填写 Bearer 令牌'})+'</label>'+
        (source.hasKey?UI.input('clearKey',false,{type:'checkbox',label:'清除现有令牌'}):'')+
        '<p>接口收到 after 和 limit，返回按递增 ID 排序的 JSON 数组或含 rows 的对象。</p>' :
        '<label class="qip-business-field">SQLite 文件绝对路径'+UI.input('filename',source.filename||'')+'</label>'+
        '<label class="qip-business-field">业务表名'+UI.input('table',source.table||'')+'</label>';
    };
    const drawMapping=()=>{
      panel.querySelector('[data-source-mapping]').innerHTML='<h4>字段映射</h4><p>为平台字段填写源系统列名，带星号的字段必填。</p>'+
        '<div class="qip-business-form">'+dataFields(selected('target')).map(({key,label,required})=>
          '<label class="qip-business-field">'+esc(label)+(required?' *':'')+UI.input('map-'+key,source.mapping?.[key]||'',{placeholder:required?key:'选填'})+'</label>').join('')+'</div>';
    };
    panel.querySelector('[data-field=kind]').onchange=drawConnection;
    panel.querySelector('[data-field=target]').onchange=drawMapping;
    drawConnection();
    drawMapping();
  }
  async function saveSource({id}) {
    const values=UI.readForm(document.querySelector('.dm-panel')), mapping={};
    for (const [key,value] of Object.entries(values)) if (key.startsWith('map-')) {
      mapping[key.slice(4)]=value; delete values[key];
    }
    await API.post(wb+'/sources',{...values,id,mapping});
    closeModal(); toast('已保存，可先试同步','ok'); await global.AppRefresh();
  }
  async function runSource({id,mode},button) {
    button.disabled=true;
    try {
      const {result:r}=await API.post(wb+'/sources/'+encodeURIComponent(id)+'/'+mode,{});
      await global.AppRefresh();
      modal({title:mode==='preview'?'试同步结果':'本次同步结果',
        body:infoGrid([['状态',esc(r.message||sourceStates[r.state]||r.state)],['读到',r.read],['可写入',r.accepted??0],
          ['已写入',r.imported],['重复',r.duplicates],['拒绝或待核对',(r.pending||0)+(r.rejected||0)+(r.review||0)]])+
          (r.errors?.length?'<ul>'+r.errors.map(error=>'<li>'+esc(error)+'</li>').join('')+'</ul>':'')+
          (r.sample?.length?'<details><summary>查看本次样例</summary><pre class="wb-flow-pre">'+esc(JSON.stringify(r.sample,null,2))+'</pre></details>':'')});
    } finally {button.disabled=false;}
  }
  function sourceLogs({id}) {
    const source=sources.find(row=>row.id===id);
    modal({title:'同步运行记录',sub:source?.name,
      body:table(['时间','状态','读取 / 写入','详情'],(source?.history||[]).map(row=>[
        esc(dt(row.at)),esc(sourceStates[row.state]||row.state),(row.read||0)+' / '+(row.imported||0),esc(row.message || ''),
      ]),{empty:'还没有运行记录'})});
  }

  global.QualityWorkflow={docsTable,sourceTable,packetTable,caseReviewMarkup,priority,statusLabels,
    actions:{caseReviewRequest:requestReview,caseReviewSubmit:submitReview,caseReviewDecision:reviewCase,caseReviewSave:saveReview,
      packetReview,packetReviewItem:packetItem,packetResolve:resolvePacket,packetRetry:retryPacket,
      employeeDocScope:publish,employeeDocScopeSave:savePublish,sourceEdit:editSource,sourceSave:saveSource,sourceRun:runSource,sourceLogs}};
})(window);
