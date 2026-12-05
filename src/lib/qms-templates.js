'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const office = require('./office');
const word = require('./qms-word');
const { referenceKey } = require('./qms-procedure-review');
const exec = promisify(execFile);
const platformRoot = path.join(__dirname, '../../resources/qms-templates');
const platformTemplates = require('../../resources/qms-templates/manifest.json');
const platformById = new Map(platformTemplates.map(item => [item.id, item]));
const platformOriginalDigests = new Set(platformTemplates.map(item => item.originalDigest));

const maxPackBytes = 96 * 1024 * 1024;
const families = [
  { code: 'AAA', label: 'IATF 16949', cert: /(?:IATF|ISO)16949/ },
  { code: 'BBB', label: 'ISO 9001', cert: /ISO9001/ },
  { code: 'CCC', label: 'ISO 14001', cert: /ISO14001/ },
  { code: 'DDD', label: 'ISO 45001', cert: /ISO45001/ },
];
const deptAliases = [
  /综合|人事|行政|办公室/, /研发|技术|工程|设计/, /采购|供应链/,
  /市场|销售|商务/, /财务|会计/, /制造|生产|车间/, /质量|品质|品保|质检/,
];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function converterPath() {
  if (process.env.QMS_SOFFICE?.trim()) return process.env.QMS_SOFFICE.trim();
  if (process.platform !== 'win32') return 'soffice';
  for (const directory of [...(process.env.PATH || '').split(';'), process.env.ProgramFiles && path.join(process.env.ProgramFiles,'LibreOffice','program'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'],'LibreOffice','program')].filter(Boolean)) {
    const binary = path.join(directory.replace(/^"|"$/g,''),'soffice.com');
    if (fs.existsSync(binary)) return binary;
  }
  return 'soffice.com';
}

async function convertLegacy(folder, legacy) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'qip-lo-'));
  try {
    const input = legacy.map(({item}) => {
      const short = path.join(scratch,item.id+'.doc');
      fs.copyFileSync(path.join(folder,item.id+'.doc'),short);
      return short;
    });
    try {
      await exec(converterPath(),['-env:UserInstallation='+pathToFileURL(path.join(scratch,'profile')).href,
        '--headless','--convert-to','docx','--outdir',scratch,...input],
      {timeout:180000,windowsHide:true,maxBuffer:2*1024*1024,cwd:scratch});
    } catch (error) {
      throw Object.assign(new Error(error.code === 'ENOENT' ? '找不到 LibreOffice。请安装或配置 QMS_SOFFICE 指向程序。'
        : error.killed ? '旧版 Word 转换超时。请尝试分批导入或另存为 DOCX。' : 'LibreOffice 执行转换失败。请检查文件或另存为 DOCX。'),{status:422});
    }
    for (const {item} of legacy) {
      try {
        const bytes = fs.readFileSync(path.join(scratch,item.id+'.docx'));
        word.readTemplate(bytes);
        fs.writeFileSync(path.join(folder,item.id+'.docx'),bytes);
        item.workingDigest = hash(bytes);
      } catch {
        throw Object.assign(new Error(item.filename+' 未生成可编辑的 DOCX，请检查原件或另存为 DOCX 后重新导入。'),{status:422});
      }
    }
  } finally { fs.rmSync(scratch,{recursive:true,force:true}); }
}

function familiesFor(survey) {
  const certs = [...(Array.isArray(survey.certs) ? survey.certs : [survey.certs]), survey.otherCert]
    .filter(Boolean).map((value) => String(value).toUpperCase().replace(/[^A-Z0-9]/g, ''));
  return families.filter((family) => certs.some((cert) => family.cert.test(cert)));
}

function department(source, survey) {
  if (!source) return { name: '', owner: '' };
  const orgs = (survey.orgs || []).filter((org) => org.dept);
  const role = deptAliases.find((aliases) => aliases.test(source));
  const match = orgs.find((org) => org.dept === source) ||
    (role && orgs.find((org) => role.test(org.duty || '') || role.test(org.dept)));
  return { name: match?.dept || source, owner: match?.owner || '' };
}

