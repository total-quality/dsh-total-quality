(function(w){
  'use strict';
  const {esc,modal,toast,readForm}=UI;
  const spark='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M10 3c1.6 6.6 2.4 7.4 9 9-6.6 1.6-7.4 2.4-9 9-1.6-6.6-2.4-7.4-9-9 6.6-1.6 7.4-2.4 9-9Z"/><path d="M19 1v7M15.5 4.5h7"/></svg>';
  const examples=[
    ['夜班巡检','昨晚二车间夜班巡检，注塑门板 A 面靠近浇口有缩水。800 件里挑出 60 件，已隔离这 60 件。'],
    ['客户退货','客户退回 3 台门锁，装配后锁舌不能复位。批次 LK-1208，客户要求排查同批产品。'],
    ['装配异常','三车间装配，充电口盖与车身间隙偏大，抽检 50 件发现 4 件，已暂停装配。']
  ];
  const opts=items=>[...new Set(items.filter(Boolean))].map(x=>'<option value="'+esc(x)+'"></option>').join('');
  const input=(key,label,hint='',attrs='')=>'<label><b>'+label+'</b><input data-field="'+key+'" maxlength="120" placeholder="'+esc(hint)+'" '+attrs+'></label>';
  const area=(key,label,hint,max,rows)=>'<label class="ri-full"><b>'+label+'</b><textarea rows="'+rows+'" maxlength="'+max+'" data-field="'+key+'" placeholder="'+esc(hint)+'"></textarea></label>';
  const notes=(msg)=>'<div class="ri-note">'+spark+'<div>'+msg+'</div></div>';
  function form(products,shops,owners){
    return '<div class="ri-fields">'+area('title','问题简述 <em>必填</em>','用一句话说明问题',200,2)+
      input('model','产品','输入或选择产品','list="ri-products"')+input('workshop','车间','输入或选择车间','list="ri-shops"')+
      input('station','工位','如注塑机 4 号')+input('batch','批次','如 PB-006')+
      input('quantity','不良数量','未知可留空','type="number" min="0" max="999999999" step="1"')+
      input('total','涉及总数','样本或批次总数','type="number" min="0" max="999999999" step="1"')+
      '<fieldset class="ri-full"><legend>等级</legend><div class="ri-risk">'+
      ['A 级 · 安全 / 已流出','B 级 · 批量风险','C 级 · 个案'].map((label,i)=>'<label><input type="radio" name="ri-risk" value="'+'ABC'[i]+'"><span>'+label+'</span></label>').join('')+
      '</div><input type="hidden" data-field="severity" value="B"></fieldset>'+
      area('description','详细描述','保留现象、现场数据和待核实的信息',3600,3)+
      area('criterion','判定基准','如划痕深度大于 0.15 mm',500,2)+
      area('containment','现场已经做了什么','如已隔离、全检或停线，尚未处理可留空',500,2)+
      input('source','来源','如客户反馈','list="ri-sources"')+input('owner','责任人','可留空，稍后指派','list="ri-owners"')+
      '<label><b>发生时间（北京时间）</b><input data-field="occurredAt" type="datetime-local" aria-describedby="ri-time-note"><small id="ri-time-note"></small></label>'+
      '<datalist id="ri-products">'+opts(products)+'</datalist><datalist id="ri-shops">'+opts(shops)+'</datalist><datalist id="ri-owners">'+opts(owners)+'</datalist>'+
      '<datalist id="ri-sources">'+opts(['现场','客户反馈','检验','来料','MES','AI 质检','市场'])+'</datalist></div>';
  }
  function open({products,shops}){
    const controller=new AbortController();
    const owners=[];
    let release;
    const root=modal({title:'报一件事',width:'ri-drawer',
      body:'<section class="ri-first">'+notes('<strong>直接说说发生了什么</strong><p>粘贴客户原话或上传文件、图片。小质会提取信息、建议等级并查找相似事项。</p>')+
        '<label class="ri-main"><b>发生了什么</b><small>时间、产品、车间、现象、数量，知道多少写多少</small>'+
        '<textarea id="ri-text" maxlength="8000" rows="6" placeholder="例如，夜班巡检发现门板 A 面有缩水，800 件里挑出 60 件，已隔离。"></textarea></label>'+
        '<div class="ri-examples"><small>试试示例</small>'+examples.map(([name,text],i)=>'<button type="button" title="'+esc(text)+'" data-example="'+i+'">'+name+'</button>').join('')+'</div></section>'+
        '<section class="ri-review" hidden><div class="ri-summary"></div>'+form(products,shops,owners)+'</section>'+
        w.IssuePhotos.picker()+
        '<section class="ri-first"><div class="ri-hint">点击整理后，资料将按系统的模型权限处理。确认登记前不会建单。</div></section>'+
        '<div class="ri-error" role="status" aria-live="polite"></div>',
      footer:'<div class="ri-first ri-buttons"><button type="button" class="btn btn-primary" id="ri-analyze">'+spark+'让小质整理</button><button type="button" class="btn" id="ri-manual">我自己填表</button>'+
        '<button type="button" class="ri-import" data-act="importFile" data-args=\'{"target":"issues"}\'>批量导入问题</button></div>'+
        '<div class="ri-review ri-buttons" hidden><button type="button" class="btn btn-primary" data-act="issueCreate">确认登记</button><button type="button" class="btn" id="ri-back">上一步</button></div>',
      onClose:()=>{controller.abort();release?.()}});
    root.classList.add('ri-overlay');
    const $=s=>root.querySelector(s), panel=$('.dm-panel'), text=$('#ri-text'),btn=$('#ri-analyze'),error=$('.ri-error');
    $('[data-field=source]').maxLength=60;
    panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','报一件事');
    panel.dataset.request=crypto.randomUUID();
    release=w.IssuePhotos.mount(root);
    API.get('/qip-real-workbench/api/members',{limit:500},controller.signal).then(({rows})=>{
      if(root.isConnected)$('#ri-owners').innerHTML=opts(rows.map(person=>person.name));
    }).catch(()=>{ /* 仍可手填责任人 */ });
    const close=$('.dm-close');
    close.setAttribute('role','button');close.tabIndex=0;close.setAttribute('aria-label','关闭');
    close.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();close.click()}};
    const time=$('[data-field=occurredAt]'),timeNote=$('#ri-time-note');
    time.addEventListener('input',()=>{
      time.dataset.source='edited';
      timeNote.textContent=time.value?'已手动修改':'已手动清空';
    });
    const severity=$('[data-field=severity]');
    const risk=()=>{for(const r of root.querySelectorAll('[name=ri-risk]'))r.checked=r.value===severity.value};
    root.addEventListener('change',e=>{if(e.target.name==='ri-risk')severity.value=e.target.value});
    const show=(review)=>{
      root.querySelectorAll('.ri-first').forEach(el=>el.hidden=review);
      root.querySelectorAll('.ri-review').forEach(el=>el.hidden=!review);
      error.textContent='';$('.dm-body').scrollTop=0;
      (review?$('[data-field=title]'):text).focus({preventScroll:true});
    };
    let lastInput,reviewed=false,dirty=false;
    $('.ri-fields').addEventListener('input',()=>{dirty=true});
    function present(r){
      const info=r.ai?'小质已整理好，请核对后登记':r.manual?'自己填写问题单':'已按原文整理，请核对后登记';
      $('.ri-summary').innerHTML=notes('<strong>'+info+'</strong><p>可修改下方内容，未知的信息可以留空。</p>')+
        (r.warnings||[]).map(x=>'<p class="ri-warning">'+esc(x)+'</p>').join('')+
        (r.matches?.length?'<details class="ri-similar"><summary>发现 '+r.matches.length+' 条相似事项，展开核对</summary>'+
          r.matches.map(x=>'<p>'+esc(x.编号)+'　'+esc(x.问题)+' · '+esc(x.状态)+'</p>').join('')+'</details>':'');
      for(const el of root.querySelectorAll('[data-field]'))el.value=r.fields[el.dataset.field]??'';
      time.dataset.source=r.manual?'manual':r.occurrenceSource;
      timeNote.textContent=({file:'取自文件，请核对',image:'取自图片，请核对',
        request:'已填入点击「让小质整理」的时间',manual:'未修改时以确认登记的时间为准'})[time.dataset.source]||'';
      risk();reviewed=true;dirty=false;show(true);
    }
    const key=()=>JSON.stringify([text.value,w.IssuePhotos.names(panel)]);
    for(const b of root.querySelectorAll('[data-example]'))b.onclick=()=>{
      if(!text.value.trim()||confirm('用示例替换当前描述？'))text.value=examples[b.dataset.example][1];
      text.focus();
    };
    $('#ri-manual').onclick=()=>{
      if(reviewed)return show(true);
      const t=text.value.trim();
      present({manual:true,fields:{occurredAt:UI.dt(Date.now()).replace(' ','T'),title:t.split(/[。\n]/)[0].slice(0,100),description:t.slice(0,3600),severity:'B',source:'现场'}});
    };
    $('#ri-back').onclick=()=>{show(false);$('#ri-manual').textContent='继续填表'};
    btn.onclick=async()=>{
      if(btn.disabled)return;
      if(!text.value.trim()&&!w.IssuePhotos.names(panel).length){error.textContent='写一句话，或添加客户文件、现场图片。';text.focus();return}
      const input=key();
      if(reviewed&&input===lastInput)return show(true);
      if(dirty&&!confirm('重新整理将替换刚才手动修改的内容，继续吗？'))return;
      // Capture before reading attachments or waiting for the model.
      const requestedAt=new Date().toISOString();
      const old=btn.innerHTML;
      btn.disabled=true;btn.textContent='正在整理…';error.textContent='';$('.dm-body').inert=true;
      $('#ri-manual').disabled=$('.ri-import').disabled=true;
      try{
        const payload=await w.IssuePhotos.analysis(panel);
        const r=await API.post('/qip-real-workbench/api/issues/draft',{text:text.value,requestedAt,...payload},controller.signal);
        if(!root.isConnected)return;
        $('.dm-body').inert=false;lastInput=input;present(r);
      }catch(e){
        error.textContent=e.message||'整理失败，原文与附件已保留。';
        error.scrollIntoView({block:'nearest'});
      }finally{btn.innerHTML=old;btn.disabled=$('.dm-body').inert=$('#ri-manual').disabled=$('.ri-import').disabled=false}
    };
    show(false);
  }
  function read(panel){
    const body=readForm(panel);
    if(panel.querySelector('[data-field=occurredAt]').dataset.source==='manual'){
      body.occurredAt=UI.dt(Date.now()).replace(' ','T');
    }
    for(const el of panel.querySelectorAll('[data-field]')){
      if(!el.reportValidity())return;
      if(typeof body[el.dataset.field]==='string')body[el.dataset.field]=body[el.dataset.field].trim();
    }
    if(!body.title){toast('请填写问题简述','warn');panel.querySelector('[data-field=title]').focus();return}
    if(body.quantity!=null&&body.total!=null&&body.quantity>body.total){
      toast('不良数量不能大于涉及总数','warn');panel.querySelector('[data-field=quantity]').focus();return;
    }
    return body;
  }
  w.ReportIntake={open,read};
})(window);
