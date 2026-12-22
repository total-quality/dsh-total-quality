'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const {docName,checkDocument} = require('./report-files');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxBytes = 10 * 1024 * 1024;
const fail = (status, message) => { throw Object.assign(Error(message), {status}); };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function mime(bytes) {
  if (bytes.length > maxBytes) fail(413,'每张图片不能超过 10 MB');
  if (bytes.length > 24 && bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a' &&
      bytes.toString('ascii',12,16) === 'IHDR') return 'image/png';
  if (bytes.length > 4 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg';
  fail(415,'请选择有效的 JPG 或 PNG 图片');
}

function sendPhoto(res, bytes) {
  res.writeHead(200,{'Content-Type':mime(bytes),'Content-Length':bytes.length,
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin',"Content-Security-Policy":"default-src 'none'; sandbox"});
  res.end(bytes);
}

function create(dataDir) {
  const dir=path.join(dataDir,'issue-photos');
  const file=id=>{
    if (typeof id!=='string' || !uuid.test(id)) fail(400,'附件编号无效');
    return path.join(dir,id);
  };
  const draft=(request,id)=>file(request)+'.'+path.basename(file(id))+'.tmp';
  function sweep() {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (!/^[0-9a-f-]{36}\.[0-9a-f-]{36}\.tmp$/.test(name)) continue;
      const tmp=path.join(dir,name);
      if (fs.statSync(tmp).mtimeMs < Date.now()-86400000) fs.rmSync(tmp,{force:true});
    }
  }
  function stage(request,bytes,name) {
    if(name!==undefined)checkDocument(name,bytes);
    else mime(bytes);
    fs.mkdirSync(dir,{recursive:true});
    const id=randomUUID();
    fs.writeFileSync(draft(request,id),bytes,{flag:'wx',mode:0o600});
    return id;
  }

  // Only the selected files from this draft can be bound to a new issue.
  function commit(request,selected,save) {
    if (!Array.isArray(selected) || !selected.length || selected.length>20) fail(400,'每条事项最多添加 20 份附件');
    const used=new Set(), created=[];
    try {
      const photos=selected.map(item=>{
        const id=item?.id, name=String(item?.name || '').trim();
        const tmp=draft(request,id);
        if (!fs.existsSync(tmp)) fail(409,'附件暂存已过期，请重新选择');
        const bytes=fs.readFileSync(tmp);
        if(docName(name))checkDocument(name,bytes);
        else {
          const ext=mime(bytes)==='image/png' ? /\.png$/i : /\.jpe?g$/i;
          if (!ext.test(name) || name.length>150 || /[\\/:*?"<>|\x00-\x1f\x7f]/.test(name))
            fail(400,'请检查图片格式和文件名，文件名最多 150 字');
        }
        const sha=digest(bytes);
        if (used.has(sha)) fail(400,'同一份附件只需选择一次');
        used.add(sha);
        fs.copyFileSync(tmp,file(id),fs.constants.COPYFILE_EXCL);
        created.push(id);
        return {id,name,sha};
      });
      const out=save(photos);
      if (!out.ok || out.duplicate) fail(409,'事项未保存，请检查上报内容');
      created.length=0;
      for (const p of photos) {
        try { fs.rmSync(draft(request,p.id),{force:true}); } catch { /* expired drafts are swept */ }
      }
      return out;
    } finally {
      for (const id of created) fs.rmSync(file(id),{force:true});
    }
  }
  function read(photo) {
    if (!photo || !fs.existsSync(file(photo.id))) fail(404,'未找到该事项的附件');
    const bytes=fs.readFileSync(file(photo.id));
    if(docName(photo.name))checkDocument(photo.name,bytes);
    else mime(bytes);
    if (digest(bytes)!==photo.sha) fail(409,'附件校验失败');
    return bytes;
  }
  return {stage,commit,read,sweep};
}

module.exports={create,sendPhoto,maxBytes};