function archiveEntry(relativeName, bytes) {
  const segments = relativeName.normalize('NFC').split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || /[<>:"\\|?*\x00-\x1f]/.test(segment))) return null;
  const categoryIndex = segments.findIndex((segment) => /^(?:手册|质量手册|程序文件)$/.test(segment));
  if (categoryIndex < 0 || categoryIndex >= segments.length - 1) return null;
  const category = segments[categoryIndex] === '程序文件' ? 'procedure' : 'manual';
  const file = segments.at(-1);
  if (file.startsWith('~$') || !/\.(?:docx|doc|xlsx)$/i.test(file)) return null;
  const text = segments.slice(categoryIndex + 1).join('/');
  const family = /^(AAA|BBB|CCC|DDD)(?=$|[^A-Za-z0-9])/i.exec(file)?.[1].toUpperCase() ||
    segments.slice(categoryIndex + 1, -1).find((segment) => families.some(({ code }) => code === segment.toUpperCase()))?.toUpperCase();
  const format = path.extname(file).slice(1).toLowerCase();
  const id = hash(category + '/' + text).slice(0, 16);
  return {
    id, category, family: family || null, format, filename: file, digest: hash(bytes),
    sourceDepartment: category === 'procedure' ? segments[categoryIndex + 1] === file ? '未分类' : segments[categoryIndex + 1] : '',
    sourceFolders: category === 'procedure' ? segments.slice(categoryIndex + 2, -1) : [],
  };
}

const migrated = 'qms-files-in-knowledge-v2';
const rootFolders = { manual:['manuals','手册'], procedure:['procedures','程序文件'] };
const departments = ['制造部','市场部','研发部','综合部','质量部','采购部'];
const normalize = value => String(value || '').normalize('NFKC').replace(/\s+/g,'').toUpperCase();
const familyPrefix = /^(AAA|BBB|CCC|DDD)(?=$|[^A-Z0-9])/;
const hashBuffer = (file) => hash(fs.readFileSync(file));
const scopeMatches=(scope,actual)=>!scope || (normalize(actual) && normalize(actual).includes(normalize(scope)));

function sourceFamilies(filename, ancestry) {
  for (const value of [filename,...ancestry]) {
    const explicit = normalize(value).match(familyPrefix);
    if (explicit) return [explicit[1]];
  }
  const known = families.filter(family => [filename,...ancestry].some(value => family.cert.test(normalize(value))));
  return known.map(family=>family.code);
}

function titleKey(value) {
  return normalize(value.replace(/\.(?:docx?|xlsx)$/i,'')).replace(/^(?:AAA|BBB|CCC|DDD)[-_－]+/,'')
    .replace(/[-_（(](?:REV[._-]?|V)[A-Z0-9.]+[）)]?$/,'').replace(/[与及]/g,'和');
}

function checkedTemplate(item, bytes) {
  if (bytes.length > 10*1024*1024 && item.format !== 'xlsx') throw new Error('Word 原件超过 10 MB');
  if (item.format === 'docx') word.readTemplate(bytes);
  if (item.format === 'doc' && bytes.subarray(0,8).toString('hex') !== 'd0cf11e0a1b11ae1') throw new Error('不是有效的旧版 Word 文件');
  if (item.format === 'xlsx' && !office.zipRead(bytes,{entries:2000,bytes:40*1024*1024})['xl/workbook.xml']) {
    throw new Error('不是有效的 Excel 工作簿');
  }
}

function createTemplateLibrary(root, getKnowledge) {
  function directory(knowledge,item) {
    const [id,name]=rootFolders[item.category];
    const branch=knowledge.ensureFolder('system',name,id);
    if (item.category==='manual') return knowledge.ensureFolder(branch,'质量手册','quality-manuals');
    const departmentName=item.sourceDepartment || '未分类';
    const slot=departments.indexOf(departmentName);
    let dest=knowledge.ensureFolder(branch,departmentName,slot>=0?'procedure-dept-'+slot:undefined);
    for (const label of item.sourceFolders || []) dest=knowledge.ensureFolder(dest,label);
    return dest;
  }

  async function migrateLegacy() {
    const knowledge=getKnowledge();
    if (knowledge.readMarker(migrated)) return;
    let pack;
    try { pack=JSON.parse(fs.readFileSync(path.join(root,'active.json'),'utf8')); }
    catch (error) { if (error.code!=='ENOENT') throw error; }
    if (pack) {
      for (const item of pack.items) {
        if (platformOriginalDigests.has(item.digest)) continue;
        const dir=path.join(root,pack.id);
        const original=path.join(dir,item.id+'.'+item.format);
        if (hashBuffer(original)!==item.digest) throw new Error('原模板校验失败：'+item.filename);
        const indexBytes=item.format==='doc' && item.workingDigest ? fs.readFileSync(path.join(dir,item.id+'.docx')) : undefined;
        if (indexBytes && hash(indexBytes)!==item.workingDigest) throw new Error('旧 Word 转换副本校验失败：'+item.filename);
        const {document}=await knowledge.upload(directory(knowledge,item),item.filename,fs.createReadStream(original),{
          createdAt:'1970-01-01T00:00:00.000Z',indexBytes,
        });
        knowledge.saveLegacySource(document.id,pack.id+'/'+item.id);
      }
    }
    knowledge.writeMarker(migrated);
  }

  // Older clients can still import an archive. Each file becomes a knowledge-base document.
  async function install(zipBytes) {
    let entries;
    try {
      entries=office.zipRead(zipBytes,{entries:4000,bytes:360*1024*1024,
        include:name=>/\.(?:docx|doc|xlsx)$/i.test(name) && !/[/\\]~\$/.test(name)});
    } catch (cause) {
      throw Object.assign(new Error('无法读取 ZIP：'+cause.message),{status:400});
    }
    const pending=Object.entries(entries).flatMap(([name,bytes])=>{
      const item=archiveEntry(name,bytes);
      return item?[{item,bytes}]:[];
    });
    if (!pending.length) throw Object.assign(new Error('ZIP 内需有「手册」或「程序文件」目录和 Word、Excel 文件'),{status:400});
    for (const {item,bytes} of pending) {
      try { checkedTemplate(item,bytes); }
      catch (cause) { throw Object.assign(new Error(item.filename+'：'+cause.message),{status:400}); }
    }
    const knowledge=getKnowledge();
    const {Readable}=require('node:stream');
    for (const {item,bytes} of pending) await knowledge.upload(directory(knowledge,item),item.filename,Readable.from([bytes]));
    return {manual:pending.filter(row=>row.item.category==='manual').length,procedure:pending.filter(row=>row.item.category==='procedure').length};
  }

  function candidates(type,survey) {
    const {folders,files}=getKnowledge().list('company');
    const map=new Map(folders.map(folder=>[folder.id,folder]));
    const [branchId,branchName]=rootFolders[type];
    const rows=[];
    for (const file of files) {
      const format=path.extname(file.name).toLowerCase().slice(1);
      if (!['docx','doc','xlsx'].includes(format) || type==='manual' && format==='xlsx' || file.name.startsWith('~$')) continue;
      if (!scopeMatches(file.product,survey.products) || !scopeMatches(file.process,[survey.processFlow,survey.scope].filter(Boolean).join(' '))) continue;
      const ancestry=[];
      let current=map.get(file.folderId);
      while (current && current.parentId!=='system') {
        ancestry.unshift(current.name);
        current=map.get(current.parentId);
      }
      if (!current || current.scope!=='company' || current.id!==branchId && current.name!==branchName ||
          ancestry.some(name=>/^已生成(?:质量)?(?:手册|程序文件)/.test(name))) continue;
      const normalized=titleKey(file.name);
      const sourceDepartment=type==='procedure' ? ancestry[0] || '未分类' : '';
      rows.push({file,format, normalized, ancestry, sourceDepartment, department:department(sourceDepartment,survey),
        families:sourceFamilies(file.name,ancestry)});
    }
    return rows;
  }

  function choose(rows,type,family) {
    const compatible=rows.filter(item=>!item.families.length || item.families.includes(family));
    const active=compatible.filter(({file})=>file.effective);
    const expired=compatible.filter(({file})=>file.revisionState==='withdrawn' || file.revisionState==='released' && !file.effective &&
      compatible.some(other=>other.file.supersedes===file.id && (other.file.effective || other.file.revisionState==='withdrawn')));
    const prioritized=active.filter(item=>item.file.revisionState==='released' || !expired.some(old=>
      old.normalized===item.normalized && old.department.name===item.department.name ||
      old.file.documentNumber && old.file.documentNumber===item.file.documentNumber));
    prioritized.sort((a,b)=>{
      const fit=Number(b.families.includes(family))-Number(a.families.includes(family));
      if (fit) return fit;
      const controlled=(b.file.revisionState==='released')-(a.file.revisionState==='released');
      if (controlled) return controlled;
      return b.file.createdAt.localeCompare(a.file.createdAt);
    });
    if (type==='manual') return prioritized.slice(0,1);
    const seenNames=new Set();
    const seenNumbers=new Set();
    return prioritized.filter(item=>{
      const name=item.department.name+'\0'+item.normalized;
      const number=item.file.documentNumber;
      if (seenNames.has(name) || number && seenNumbers.has(number)) return false;
      seenNames.add(name);
      if (number) seenNumbers.add(number);
      return true;
    });
  }

  function select(type,survey,target) {
    const rows=candidates(type,survey);
    const supported=familiesFor(survey);
    const entries = supported.map(({code,label}) => {
      const company = choose(rows,type,code);
      const platform = platformTemplates.filter(item => item.category===type && item.family===code);
      return {code,label,company,platform};
    });
    const options = entries.map(({code,label,company,platform}) => ({code,label,available:company.length+platform.length>0}));
    const family = target ? entries.find(item=>item.code===target) :
      entries.find(item=>item.company.length) || entries.find(item=>item.platform.length);
    const selected = target && !family ? [] : family?.company || choose(rows,type);
    const plan=selected.map(({file,format,ancestry,sourceDepartment,department:owner})=>({
      id:file.id, folderId:file.folderId, code:'T-'+hash(file.id).slice(0,16), filename:file.name, title:file.name.slice(0,-format.length-1),
      digest:file.sha, format, outputFormat:format==='doc'?'docx':format, sourceDepartment, department:owner,
      sourceFolders: type==='procedure'?ancestry.slice(1):[], sourcePath:['体系文件',rootFolders[type][1],...ancestry].join(' / '),
      revision:file.revision, documentNumber:file.documentNumber,
    }));
    if (!plan.length && family) {
      for (const item of family.platform) {
        const {id,filename,digest,sourceDepartment,sourceFolders} = item;
        plan.push({
          id:'platform-'+id, folderId:null, code:'T-'+hash('platform/'+id).slice(0,16), filename,
          title:filename.slice(0,-5).replace(/^(?:AAA|BBB|CCC|DDD)[-_－]+/,'').replace(/^9001(?=质量手册)/,'ISO 9001 '),
          digest,format:'docx',outputFormat:'docx',platform:true,sourceDepartment,sourceFolders,
          department:department(sourceDepartment,survey),sourcePath:['平台模板',rootFolders[type][1],sourceDepartment].filter(Boolean).join(' / '),
          revision:'',documentNumber:'',
        });
      }
    }
    const issue=target && !family ? '目标体系不在已保存的调研中。' :
      !plan.length ? '请选择受支持的体系，或在企业知识库「体系文件 / '+rootFolders[type][1]+'」上传适用文件。' : '';
    plan.sort((a,b)=>a.sourceDepartment.localeCompare(b.sourceDepartment,'zh-CN') || a.filename.localeCompare(b.filename,'zh-CN') ||
      a.id.localeCompare(b.id));
    return {options,family: family && {code:family.code,label:family.label},issue,plan,
      key:hash(JSON.stringify(plan.map(({id,digest,revision,sourcePath})=>[id,digest,revision,sourcePath])))};
  }

  async function read(item) {
    try {
      if (item.id.startsWith('platform-')) {
        const template=platformById.get(item.id.slice('platform-'.length));
        if (!template || template.digest!==item.digest) throw new Error('平台模板版本已变更，请重新生成');
        const bytes=fs.readFileSync(path.join(platformRoot,template.id+'.docx'));
        if (hash(bytes)!==item.digest) throw new Error('平台模板校验失败，请重新安装插件');
        checkedTemplate(item,bytes);
        return bytes;
      }
      const original=getKnowledge().document(item.id);
      const maxSize=(item.format==='xlsx'?48:10)*1024*1024;
      if (original.size>maxSize) throw new Error('原件超过 '+maxSize/(1024*1024)+' MB');
      const bytes=fs.readFileSync(original.filename);
      if (hash(bytes)!==item.digest) throw new Error('文件内容已变更，请重新生成。');
      checkedTemplate(item,bytes);
      if (item.format!=='doc') return bytes;
      const work=fs.mkdtempSync(path.join(os.tmpdir(),'qip-kb-word-'));
      try {
        const legacy={id:'source',filename:item.filename};
        fs.writeFileSync(path.join(work,'source.doc'),bytes);
        await convertLegacy(work,[{item:legacy}]);
        return fs.readFileSync(path.join(work,'source.docx'));
      } finally { fs.rmSync(work,{recursive:true,force:true}); }
    } catch (cause) {
      throw Object.assign(new Error(item.filename+'：'+cause.message),{status:422});
    }
  }

  function mapDepartments(survey) {
    const names=['综合部','研发部','技术部','采购部','市场部','财务部','制造部','生产部','质量部'];
    return Object.fromEntries(names.map(name=>[name,department(name,survey).name]));
  }

  function findSupporting(titles,survey,family) {
    const knowledge=getKnowledge();
    const {folders,files}=knowledge.list('company');
    const directories=new Map(folders.map(folder=>[folder.id,folder]));
    const wanted=new Set(titles.map(referenceKey));
    const found=new Map();
    let budget=40*1024*1024;
    const priority=files.filter(file=>file.effective).sort((a,b)=>
      Number(b.revisionState==='released')-Number(a.revisionState==='released'));
    for (const file of priority) {
      const key=referenceKey(file.name.replace(/\.(?:docx?|pdf|xlsx?|txt)$/i,''));
      if (!wanted.has(key) || found.has(key) || file.size>budget || file.size>12*1024*1024 ||
          !/\.(?:docx?|pdf|xlsx?|txt)$/i.test(file.name) || !scopeMatches(file.product,survey.products) ||
          !scopeMatches(file.process,[survey.processFlow,survey.scope].filter(Boolean).join(' '))) continue;
      const ancestry=[];
      let directory=directories.get(file.folderId);
      while (directory && directory.id!=='system') {
        ancestry.unshift(directory.name);
        directory=directories.get(directory.parentId);
      }
      const familyCodes=sourceFamilies(file.name,ancestry);
      if (!directory || ancestry.some(name=>/^已生成/.test(name)) || familyCodes.length && !familyCodes.includes(family)) continue;
      try {
        const bytes=fs.readFileSync(knowledge.document(file.id).filename);
        if (bytes.length!==file.size || hash(bytes)!==file.sha) continue;
        found.set(key,{id:file.id,name:file.name,revision:file.revision,path:['体系文件',...ancestry].join(' / '),bytes});
        budget-=bytes.length;
      } catch (error) {
        if (error.code!=='ENOENT' && error.status!==404) throw error;
      }
    }
    return found;
  }

  return {select,install,migrateLegacy,read,mapDepartments,findSupporting};
}

module.exports = { createTemplateLibrary, maxPackBytes, platformOriginalDigests, knowledgeMigrationMarker:migrated };
