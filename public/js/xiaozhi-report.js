(function (global) {
  'use strict';
  const { esc, toast } = UI;
  const api = '/qip-real-workbench/api';

  function intent(text) {
    if (/^(?:请问|怎么|如何|想知道|我(?:上报|申报)的)|(?:进度|查(?:看|询)|(?:上报|申报)记录|先别|不要|不用|不需要|取消申报|别提交)/.test(text)) return false;
    return /^(?:我要)?(?:(?:上报|申报)(?:异常|质量问题)?|报(?:个|一条)异常|提交异常)[\s。！!]*$/.test(text) ||
      /(?:帮我|请你?|麻烦|我要|我想|给我|替我).{0,16}(?:上报|申报|报一下|报个异常|登记异常|提交(?:这(?:个|条|起))?(?:异常|质量问题))/.test(text) ||
      /(?:把|将).{0,60}(?:上报|申报|报给主管|登记成事项|提交给主管)/.test(text) ||
      /^(?:上报|申报|报异常|登记异常|提交异常)[\s：:，,]/.test(text);
  }

  function fields(text, history, naming, actor) {
    const earlier = /刚才|上面|这[个条起]|那[个条起]/.test(text)
      ? history.findLast(({role,text})=>role==='user' && !!text && !intent(text))?.text : '';
    const narrative = text.replace(/^(?:(?:请你?|麻烦|我要|我想|帮我|替我|给我)\s*)*(?:把|将)?(?:(?:上报|申报|提交)(?:异常|质量问题)?|报一下|报个异常|登记异常)[，,:：\s]*/,'')
      .replace(/(?:请|帮我|麻烦)?(?:(?:上报|申报)(?:给主管)?|登记成事项|提交给主管)[。！!\s]*$/,'').trim();
    const concrete = narrative && !/^(?:上报|申报|我要|请|刚才|上面|这|那|异常|质量问题|照片|帮我|情况|一下|工单|登记|给主管|把|的|问题|[\s，。！？])+$/.test(narrative);
    const description = [earlier,concrete?narrative:''].filter(Boolean).join('\n').slice(0,4000);
    const products = (naming.products || []).filter((name)=>name && description.includes(name));
    const workshops = (naming.workshops || []).filter((name)=>name && description.includes(name));
    const label = (name) => description.match(new RegExp('(?:^|[，,。；;\\n\\s])(?:'+name+')\\s*[:：]\\s*([^，,。；;\\n]{1,80})'))?.[1]?.trim() || '';
    const initial = {};
    if (description) {
      initial.title=description.split(/[。！？；;\n]/)[0].slice(0,100);
      initial.description=description;
    }
    if (products.length===1) initial.model=products[0];
    else if (!products.length && actor?.product && (naming.products || []).includes(actor.product)) initial.model=actor.product;
    if (!actor?.workshop && workshops.length===1) initial.workshop=workshops[0];
    if (label('工位|工序')) initial.station=label('工位|工序');
    if (label('批次|批号')) initial.batch=label('批次|批号');
    return initial;
  }

  function create({input,photoButton,photoInput,reportButton,tray,onAnswer}) {
    const outbox=global.EmployeeOutbox;
    let draft, changing=false, reading=false, syncToken=0;
    let previews=[];
    const employee = () => global.Workbench?.employee();
    const canAttach = () => global.Workbench?.ready();

    function render() {
      previews.forEach((url)=>URL.revokeObjectURL(url));
      previews=[];
      const files=draft?.files || [];
      tray.hidden=!canAttach() || !(files.length || (employee() && (draft?.queued || draft?.payload?.title)));
      if (tray.hidden) { tray.replaceChildren(); return; }
      tray.innerHTML='<p>'+esc(draft?.queued ?
        (draft.issueId?'事项 '+draft.issueId+' 已登记，可继续补传。':'上次未收到上报回执，可继续提交。') :
        (files.length?files.length+(employee()?' 张待上报照片，确认后随事项提交。':' 张照片，可选择识图。'):'有一份异常草稿，可继续填写。'))+'</p>'+
        (files.length ? '<div class="xz-photo-strip">'+files.map((file,index)=>{
          const url=URL.createObjectURL(file);
          previews.push(url);
          return '<div class="xz-photo"><button type="button" data-xz-photo-view="'+index+'" title="预览照片" aria-label="预览 '+esc(file.name)+'"><img src="'+url+'" alt=""></button>'+
            (draft.queued?'':'<button type="button" class="xz-photo-remove" data-xz-photo-remove="'+index+'" aria-label="移除 '+esc(file.name)+'" title="移除照片">×</button>')+'</div>';
        }).join('')+'</div>' : '')+
        (files.length && !draft.queued ? '<button class="btn btn-sm" type="button" data-xz-observe '+(reading?'disabled':'')+
          ' title="识图会将所选照片发给已获授权的模型">'+(reading?'正在识图…':'识图')+
          '</button><small class="xz-photo-policy">识图会将照片发给已获授权的模型。</small>' : '');
    }
    async function sync() {
      if (!canAttach()) return;
      const token=++syncToken;
      try {
        const current=await outbox.chatDraft();
        if (syncToken!==token) return;
        draft=current;
        render();
      } catch { /* The picker reports a storage failure if the user tries to stage a photo. */ }
    }
    async function update(action) {
      if (changing || !canAttach()) return;
      changing=true;
      try { draft=await outbox.updateChatPhotos(action); ++syncToken; render(); }
      catch(error) { toast(error.message || '照片暂时无法保存','err'); }
      finally { changing=false; }
    }
    async function stage(files) {
      if (!files.length) return;
      if (files.some((file)=>!/\.(?:png|jpe?g)$/i.test(file.name))) return toast('请选择 PNG 或 JPG 照片','warn');
      await update((previous)=>previous.concat(files.filter((file)=>!previous.some((f)=>
        f.name===file.name && f.size===file.size && f.lastModified===file.lastModified))));
    }
    async function begin(text='',history=[],extra={}) {
      if (!employee()) return;
      await global.Actions.newIssue({fromChat:true,initial:{...fields(text,history,global.State.bootstrap?.naming || {},global.Signing.state.actor),...extra}});
    }
    async function observe(file, question=input.value.trim()) {
      if (reading || changing) return;
      if (file.size>5*1024*1024) return toast('识图支持 5 MB 以内的照片，原图仍可随事项上报','warn');
      reading=true;
      render();
      try {
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(String(reader.result).split(',')[1]);
          reader.onerror=()=>reject(reader.error);
          reader.readAsDataURL(file);
        });
        const result=await API.post(api+'/workbench/photo-observation',{name:file.name,data,question},AbortSignal.timeout(55000));
        onAnswer(result.text);
      } catch(error) { toast(error.message || '识图失败，照片仍可随事项上报','err',7000); }
      finally { reading=false; render(); }
    }
    photoButton.addEventListener('click',()=>photoInput.click());
    photoInput.addEventListener('change',()=>{
      const files=[...photoInput.files];
      photoInput.value='';
      void stage(files);
    });
    input.addEventListener('paste',(event)=>{
      const images=[...(event.clipboardData?.files || [])].filter((file)=>/^image\/(?:png|jpeg)$/.test(file.type));
      if (images.length && canAttach()) { event.preventDefault(); void stage(images); }
    });
    reportButton.addEventListener('click',()=>begin(input.value.trim()).catch((error)=>toast(error.message,'err')));
    tray.addEventListener('click',(event)=>{
      const remove=event.target.closest('[data-xz-photo-remove]');
      if (remove) return update((files)=>files.filter((_,index)=>index!==Number(remove.dataset.xzPhotoRemove)));
      const view=event.target.closest('[data-xz-photo-view]');
      if (view) {
        const file=draft.files[Number(view.dataset.xzPhotoView)];
        const url=URL.createObjectURL(file);
        UI.modal({width:'narrow',title:esc(file.name),body:'<img class="xz-photo-large" src="'+url+'" alt="'+esc(file.name)+'">',
          footer:draft.queued?'':'<button id="xzObserveSelected" class="btn" type="button">识图</button>',
          onMount:(dialog)=>dialog.querySelector('#xzObserveSelected')?.addEventListener('click',()=>{
            UI.closeModal(); void observe(file);
          }),onClose:()=>URL.revokeObjectURL(url)});
      }
      if (event.target.closest('[data-xz-observe]') && draft?.files[0]) void observe(draft.files[0]);
    });
    return {sync,begin,inspectIfAsked(question) {
      if (!draft?.files.length || draft.queued || /进度|回执|上报记录|补传|提交成功|上传成功/.test(question) ||
          !/(?:照片|图片|这张图|图上|图里)/.test(question)) return false;
      void observe(draft.files[0],question);
      return true;
    },updateControls(busy) {
      photoButton.hidden=!canAttach();
      reportButton.hidden=!employee();
      photoButton.disabled=busy || !canAttach();
      reportButton.disabled=busy || !employee();
    }};
  }
  global.XiaozhiIssue={create,intent};
})(window);
