/* ==========================================================
   研发质量助手的对话和文档草稿入口
   ========================================================== */
(function (global) {
  'use strict';
  const Pages = global.Pages = global.Pages || {};
  const UIx = global.UI;
  const API = global.API;
  const materials = global.MaterialLibrary;
  const modal = UIx.modal;
  const closeModal = UIx.closeModal;
  const toast = UIx.toast;
  const esc = UIx.esc;

  const S = global.Rdq = {
    aiMsgs: [],
    aiBusy: false,
    aiCtrl: null,
    aiSession: '',
    aiEditable: true,
    view:'library',
    selectedProject:'',
    folderId:null,
    library:null,
    ledgerOpen:false,
    aiProject:'',
    nextProjectName:'',
    draft: '',
  };

  const EXAMPLES = [
    ['阶段门放行评审', '核对当前开发节点的交付物、试验通过情况和未关闭风险，列出放行条件、缺失证据及责任岗位。'],
    ['APQP 交付清单', '按当前开发阶段整理 APQP 交付清单，标明每项文件、责任岗位、所需证据及计划完成时间。'],
    ['设计评审检查表', '结合功能要求、接口和使用工况起草设计评审检查表，覆盖可制造性、可装配性和可检验性。'],
    ['起草 DFMEA', '从产品结构和功能分解开始起草 DFMEA，列出失效模式、后果、可能原因、预防及探测控制。'],
    ['DFMEA 风险排序', '整理已有 DFMEA，按适用评分准则核对 S、O、D 和行动优先级，列出最需验证的风险和评分依据。'],
    ['PFMEA 与控制计划', '把设计风险传递到制造过程，列出关联工序、关键失效模式、控制方法、抽样频次和异常反应计划。'],
    ['特殊特性矩阵', '识别安全、功能和客户要求涉及的特殊特性，建立设计要求、工序、检测方法与追溯记录的对应关系。'],
    ['公差与装配风险', '核对现有图纸、公差和测量数据，识别可能影响装配的尺寸链，并列出所需测量及验证方法。'],
    ['历史失效复用', '从已有试产、售后和经验记录中找同类失效，区分可沿用的措施和需要重新验证的项目。'],
    ['DFMEA 转 DVP&R', '把 DFMEA 高风险项关联到验证试验，明确验证目的、样本量、工况、通过标准和需要留存的证据。'],
    ['可靠性试验方案', '结合实际使用环境和寿命要求起草可靠性试验方案，说明条件、样本、失效定义和结果判定方法。'],
    ['试验结果判读', '核对试验计划和实测结果，逐项判断通过、未通过或证据不足，列出复测条件与剩余风险。'],
    ['试验 DOE 设计', '根据待验证的质量问题提出 DOE 方案，明确因子、水平、响应、重复次数和结果判读方法。'],
    ['试产质量复盘', '按批次和工序汇总试产缺陷、复检结果及遗留问题，并列出下一轮试产的验证条件。'],
    ['过程能力检查', '核对采样、量具状态、规格限及测量分布，在数据满足条件时分析过程能力，并指出需补的数据。'],
    ['试产问题 8D', '对选定的试产问题起草 8D，区分围堵、发生原因、流出原因、措施和效果验证，注明结论的证据。'],
    ['设计变更评估', '整理变更前后差异，评估图纸、工装、供应商、库存和客户批准的影响，列出验证和切换条件。'],
    ['供应商验证评审', '核对外购件的设计要求、关键特性和已有验证资料，列出供应商评审缺项及需要补做的验证。'],
    ['PPAP 齐套核对', '对照已提供的客户送样或生产件批准要求，列出已具备的材料、缺项和提交前需确认的证据。'],
    ['研发问题闭环', '汇总未关闭的试制及试验问题，按风险、影响范围和到期日排序，明确责任人、下一步与关闭依据。'],
  ];

  function exampleButtons() {
    return EXAMPLES.map(([label, task]) => {
      const q = '请根据我公司产品，' + task + '如果我还没明确产品或项目，请先确认分析对象。缺少资料时请说明要补什么。';
      return `<button type="button" data-act="rdqAsk" data-args='${esc(JSON.stringify({ q }))}'>${esc(label)}</button>`;
    }).join('');
  }

  function loadHistory(row) {
    S.aiSession = row.id;
    S.aiEditable = row.editable !== false;
    S.aiMsgs = row.messages.map(({content,role,...message}) => ({...message,role:role==='assistant'?'ai':role,text:content}));
    S.draft = '';
  }

  function resetChat() {
    S.aiSession = 'rdq-'+crypto.randomUUID();
    S.aiEditable = true;
    S.aiMsgs = [];
    S.draft = '';
  }

  const historyScope = () => ({mode:'rdq',projectId:S.aiProject});
  async function renderAi() {
    const {rows:projects} = await API.get(rdBase+'/projects');
    if (S.aiProject && !projects.some(({id})=>id===S.aiProject)) {
      S.aiProject = '';
      S.aiSession = '';
    }
    if (!S.aiSession) {
      const scope = historyScope();
      const row = await global.AssistantHistory.latest(scope).catch(() => null);
      if (!S.aiSession && scope.projectId===S.aiProject) { if (row) loadHistory(row); else resetChat(); }
    }
    const options = projects.map(({id,name})=>'<option value="'+esc(id)+'"'+(id===S.aiProject?' selected':'')+'>'+esc(name)+'</option>').join('');
    return `<section class="rdq-chat" aria-label="研发质量对话">
      <header class="sqm-ai-scope"><div class="sqm-ai-supplier">
        <label for="rdqAiProject">检索范围</label>
        <select class="sqm-select" id="rdqAiProject"${S.aiBusy?' disabled':''}>
          <option value="">全部研发项目资料</option>${options}
        </select>
      </div></header>
      <div class="rdq-history" id="rdqMsgs" role="log" aria-label="对话内容">
        <div class="rdq-thread" id="rdqThread">${msgsHtml()}</div>
      </div>
      <div class="rdq-composer">
        <textarea id="rdqInput" aria-label="研发质量问题" placeholder="输入问题，例如某个项目还缺哪些放行证据…">${esc(S.draft)}</textarea>
        <div class="rdq-composer-bar">
          <button type="button" class="btn btn-sm" data-act="rdqHistory">历史</button>
          <button type="button" class="btn btn-sm" data-act="rdqNewChat">新对话</button>
          <details class="rdq-menu" name="rdq-tools">
            <summary>文档草稿</summary>
            <div class="rdq-menu-panel">
              <button type="button" data-act="rdqAiDfmea">生成 DFMEA 草案</button>
              <button type="button" data-act="rdqAiDraft" data-args='{"kind":"admit"}'>生成 APQP 清单</button>
              <button type="button" data-act="rdqAiDraft" data-args='{"kind":"change"}'>起草设计变更评估</button>
              <button type="button" data-act="rdqAiReview">阶段门评审意见</button>
            </div>
          </details>
          <details class="rdq-menu" name="rdq-tools" id="rdqExamples"${S.aiMsgs.length ? '' : ' hidden'}>
            <summary>示例问题</summary>
            <div class="rdq-menu-panel">${exampleButtons()}</div>
          </details>
          <button type="button" class="rdq-send" id="rdqSend" data-act="${S.aiBusy ? 'rdqStop' : 'rdqSend'}">${S.aiBusy ? '停止' : '发送'}</button>
        </div>
      </div>
      <footer class="rdq-footer">
        <span>全质开源质量平台 · 研发AI助手</span>
        <button type="button" data-act="openThanks">致谢</button>
      </footer>
    </section>`;
  }

  function msgsHtml() {
    return S.aiMsgs.map((m, i) => {
      if (m.role === 'user') return `<div class="sqm-msg user"><div class="b">${esc(m.text)}</div></div>`;
      return '<div class="sqm-msg ai"><div class="ico">质</div><div class="b"><div class="chat-md">' +
        UIx.md(m.text) + '</div>' + materialSources(m.sources) + UIx.answerStatus(m, UIx.act('继续生成', 'rdqResume', { i }, 'btn btn-sm')) + UIx.chatConfirmations(m.pending, 'rdqDecision', i) + '</div></div>';
    }).join('') || `<div class="rdq-welcome">
      <h1>研发 AI 助手</h1>
      <p>选择一种研发任务，把项目、产品或现有资料补进问题里。</p>
      <div class="rdq-prompts" aria-label="示例问题">${exampleButtons()}</div>
    </div>`;
  }

  function materialSources(sources) {
    if (!sources?.length) return '';
    return '<details class="sqm-sources"><summary>查看项目资料（'+sources.length+'）</summary><ul>'+
      sources.map(({url,title,detail,ref})=>'<li>'+esc('['+ref+'] '+title)+(detail?' · '+esc(detail):'')+
        (url?.startsWith('/qip-real-workbench/api/rdq/library/')?' <a href="'+esc(url)+'" download>下载原件</a>':'')+'</li>').join('')+
      '</ul></details>';
  }

  function scrollToLatest() {
    const box = document.getElementById('rdqMsgs');
    if (box) box.scrollTop = box.scrollHeight;
  }

  function paintChat(force = false) {
    const box = document.getElementById('rdqMsgs');
    const thread = document.getElementById('rdqThread');
    if (!box || !thread) return;
    const follow = force || box.scrollHeight - box.clientHeight - box.scrollTop < 72;
    thread.innerHTML = msgsHtml();
    if (follow) scrollToLatest();
    const send = document.getElementById('rdqSend');
    send.dataset.act = S.aiBusy ? 'rdqStop' : 'rdqSend';
    send.textContent = S.aiBusy ? '停止' : '发送';
    document.getElementById('rdqExamples').hidden = !S.aiMsgs.length;
    document.getElementById('rdqAiProject').disabled = S.aiBusy;
  }

  const rdBase = '/qip-real-workbench/api/rdq';
  const dateValue = (value) => String(value || '').slice(0,10);
  const ledgerButton = (label,action,args = {},cls = 'btn btn-sm') => '<button type="button" class="'+esc(cls)+'" data-act="'+
    esc(action)+'" data-args="'+esc(JSON.stringify(args))+'">'+esc(label)+'</button>';

  const rdLibrary = (id = S.selectedProject) => rdBase+'/library/'+encodeURIComponent(id);
  async function renderProjectLibrary() {
    const {rows,nextProjectName} = await API.get(rdBase+'/projects');
    S.nextProjectName = nextProjectName;
    if (!rows.some(({id})=>id===S.selectedProject)) {
      S.selectedProject=rows[0]?.id || '';
      S.folderId=null;
    }
    const projectId=S.selectedProject;
    const project=rows.find(({id})=>id===projectId);
    const projectRows=rows.map((row)=>'<li>'+
      materials.directoryRow(row,row.id===projectId,'rdqPickProject','rdqEditProject','',{edit:'编辑研发项目'})+'</li>').join('');
    const projectPane=`<section class="sqm-lib-pane" aria-label="研发项目">
      <header><b>研发项目</b>${ledgerButton('新增研发项目','rdqLedgerEdit',{type:'project'},'btn btn-primary')}</header>
      <ul class="sqm-lib-list">${projectRows || '<li class="sqm-empty">暂无研发项目</li>'}</ul>
    </section>`;
    if (!project) {
      S.library=null;
      return '<div class="sqm-library">'+projectPane+'</div>';
    }
    const [data,selected]=await Promise.all([API.get(rdLibrary(projectId)),API.get(rdBase+'/project/'+encodeURIComponent(projectId))]);
    const folderId=materials.selectedFolder(data,S.folderId);
    if (S.selectedProject===projectId) { S.library=data; S.folderId=folderId; }
    const files=materials.panes(data,{prefix:'rdq',path:rdLibrary(projectId),folderId,ownerName:project.name,
      fileLabel:'项目文件',ask:ledgerButton('问研发 AI','rdqAskProject',{id:projectId})});
    return `<div class="sqm-library">${projectPane}${files}</div>
      <details class="card rdq-project-ledger"${S.ledgerOpen?' open':''}><summary>项目台账</summary>${renderLedger(selected)}</details>`;
  }

  function renderLedger(selected) {
    return UIx.card('研发阶段门','', '<p>'+esc(selected.project.stage)+' · '+esc(selected.project.gate)+'</p>'+
        (selected.project.gateHistory || []).slice(-4).map(row=>'<p>'+esc([row.stage,row.conclusion,row.by,row.opinion].filter(Boolean).join(' · '))+'</p>').join(''),
        selected.project.completedAt ? '' :
          ledgerButton('登记评审结论','rdqGate',{id:selected.project.id})+
          (selected.project.gate==='通过' && selected.project.stageIndex<4 ? ledgerButton('推进下一阶段','rdqGate',{id:selected.project.id,advance:true}) : '')) +
      UIx.card('试产批次','纠正已录入的检验结果时，同步更新关联问题',
        UIx.table(['批次','检验数','不良数','结论',''],selected.trials.map((row) => [esc(row.batch),row.qty,row.defect,esc(row.result),ledgerButton('编辑','rdqLedgerEdit',{type:'trial',id:row.id})])),
        ledgerButton('登记试产','rdqLedgerEdit',{type:'trial'}))+
      UIx.card('DFMEA','S、O、D 分别填 1 至 10 的整数',
        UIx.table(['结构或工序','失效模式','S','O','D','RPN',''],selected.dfmea.map((row) => [esc(row.item),esc(row.failure),row.s,row.o,row.d,row.rpn,ledgerButton('编辑','rdqLedgerEdit',{type:'dfmea',id:row.id})])),
        ledgerButton('录入 DFMEA','rdqLedgerEdit',{type:'dfmea'}))+
      UIx.card('关联设计问题','',UIx.table(['问题','状态','试产纠正后复核',''],selected.issues.map((row) =>
        [esc(row.title),esc(row.status),row.trialReviewRequired?'待复核':'—',
          row.status!=='已关闭' || row.trialReviewRequired ? ledgerButton('复核或更新','rdqIssueReview',{id:row.id,status:row.status}) : ''])));
  }

  const ledgerFields = {
    project:[['name','项目名称'],['model','产品或型号'],['customer','客户'],['owner','负责人'],['startAt','开始日期','date'],['dueAt','截止日期','date'],['note','说明','textarea']],
    trial:[['batch','批次'],['at','检验日期','date'],['qty','试产数量','number'],['defect','不合格数量','number'],['note','问题说明','textarea']],
    dfmea:[['item','结构或工序'],['failure','失效模式'],['func','功能'],['cause','原因'],['effect','影响'],['s','严重度 S','number'],['o','频度 O','number'],
      ['d','探测度 D','number'],['owner','负责人'],['dueAt','截止日期','date'],['status','状态'],['action','措施','textarea']],
  };

  async function editLedger({type,id}) {
    if (!ledgerFields[type] || (type!=='project' && !S.selectedProject)) return;
    const selected = id ? await API.get(rdBase+'/project/'+encodeURIComponent(type==='project' ? id : S.selectedProject)) : null;
    const row = (type==='project'?selected?.project:(type==='trial'?selected?.trials:selected?.dfmea)?.find((item) => item.id===id)) || {};
    const projectId = S.selectedProject;
    modal({
      title:type==='project'?(id?'编辑研发项目':'新增研发项目'):type==='trial'?'试产登记':'DFMEA',
      body:'<form id="rdqLedgerForm" class="grid g2">'+ledgerFields[type].map(([key,label,format]) =>
        '<label class="sqm-field"><span>'+esc(label)+'</span>'+UIx.input(key,format==='date'?dateValue(row[key]):(row[key]??''),{
          type:format || 'text', placeholder:type==='project' && key==='name' && !id ? S.nextProjectName : undefined
        })+'</label>').join('')+
        '<p id="rdqLedgerError" role="alert" class="sqm-warnbox" hidden></p></form>',
      footer:'<button type="button" class="btn" data-act="__closeModal">取消</button><button type="submit" form="rdqLedgerForm" class="btn btn-primary">保存</button>',
      onMount(panel) {
        const form = panel.querySelector('#rdqLedgerForm');
        form.addEventListener('submit',async (event) => {
          event.preventDefault();
          if (form.inert) return;
          form.inert = true;
          const error = form.querySelector('#rdqLedgerError');
          error.hidden = true;
          try {
            const data = UIx.readForm(form);
            for (const [key,,format] of ledgerFields[type]) if (format==='date' && !data[key]) delete data[key];
            const result = await API.post(rdBase+'/'+type,{...data,id,projectId});
            if (!result.ok) throw new Error(result.error || '保存失败');
            if (result.project && S.selectedProject!==result.project.id) {
              S.selectedProject = result.project.id;
              S.folderId = null;
            }
            closeModal();
            toast('已保存','ok');
            await global.AppGo('rdq');
          } catch (failure) { error.hidden = false; error.textContent = failure.message; }
          finally { form.inert = false; }
        });
      },
    });
  }

  Pages.rdq = {
    title: '研发质量助手',
    sub: '',
    async render() {
      const toolbar = '<div class="sqm-tabs">'+[
        ['library','研发项目及资料'],['chat','研发 AI 助手'],
      ].map(([view,label])=>ledgerButton(label,'rdqView',{view},'sqm-tab'+(S.view===view?' on':''))).join('')+'</div>';
      return toolbar + (S.view==='library' ? await renderProjectLibrary() : await renderAi());
    },
    mount() {
      const input = document.getElementById('rdqInput');
      if (!input) {
        document.getElementById('rdqFileInput')?.addEventListener('change',uploadProjectFiles);
        document.querySelector('.rdq-project-ledger')?.addEventListener('toggle',(event)=>{ S.ledgerOpen=event.target.open; });
        return;
      }
      document.getElementById('rdqAiProject').addEventListener('change',(event)=>openProjectChat(event.target.value));
      input.addEventListener('input', () => { S.draft = input.value; });
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        Actions.rdqSend();
      });
      if (S.aiMsgs.length) scrollToLatest();
    },
  };

  /* ==================== 动作 ==================== */
  async function uploadProjectFiles(event) {
    const projectId=S.selectedProject;
    const result=await materials.upload(event.currentTarget,rdLibrary(projectId),S.folderId,
      document.getElementById('rdqUploadStatus'));
    if (!result) return;
    if (global.State?.page==='rdq' && S.view==='library' && S.selectedProject===projectId) {
      await global.AppGo('rdq');
      const status=document.getElementById('rdqUploadStatus');
      if (status) { status.textContent=result.text; return; }
    }
    toast(result.text,result.failed?'warn':'ok');
  }
  function openProjectChat(id) {
    if (S.aiBusy) return toast('请等当前回复结束','warn');
    if (S.aiProject!==id) {
      resetChat();
      S.aiProject=id;
      S.aiSession='';
    }
    S.view='chat';
    return global.AppGo('rdq');
  }
  function confirmMaterialDelete(kind, id, rows) {
    const row=rows?.find((item)=>item.id===id);
    if (!row) return;
    modal({title:kind==='folders'?'删除空目录':'删除文件',body:'<p>'+esc(row.name)+'</p>',footer:
      UIx.act('取消','__closeModal',{},'btn')+
      ledgerButton('确认删除','rdqRemoveMaterial',{kind,id,projectId:S.selectedProject,parentId:row.parentId},'btn btn-primary')});
  }

  async function firstProjectId() {
    try {
      const r = await API.get('/qip-real-workbench/api/rdq/projects');
      S.lastProjects = r.rows || [];
      return (S.lastProjects[0] || {}).id || '';
    } catch (e) { return ''; }
  }

  function reviewForm(title, fields, submit) {
    modal({title,body:'<form id="rdqReviewForm" class="qip-business-form">'+fields+
      '<p class="qip-business-error" role="alert"></p></form>',
    footer:'<button type="submit" form="rdqReviewForm" class="btn btn-primary">保存</button>',
    onMount(panel) {
      const form = panel.querySelector('#rdqReviewForm');
      const button = panel.querySelector('[form="rdqReviewForm"]');
      form.onsubmit = async (event) => {
        event.preventDefault();
        if (button.disabled) return;
        button.disabled = true;
        try {
          await submit(UIx.readForm(form));
          closeModal();
          await global.AppGo('rdq');
        } catch (error) { form.querySelector('[role=alert]').textContent=error.message; }
        finally { button.disabled=false; }
      };
    }});
  }

  const Actions = {
    rdqView: ({view}) => { S.view=view==='chat'?'chat':'library';return global.AppGo('rdq'); },
    rdqPickProject: ({id}) => {
      if (id!==S.selectedProject) S.folderId=null;
      S.selectedProject=id;
      return global.AppGo('rdq');
    },
    rdqEditProject: ({id}) => editLedger({type:'project',id}),
    rdqPickFolder: ({id}) => { S.folderId=id;return global.AppGo('rdq'); },
    rdqAskProject: ({id}) => openProjectChat(id),
    rdqChooseFiles: () => document.getElementById('rdqFileInput')?.click(),
    rdqFolderForm: ({id}) => {
      const projectId=S.selectedProject;
      const parentId=S.folderId;
      const row=S.library?.folders.find((folder)=>folder.id===id);
      reviewForm(row?'重命名目录':'新建目录',
        '<label class="qip-business-field">目录名称'+UIx.input('name',row?.name || '',{placeholder:'例如：设计评审'})+'</label>',
        async ({name})=>{
          const {folder}=await API.post(rdLibrary(projectId)+'/folders',{id,name,parentId});
          if (S.selectedProject===projectId) S.folderId=folder.id;
        });
    },
    rdqDescribeFile: ({id}) => {
      const projectId=S.selectedProject;
      const doc=S.library?.documents.find((file)=>file.id===id);
      if (!doc) return;
      reviewForm(doc.name,
        '<label class="qip-business-field">文件说明'+UIx.input('description',doc.description,{type:'textarea'})+'</label>',
        ({description})=>API.put(rdLibrary(projectId)+'/files/'+encodeURIComponent(id),{description}));
    },
    rdqDeleteFolder: ({id}) => confirmMaterialDelete('folders',id,S.library?.folders),
    rdqDeleteFile: ({id}) => confirmMaterialDelete('files',id,S.library?.documents),
    rdqRemoveMaterial: async ({projectId,kind,id,parentId},button) => {
      button.disabled=true;
      try {
        await API.del(rdLibrary(projectId)+'/'+kind+'/'+encodeURIComponent(id));
        if (kind==='folders' && S.selectedProject===projectId && S.folderId===id) S.folderId=parentId;
        closeModal();
        await global.AppGo('rdq');
      } catch(error) { toast(error.message,'err'); }
      finally { button.disabled=false; }
    },
    rdqLedgerEdit: editLedger,
    rdqGate: async ({id,advance}) => {
      if (advance) {
        await API.post(rdBase+'/project/gate',{id,advance:true});
        return global.AppGo('rdq');
      }
      reviewForm('登记阶段门结论',
        UIx.input('gate','待评审',{type:'select',options:['待评审','需整改','通过']})+
        UIx.input('opinion','',{type:'textarea',placeholder:'评审意见与依据'}),
        fields=>API.post(rdBase+'/project/gate',{id,...fields}));
    },
    rdqIssueReview: ({id,status}) => reviewForm('复核关联设计问题',
      UIx.input('status',['整改中','验证中','已关闭'].includes(status)?status:'整改中',{type:'select',options:['整改中','验证中','已关闭']})+
      UIx.input('reviewNote','',{type:'textarea',placeholder:'填写复核结论或验证依据'}),
      fields=>API.post(rdBase+'/issue',{id,...fields,reviewed:true})),
    rdqAiReview: async (a) => {
      const id = a?.id || S.aiProject || await firstProjectId();
      if (!id) return toast('请先在「研发项目及资料」新增项目', 'warn');
      aiModal('AI 正在评审阶段门…');
      try {
        const r = await API.post('/qip-real-workbench/api/rdq/ai/review', { id });
        fillAi('阶段门评审意见', r.text, r.note, r.model, r);
      } catch (e) { aiError(e.message); }
    },
    rdqAiDraft: async (a) => {
      const pid = a?.id || S.aiProject || await firstProjectId();
      aiModal('AI 正在起草…');
      try {
        const r = await API.post('/qip-real-workbench/api/rdq/ai/draft', { kind: (a && a.kind) || 'trial', projectId: pid });
        fillAi(r.title || 'AI 起草', r.text, r.note, r.model, r);
      } catch (e) { aiError(e.message); }
    },
    rdqAiDfmea: (a) => {
      modal({
        title: 'AI 生成 DFMEA 草案', width: 'normal',
        body: `<div class="sqm-note">填写产品 / 工序名称，AI 会给出 6 条常见失效与建议措施；结果可复制到会议纪要或用小质继续改。</div>
          <label class="sqm-field" style="margin-top:8px;"><span>产品 / 工序</span>${UIx.input('subject', '', { placeholder: '例：产品甲 外壳冲压+涂装' })}</label>`,
        footer: UIx.act('生成', 'rdqAiDfmeaRun', { projectId: a?.projectId || S.aiProject }, 'btn btn-primary') + UIx.act('取消', 'rdqClose', {}, 'btn'),
      });
    },
    rdqAiDfmeaRun: async (a) => {
      const el = document.querySelector('.dm-body [data-field="subject"]');
      const subject = el ? el.value.trim() : '';
      closeModal();
      aiModal('正在生成失效模式草案…');
      try {
        const r = await API.post('/qip-real-workbench/api/rdq/ai/dfmea', { subject, projectId: (a && a.projectId) || '' });
        const rows = r.rows || [];
        const html = `<div class="sqm-warnbox">${esc(r.note || '草案已生成，请按实际修改')}</div>`
          + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>结构/工序</th><th>失效模式</th><th>原因</th><th>S/O/D</th><th>建议措施</th></tr></thead><tbody>'
          + rows.map((x) => `<tr><td>${esc(x.item)}</td><td>${esc(x.failure)}</td><td>${esc(x.cause || '')}</td><td>${x.s}×${x.o}×${x.d}</td><td>${esc(x.action || '')}</td></tr>`).join('')
          + '</tbody></table></div>';
        const box = document.getElementById('rdqAiBox');
        if (box) box.innerHTML = html;
      } catch (e) { aiError(e.message); }
    },
    rdqAiCopy: () => {
      const el = document.getElementById('rdqAiBox');
      if (el) { if (navigator.clipboard) navigator.clipboard.writeText(el.innerText); toast('已复制到剪贴板'); }
    },
    rdqAsk: (a) => {
      const input = document.getElementById('rdqInput');
      if (!input || typeof a?.q !== 'string') return;
      input.value = S.draft = a.q;
      const examples = document.getElementById('rdqExamples');
      if (examples) examples.open = false;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    },
    rdqSend: () => { const el = document.getElementById('rdqInput'); const t = el ? el.value.trim() : ''; if (t) sendChat(t); },
    rdqNewChat: () => { if (!S.aiBusy) { resetChat(); return global.AppGo('rdq'); } },
    rdqHistory: () => {
      if (S.aiBusy) return toast('请先结束当前回复','warn');
      return global.AssistantHistory.open(historyScope(),(row) => { loadHistory(row);return global.AppGo('rdq'); },
        (id) => { if (id===S.aiSession) {resetChat();return global.AppGo('rdq');} });
    },
    rdqStop: () => { S.aiCtrl?.abort(); },
    rdqDecision: ({ i, id, approved }) => UIx.decideChatConfirmation(S.aiMsgs[i], id, approved, paintChat),
    rdqResume: ({ i }) => {
      const message = S.aiMsgs[i];
      if (message?.answerId) return deliverChat(message, (options) => API.resumeAnswer(message, options));
    },
    rdqClose: () => closeModal(),
  };

  function aiModal(loading) {
    modal({
      title: '🤖 研发AI助手', width: 'wide',
      body: `<div id="rdqAiBox" style="font-size:13.5px;line-height:1.9;">${esc(loading)}</div>`,
      footer: UIx.act('复制全文', 'rdqAiCopy', {}, 'btn') + UIx.act('关闭', 'rdqClose', {}, 'btn'),
    });
  }
  function fillAi(title, text, note, model, result) {
    const box = document.getElementById('rdqAiBox');
    if (!box) return;
    box.innerHTML = (note ? `<div class="sqm-warnbox">${esc(note)}</div>` : '')
      + `<div class="sqm-ai-hd">${esc(title)}${model ? ' · ' + esc(model) : ''}</div>`
      + `<pre id="rdqAiText" class="sqm-pre">${esc(text || '')}</pre>`;
    UIx.attachDraftContinuation(box, result);
  }
  function aiError(msg) {
    const box = document.getElementById('rdqAiBox');
    if (box) box.innerHTML = `<div class="sqm-warnbox">出错了：${esc(msg)}</div>`;
  }

  async function sendChat(text) {
    if (!text || S.aiBusy) return;
    if (!S.aiEditable) resetChat();
    const history = S.aiMsgs.filter((message) => message.text && message.state !== 'incomplete').slice(-8)
      .map((message) => ({ role: message.role === 'user' ? 'user' : 'assistant', content: message.text }));
    const message = { role: 'ai', text: '', pending: [] };
    S.aiMsgs.push({ role: 'user', text }, message);
    S.draft = '';
    const input = document.getElementById('rdqInput');
    if (input) { input.value = ''; input.focus(); }
    await deliverChat(message, (options) => API.answer('/qip-real-workbench/api/chat/stream', { ...historyScope(),text,sessionId:S.aiSession,history }, message, options));
  }

  async function deliverChat(message, run) {
    if (S.aiBusy) return;
    S.aiBusy = true;
    const controller = new AbortController();
    S.aiCtrl = controller;
    try {
      await run({
        signal: controller.signal, render: paintChat,
        onAction: (event) => message.pending.push(event),
      });
    } finally {
      S.aiBusy = false;
      S.aiCtrl = null;
      paintChat();
    }
  }

  function attach() {
    const A = global.Actions || (global.Actions = {});
    Object.assign(A, Actions);
  }
  attach();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  setTimeout(attach, 0);
  global.RdqApi = { Actions, S, attach };
})(window);
