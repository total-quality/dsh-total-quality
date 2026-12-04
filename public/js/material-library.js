
/* Directory and file panes shared by supplier and R&D project libraries. */
(function (global) {
  'use strict';
  const {esc} = global.UI;
  function button(label, action, args = {}, cls = 'btn', attrs = '') {
    return '<button type="button" class="'+cls+'" data-act="'+action+'" data-args="'+esc(JSON.stringify(args))+'"'+attrs+'>'+esc(label)+'</button>';
  }

  function directoryRow(item, selected, pick, edit, remove, label) {
    const args = {id:item.id};
    const row = button(item.name,pick,args,'sqm-lib-item',
      ' title="'+esc(item.name)+'" aria-pressed="'+selected+'"');
    const controls = selected && (edit || remove) ? '<div class="sqm-directory-actions">'+
      (edit ? button('✎',edit,args,'sqm-directory-action',' aria-label="'+esc(label.edit)+'" title="'+esc(label.edit)+'"') : '')+
      (remove ? button('×',remove,args,'sqm-directory-action sqm-directory-delete',' aria-label="'+esc(label.remove)+'" title="'+esc(label.remove)+'"') : '')+
      '</div>' : '';
    return '<div class="sqm-directory-row'+(selected?' on':'')+'">'+row+controls+'</div>';
  }

  function selectedFolder(data, folderId) {
    return folderId === '' || data.folders.some(({id})=>id === folderId) ? folderId : data.defaultFolderId || '';
  }

  function fileSize(bytes) {
    return bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MB' : Math.max(1, Math.ceil(bytes / 1024)) + ' KB';
  }

  function panes(data, {prefix, path, folderId, ownerName, fileLabel, ask}) {
    const folders = new Map(data.folders.map((folder)=>[folder.id,folder]));
    const children = new Map();
    for (const folder of data.folders) {
      if (!children.has(folder.parentId)) children.set(folder.parentId,[]);
      children.get(folder.parentId).push(folder);
    }
    const trail = [];
    for (let f=folders.get(folderId); f; f=folders.get(f.parentId)) trail.unshift(f);
    const expanded = new Set(trail.map(({id})=>id));
    const renderTree = (id) => (children.get(id) || []).map((folder)=>{
      const fixed = folder.id === data.defaultFolderId;
      const row = directoryRow(folder, folder.id === folderId, prefix+'PickFolder',
        fixed ? '' : prefix+'FolderForm', fixed ? '' : prefix+'DeleteFolder',
        {edit:'重命名目录',remove:'删除目录'});
      const nested = expanded.has(folder.id) ? renderTree(folder.id) : '';
      return '<li>'+row+(nested ? '<ul class="sqm-folder-children">'+nested+'</ul>' : '')+'</li>';
    }).join('');
    const documents = data.documents.filter((doc)=>doc.folderId === folderId);
    const indexedCount = documents.filter((doc)=>doc.indexStatus !== 'metadata' || doc.description).length;
    const fileList = documents.map((doc)=>{
      const status = doc.indexStatus === 'indexed' ? '正文可检索' : doc.indexStatus === 'partial' ? '前段正文可检索'
        : doc.description ? '文件名与说明可检索' : '仅文件名可检索';
      return `<li class="sqm-file-row"><div><b>${esc(doc.name)}</b><small>${esc(global.UI.day(doc.createdAt))} · ${fileSize(doc.size)} · ${status}</small></div>
        <div class="sqm-lib-actions"><a class="btn" href="${esc(path+'/files/'+encodeURIComponent(doc.id))}" download>下载</a>
        ${button(doc.description?'编辑说明':'添加说明',prefix+'DescribeFile',{id:doc.id})}
        ${button('删除',prefix+'DeleteFile',{id:doc.id})}</div></li>`;
    }).join('') || '<li class="sqm-empty">当前目录还没有文件，可以直接上传。</li>';
    const breadcrumb = [{id:'',name:'全部目录'},...trail].map(({id,name})=>
      button(name,prefix+'PickFolder',{id},'sqm-folder-link')).join('<span aria-hidden="true">/</span>');
    return `<section class="sqm-lib-pane" aria-label="资料目录">
      <header><b>资料目录</b>${button(folderId?'新建子目录':'新建目录',prefix+'FolderForm')}</header>
      <nav class="sqm-breadcrumb" aria-label="目录路径">${breadcrumb}</nav>
      <ul class="sqm-lib-list" id="${prefix}Folders">${renderTree('') || '<li class="sqm-empty">没有子目录</li>'}</ul>
    </section>
    <section class="sqm-lib-pane" aria-label="${esc(fileLabel)}">
      <header><div><b>${esc(ownerName)}</b><small>${esc(trail.at(-1)?.name || '根目录')} · ${documents.length} 份文件 · ${indexedCount} 份有可检索内容</small></div>
        <div class="sqm-lib-actions">${ask}${button('上传文件',prefix+'ChooseFiles',{},'btn btn-primary')}</div></header>
      <input type="file" id="${prefix}FileInput" multiple hidden>
      <p id="${prefix}UploadStatus" class="sqm-upload-status" role="status"></p>
      <ul class="sqm-lib-list">${fileList}</ul>
    </section>`;
  }

  async function upload(picker, path, folder, status) {
    const files = Array.from(picker.files || []);
    if (!files.length) return null;
    let saved = 0, duplicates = 0, metadataOnly = 0;
    const errors = [];
    for (const [index,file] of files.entries()) {
      if (status) status.textContent = '上传 '+(index+1)+' / '+files.length+' · '+file.name;
      try {
        if (file.size > 48 * 1024 ** 2) throw Error('超过 48 MB');
        const query = new URLSearchParams({folder,name:file.name});
        const response = await fetch(path+'/files?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});
        const result = await response.json();
        if (!response.ok || !result.ok) throw Error(result.error || '上传失败');
        if (result.duplicate) duplicates++;
        else {
          saved++;
          if (result.document.indexStatus === 'metadata') metadataOnly++;
        }
      } catch (error) { errors.push(file.name+'（'+error.message+'）'); }
    }
    picker.value = '';
    return {text:'已上传 '+saved+' 份'+(duplicates?'，已跳过 '+duplicates+' 份重复文件':'')+
      (metadataOnly?'，'+metadataOnly+' 份仅检索文件名，可补充说明':'')+(errors.length?'。失败：'+errors.join('；'):'。'),failed:!!errors.length};
  }

  global.MaterialLibrary = {directoryRow, selectedFolder, panes, upload};
})(window);

