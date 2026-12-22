(function(w){
  'use strict';
  const {esc,toast}=UI;
  const base='/qip-real-workbench/api/issues/';
  const drafts=new WeakMap();
  const photoName=name=>/\.(png|jpe?g)$/i.test(name);
  const tile=(photo,i,editing)=>'<div class="ip-tile">'+
    '<button type="button" class="ip-thumb" aria-label="放大查看 '+esc(photo.name)+'" title="'+esc(photo.name)+'">'+
      '<img loading="lazy" decoding="async" src="'+esc(photo.url)+'" alt="'+esc(photo.name)+'"></button>'+
    (editing?'<button type="button" class="ip-remove" data-index="'+i+'" aria-label="移除 '+esc(photo.name)+'" title="移除图片">×</button>':'')+
    '</div>';
  function gallery(photos){
    if(!photos.length)return '';
    return '<section class="ip-gallery"><b>现场图片 <span>'+photos.length+' 张</span></b><div class="ip-grid">'+
      photos.map((p,i)=>tile(p,i,false)).join('')+'</div></section>';
  }
  function local(issue){
    const files=(issue.photos||[]).map(p=>({name:p.name,url:base+encodeURIComponent(issue.id)+'/photos/'+encodeURIComponent(p.id)}));
    const docs=files.filter(p=>!photoName(p.name));
    return gallery(files.filter(p=>photoName(p.name)))+(docs.length?'<section class="ip-gallery"><b>问题附件</b><div class="ri-download">'+
      docs.map(f=>'<a href="'+esc(f.url)+'" download="'+esc(f.name)+'">'+esc(f.name)+' ↓</a>').join('')+'</div></section>':'');
  }
  function picker(){
    return '<section class="ip-picker"><input type="file" id="ip-files" multiple hidden accept=".jpg,.jpeg,.png,.pdf,.docx,.xlsx,.pptx,.csv,.txt,.md" aria-label="选择文件或图片">'+
      '<div class="ip-line"><button type="button" class="btn ip-add"><span aria-hidden="true">＋</span> 添加文件或图片</button>'+
      '<span class="ip-count">0 / 20</span></div><div class="ip-grid"></div>'+
      '<div class="ip-meta">支持 Word、Excel、PPT（新版格式）、PDF、CSV、TXT、MD、JPG、PNG，单份不超过 10 MB。也可直接粘贴截图。</div>'+
      '<div class="ip-notice" role="status"></div></section>';
  }
  function mount(overlay,actor){
    const panel=overlay.querySelector('.dm-panel'),input=panel.querySelector('#ip-files');
    const grid=panel.querySelector('.ip-grid'),btn=panel.querySelector('.ip-add');
    const selected=[];
    drafts.set(panel,selected);
    overlay.addEventListener('click',e=>{
      if(panel.dataset.submitting && e.target===overlay)e.stopImmediatePropagation();
    },true);
    function render(){
      grid.innerHTML=selected.map((item,i)=>item.url?tile(item,i,true):
        '<div class="ri-doc"><span>'+esc(item.name)+'</span><button type="button" class="ip-remove" data-index="'+i+'" aria-label="移除 '+esc(item.name)+'">×</button></div>').join('');
      panel.querySelector('.ip-count').textContent=selected.length+' / 20';
      btn.disabled=selected.length>=20;
      panel.querySelector('.ip-notice').textContent=!selected.length?'':'确认登记后，附件保存在本机。';
    }
    function add(files){
      if(panel.dataset.submitting||panel.querySelector('.dm-body').inert)return;
      const warnings=new Set();
      for(const file of files){
        if(selected.length>=20){warnings.add('每条事项最多 20 份附件');break}
        if(!/\.(png|jpe?g|docx|xlsx|pptx|pdf|txt|csv|md)$/i.test(file.name)||file.name.length>150||!file.size||file.size>10*1024*1024){
          warnings.add('未添加「'+file.name+'」，请检查格式、大小和文件名');continue;
        }
        if(selected.some(p=>p.name===file.name && p.file.size===file.size && p.file.lastModified===file.lastModified)){
          warnings.add('已跳过重复附件');continue;
        }
        selected.push({file,name:file.name,key:crypto.randomUUID(),url:photoName(file.name)?URL.createObjectURL(file):null});
      }
      render();
      if(warnings.size)toast([...warnings].join('，'),'warn');
    }
    btn.onclick=()=>input.click();
    input.onchange=()=>{add(input.files);input.value=''};
    overlay.addEventListener('paste',e=>{
      if(e.clipboardData?.files.length){e.preventDefault();add(e.clipboardData.files)}
    });
    grid.onclick=e=>{
      const b=e.target.closest('.ip-remove');
      if(!b||panel.dataset.submitting)return;
      const [removed]=selected.splice(Number(b.dataset.index),1);
      if(removed.url)URL.revokeObjectURL(removed.url);
      render();
    };

    return ()=>{
      for(const item of selected)if(item.url)URL.revokeObjectURL(item.url);
      drafts.delete(panel);
    };
  }
  const names=panel=>(drafts.get(panel)||[]).map(item=>item.key);
  function encode(item){
    return new Promise((resolve,reject)=>{
      const fr=new FileReader();
      fr.onload=()=>resolve(fr.result.split(',')[1]);
      fr.onerror=()=>reject(Error('无法读取「'+item.name+'」'));
      fr.readAsDataURL(item.file);
    });
  }
  async function decode(item){
    const img=new Image();
    img.src=item.url;
    try{await img.decode();return img}catch{throw Error('图片无法打开，请移除或更换「'+item.name+'」')}
  }
  async function analysis(panel){
    const items=drafts.get(panel)||[],docs=items.filter(item=>!item.url);
    if(items.length-docs.length>4||docs.length>10||docs.reduce((s,d)=>s+d.file.size,0)>10*1024*1024)
      throw Error('一次最多整理 4 张图片和 10 份文档，文档合计不超过 10 MB。可在核对时补加附件。');
    const images=[],files=[];
    for(const item of items){
      if(!item.url){files.push({name:item.name,data:await encode(item)});continue}
      const img=await decode(item);
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      let scale=Math.min(1,1800/Math.max(img.naturalWidth,img.naturalHeight)),data;
      do{
        canvas.width=Math.max(1,Math.floor(img.naturalWidth*scale));
        canvas.height=Math.max(1,Math.floor(img.naturalHeight*scale));
        ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        data=canvas.toDataURL('image/jpeg',.86);
        scale*=.78;
      }while(data.length>2048*1024);
      images.push(data);
    }
    return {images,files};
  }
  async function prepare(panel,as){
    const files=drafts.get(panel);
    if(!files?.length)return {};
    const btn=panel.querySelector('[data-act=issueCreate]');
    const seen=new Set();
    for(const [i,item] of files.entries()){
      if(!item.hash){
        const value=await crypto.subtle.digest('SHA-256',await item.file.arrayBuffer());
        item.hash=new Uint8Array(value).join(',');
      }
      if(seen.has(item.hash))throw Error('「'+item.name+'」与前面的附件相同，请移除重复附件');
      seen.add(item.hash);
      if(item.id)continue;
      btn.textContent='保存附件 '+(i+1)+' / '+files.length;
      if(item.url){
        await decode(item);
        const res=await fetch(base+'photos/'+panel.dataset.request,{method:'POST',body:item.file});
        const data=await res.json();
        if(!res.ok || !data.id)throw Error(data.error || '图片保存失败，请重试');
        item.id=data.id;
      }else{
        const result=await API.post(base+'documents/'+panel.dataset.request,{name:item.name,data:await encode(item)});
        item.id=result.id;
      }
    }
    btn.textContent='正在保存…';
    return {photos:files.map(({id,name})=>({id,name}))};
  }

  function open(button){
    const items=[...button.closest('.ip-grid').querySelectorAll('.ip-thumb')];
    let index=items.indexOf(button);
    const box=document.createElement('dialog');
    box.className='ip-view';
    box.setAttribute('aria-label','现场图片预览');
    box.innerHTML='<div class="ip-top"><span aria-live="polite"></span><button type="button" class="ip-close" aria-label="关闭预览">×</button></div>'+
      '<div class="ip-stage"><img alt=""><span role="status"></span></div>'+
      '<div class="ip-bottom"><button type="button" aria-label="上一张">‹</button><span></span><button type="button" aria-label="下一张">›</button></div>';
    const img=box.querySelector('img'),msg=box.querySelector('.ip-stage span');
    const [prev,next]=box.querySelectorAll('.ip-bottom button');
    function show(delta){
      index=(index+delta+items.length)%items.length;
      const src=items[index].querySelector('img');
      box.querySelector('.ip-top span').textContent=src.alt;
      box.querySelector('.ip-bottom span').textContent=(index+1)+' / '+items.length;
      img.hidden=true;msg.textContent='加载中…';
      img.onload=()=>{img.hidden=false;msg.textContent='';};
      img.onerror=()=>{msg.textContent='图片暂时无法加载，请检查连接后重试。';};
      img.alt=src.alt;img.src=src.src;
    }
    box.querySelector('.ip-close').onclick=()=>box.close();
    box.onclick=e=>{if(e.target===box || e.target.classList.contains('ip-stage'))box.close();};
    prev.onclick=()=>show(-1);next.onclick=()=>show(1);
    prev.hidden=next.hidden=items.length===1;
    box.onkeydown=e=>{
      e.stopPropagation();
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        e.preventDefault();show(e.key==='ArrowRight'?1:-1);
      }
    };
    box.onclose=()=>{box.remove();if(button.isConnected)button.focus({preventScroll:true});};
    document.body.append(box);box.showModal();show(0);
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest('.ip-thumb');
    if(button)open(button);
  });
  document.addEventListener('error',e=>{
    const thumb=e.target.closest?.('.ip-thumb');
    if(thumb){thumb.classList.add('ip-failed');thumb.title='图片加载失败，点击重试';}
  },true);
  w.IssuePhotos={gallery,photoName,local,picker,mount,prepare,names,analysis};
})(window);
