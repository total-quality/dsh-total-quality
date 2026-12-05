'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const draft = require('./qms-drafting');
const word = require('./qms-word');
const office = require('./office');
const { compile, companyPrefix } = require('./qms-compile');
const editor = require('./qms-template-editor');
const { bareTitle, supportingReferences, referenceKey } = require('./qms-procedure-review');

const kinds = ['manual', 'procedure'];
const idPattern = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const validId = new RegExp('^' + idPattern + '$');
const docId = new RegExp('^QMS-(' + idPattern + ')-(?:(?:QM|QP)-[0-9]{2}(?:-ref)?|T-[0-9a-f]{16})$');
const inProgress = new Set(['queued', 'running', 'cancelling']);
const deliverable = (job) => job && ['succeeded','partial'].includes(job.status);

function error(status, message) {
  return Object.assign(new Error(message), { status });
}

function safeName(name) {
  return String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+|[. ]+$/g, '').slice(0, 100) || '体系文件';
}

function attachmentName(doc) {
  const number = doc.code.startsWith('T-') ? '' : doc.code + ' ';
  return safeName(number + doc.title + (doc.version ? ' 草稿 ' + doc.version : ''));
}

function metadata({ content, review, ...doc }) {
  return { ...doc, chars: (content || '').length };
}

function zipDocs(docs, readArtifact, overview, failures = [], readSupport = () => undefined) {
  const names = new Set();
  const status = [];
  const files = docs.map((doc) => {
    const directory = [doc.reference && '校核参考', doc.department, ...(doc.sourceFolders || [])].filter(Boolean).map(safeName).join('/');
    const base = (directory ? directory + '/' : '') + attachmentName(doc);
    const extension = '.' + (doc.format || 'docx');
    let name = base + extension;
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = base + ' (' + suffix + ')' + extension;
    names.add(name.toLowerCase());
    status.push({ path:name, template:doc.template, templateSource:doc.templateSource, state:doc.source, model:doc.model,
      reviewItems:doc.reviewItems || [], validationIssues:doc.validationIssues || [], references:doc.references || [],
      requiresReview:doc.source === 'partial' || Boolean(doc.reviewItems?.length) });
    const artifact = { name, data: readArtifact(doc) };
    return !doc.template && doc.source !== 'original'
      ? [artifact, { name: name.slice(0, -extension.length) + '.md', data: doc.content }]
      : [artifact];
  }).flat();
  const attached=new Set();
  for (const doc of docs) {
    for (const ref of doc.references || []) {
      if (!ref.archivePath || attached.has(ref.archivePath)) continue;
      const data=readSupport(ref.archivePath);
      if (!data) continue;
      files.push({name:ref.archivePath,data});
      attached.add(ref.archivePath);
    }
  }
  files.unshift({ name: 'generation-status.json', data:JSON.stringify({ files:status, failures },null,2) });
  files.unshift({ name: '文件清单与核对说明.md', data: overview });
  return office.zipWrite(files);
}

function collectReferences(docs, library, survey, family) {
  const generated=new Set(docs.map(doc=>referenceKey(doc.title)));
  const titles=[...new Set(docs.flatMap(doc=>doc.referenceTitles || []))].filter(title=>!generated.has(referenceKey(title)));
  const sources=titles.length ? library.findSupporting?.(titles,survey,family) : null;
  const support=new Map();
  for (const doc of docs) {
    if (!doc.referenceTitles) continue;
    doc.references=doc.referenceTitles.map(title=>{
      const key=referenceKey(title);
      if (generated.has(key)) return {title,state:'generated'};
      const source=sources?.get(key);
      if (!source) return {title,state:'unavailable'};
      const archivePath='关联原件/'+source.id+'/'+safeName(source.name);
      support.set(archivePath,source.bytes);
      return {title,state:'included',id:source.id,name:source.name,revision:source.revision,path:source.path,archivePath};
    });
    const missing=doc.references.filter(ref=>ref.state==='unavailable').map(ref=>ref.title);
    if (!missing.length) continue;
    const note='以下关联文件未入包，请核对现行版本：'+missing.join('、');
    doc.review.push(note);
    doc.reviewItems=[...new Set([...(doc.reviewItems || []).filter(item=>!item.startsWith('以下关联文件未入包')),note])];
    doc.content+='\n\n- '+note;
  }
  return support;
}

function createJobs(root, getSurvey, library, publish, getTrash = () => ({}), getModel = () => null) {
  const active = new Map();
  const jobDir = (id) => path.join(root, id);
  const manifest = (id) => path.join(jobDir(id), 'job.json');
  const save = (job) => {
    fs.mkdirSync(jobDir(job.id), { recursive: true });
    fs.writeFileSync(manifest(job.id) + '.tmp', JSON.stringify(job), 'utf8');
    fs.renameSync(manifest(job.id) + '.tmp', manifest(job.id));
  };
  const read = (id) => {
    if (!validId.test(id)) return null;
    try { return JSON.parse(fs.readFileSync(manifest(id), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  };
  const all = () => {
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root).filter((id) => validId.test(id)).map(read).filter(Boolean)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.version - a.version);
  };
  const documents = (id) => JSON.parse(fs.readFileSync(path.join(jobDir(id), 'documents.json'), 'utf8'));
  const isRemoved = (entries, id) => Object.hasOwn(entries || {}, id);
  const isVersionRemoved = (id) => isRemoved(getTrash().versions, id);
  const isDocRemoved = (id) => isRemoved(getTrash().docs, id);
  const isHiddenDoc = (job, id) => isDocRemoved(id) || job.pendingPurge?.id === id;
  const visible = (job) => deliverable(job) && !isVersionRemoved(job.id) && job.pendingPurge?.kind !== 'version'
    ? documents(job.id).filter((doc) => !isHiddenDoc(job, doc.id)) : [];
  const artifact = (doc) => fs.readFileSync(path.join(jobDir(doc.jobId), doc.id + '.' + (doc.format || 'docx')));
  const describes = (doc) => '- ' + doc.title + (doc.department ? ' · ' + doc.department : '') +
    (doc.template ? ' · 原始模板 ' + doc.template : '') + (doc.review?.length ? ' · ' + doc.review.join(' ') : '');
  const listing = (j) => {
    if (!j) return null;
    const { reviewed, pendingPurge, ...visible } = j;
    if (deliverable(j)) visible.files = j.files.filter((file) => !isHiddenDoc(j, 'QMS-' + j.id + '-' + file.code));
    return visible;
  };

  function status(type, target) {
    if (!kinds.includes(type)) throw error(400, '请选择手册或程序文件');
    const sv = getSurvey() || {};
    const jobs = all().filter((job) => job.type === type);
    const selection = library.select(type, sv, target);
    const versions = jobs.filter((job) => visible(job).length);
    const recent = jobs.find((job) => deliverable(job) ? versions.includes(job) : job.status !== 'purged');
    return {
      job: listing(recent), versions: versions.map(listing),
      missing: draft.missing(sv), review: draft.reviewFields(sv),
      templateIssue: selection.issue, family: selection.family, families: selection.options,
      documentDate: word.documentDate(sv, selection.family?.code, type),
      plan: selection.plan.map(({ platform,id,folderId,filename,format,title,sourceDepartment,department,sourcePath,revision }) =>
        platform ? {sourcePath:'平台模板',folderId:null} :
          {id,folderId,filename,format,title,sourceDepartment,department:department.name,sourcePath,revision}),
    };
  }

  async function execute(job, survey, plan, manualRef, llm, signal, reuse, relatedProcedures, pendingDrafts) {
    const dir = jobDir(job.id);
    const docs = [];
    let finished;
    try {
      signal.throwIfAborted();
      job.status = 'running';
      job.failures = [];
      const reuseFile = (previous) => {
        const doc = {...previous,id:'QMS-'+job.id+'-'+previous.code,jobId:job.id,version:job.version};
        fs.writeFileSync(path.join(dir,doc.id+'.'+doc.format),artifact(previous));
        return doc;
      };
      for (const previous of reuse) {
        const doc = reuseFile(previous);
        docs.push(doc);
        job.files.push({code:doc.code,title:doc.title,source:doc.source,template:doc.template,review:'沿用原文件',reviewItems:doc.reviewItems});
      }
      job.done = docs.length;
      const mappings = library.mapDepartments(survey);
      const { date, basis, effectiveDate, effectiveBasis } = word.documentDate(survey, job.family?.code, job.type);
      job.current = '正在核对企业名称、体系和文件编号';
      save(job);
      const prefix = await companyPrefix(llm,survey,signal);
      const facts = Object.fromEntries(Object.entries(survey).filter(([key,value]) =>
        value != null && value !== '' && !['updatedAt','completed','revision','contactName','contactPhone','fillerName','fillerPhone','respondentName','respondentPhone'].includes(key)));
      let manualContext = '';
      if (manualRef) {
        const linked = visible(read(manualRef.jobId)).find((doc) => doc.format === 'docx' && !doc.reference && doc.source !== 'partial');
        if (linked) manualContext = editor.wordTemplate(word.readTemplate(artifact(linked))).units
          .filter((unit) => unit.kind === '正文' && /体系覆盖|生产流程|组织架构|产品设计|管理者代表|质量方针|质量目标/.test(unit.text))
          .slice(0,22).map((unit) => unit.text).join('\n').slice(0,6500);
      }
      async function build(item, workSignal, progress) {
        workSignal.throwIfAborted();
        const source = await library.read(item);
        const isWord = item.outputFormat === 'docx';
        const departmentMap = { ...mappings };
        if (item.sourceDepartment && item.department.name) departmentMap[item.sourceDepartment] = item.department.name;
        const values = { ...survey, kind:job.type, date, effectiveDate, certification:job.family?.label,
          department:item.department.name, owner:item.department.owner, departmentMap };
        let parts, prefilled = { count:0, unresolved:[], fields:[] };
        if (isWord) {
          prefilled = word.adapt(word.readTemplate(source),values);
          parts = word.readTemplate(prefilled.bytes);
        } else parts = office.zipRead(source);
        const template = isWord ? editor.wordTemplate(parts) : editor.xlsxTemplate(parts);
        let compiled;
        try {
          compiled = await compile(llm,facts,{
            title:item.title, kind:job.type, format:item.outputFormat, certification:job.family?.label,
            department:item.department.name, departmentOwner:item.department.owner, departmentMap, date, dateBasis:basis, effectiveDate, prefix,
            manualContext, ...(relatedProcedures.length ? {relatedProcedures} : {}),
          },template.units,workSignal,progress);
        } catch (cause) {
          workSignal.throwIfAborted();
          if (cause.modelProblem) throw cause;
          if (cause.status === 502) throw error(502,item.filename + '：' + cause.message + '。');
          throw cause;
        }
        const count = prefilled.count + compiled.edits.size;
        const output = compiled.edits.size || isWord && job.type === 'procedure' && count
          ? editor.applyEdits(parts,template,compiled.edits,{manual:job.type === 'manual',procedure:job.type === 'procedure',aligned:compiled.aligned})
          : prefilled.count ? prefilled.bytes : source;
        if (isWord) editor.validateSectionStructure(template,output);
        const templateName = item.platform ? '平台模板' : item.filename;
        const review = ['生成原件：' + (item.platform ? templateName :
          [item.sourcePath,item.filename,item.revision && '版次 '+item.revision].filter(Boolean).join(' / '))];
        const reference = count === 0;
        review.push('检查原文 ' + compiled.checked + ' 处，按字段填入 ' + prefilled.count +
          ' 处，按原文位置调整 ' + compiled.edits.size + ' 处。');
        if (reference) review.push('本模板经检查未产生修改，作为参考原件提供。');
        if (!compiled.complete) review.push('部分原文未完成模型检查或校验。已保留通过校验的修改，具体位置见文件预览。');
        if (date) review.push('本次计算的文件日期为 ' + date + '（' + basis + '）。');
        else review.push(basis);
        if (effectiveDate) review.push('手册拟生效日期为 ' + effectiveDate + '（' + effectiveBasis + '）。');
        if (!prefix) review.push('未能确认文件编号前缀，请核对各处文件编号。');
        if (item.format === 'doc') review.push('模板源为旧版 Word 文件，使用其转换版作原位编辑。');
        if (compiled.unresolved.length) review.push('以下内容仍需核对：' + compiled.unresolved.join('、') + '。');
        const changes = template.units.filter(unit => compiled.edits.has(unit.id)).map(unit =>
          '- ' + unit.label + ' · ' + unit.kind + '\n  ' + compiled.edits.get(unit.id));
        const description = changes.join('\n').slice(0,25000);
        const failedLocations = (compiled.failures || []).map(({count,reason,locations}) => '- ' + reason + ' · ' + count + ' 处：' +
          locations.slice(0,30).join('、') + (locations.length > 30 ? ' 等' : '')).join('\n');
        const state = !compiled.complete ? 'partial' : reference ? 'reference' : 'edited';
        const doc = {
          id:'QMS-' + job.id + '-' + item.code, type:job.type, code:item.code, jobId:job.id, version:job.version,
          title:item.title, source:state, reference, template:templateName, model:compiled.model,
          templateDigest:item.digest, templateSource:item.platform ? {path:'平台模板'} :
            {id:item.id,path:item.sourcePath,revision:item.revision}, format:item.outputFormat,
          department:item.department.name, sourceFolders:item.sourceFolders,
          createdAt:job.startedAt, surveyUpdatedAt:job.surveyUpdatedAt, review, reviewItems:compiled.unresolved,
          validationIssues:compiled.failures, manualRef,
          ...(job.type==='procedure' && isWord ? {referenceTitles:[...new Set(template.units.flatMap(unit=>
            supportingReferences(compiled.edits.get(unit.id) ?? unit.text)))]} : {}),
          content:'# ' + item.title + '\n\n' + review.map(line => '- ' + line).join('\n') +
            (failedLocations ? '\n\n## 待核对的位置\n\n' + failedLocations : '') +
            (description ? '\n\n## 修改位置\n\n' + description : ''),
        };
        workSignal.throwIfAborted();
        fs.writeFileSync(path.join(dir, doc.id + '.' + doc.format), output);
        return { doc, count };
      }
      for (let offset = 0; offset < plan.length; offset += 3) {
        signal.throwIfAborted();
        const batch = plan.slice(offset, offset + 3);
        job.current = '正在编制 ' + (offset + 1) + '–' + (offset + batch.length) + ' 份 · ' + batch[0].title;
        save(job);
        const pending = batch.map(async (item) => {
          const reportProgress = (done,total,label) => {
            job.current = item.title + ' · ' + (label || '检查原文 ' + done + '/' + total);
            save(job);
          };
          return build(item, signal, reportProgress);
        });
        const settled = await Promise.allSettled(pending);
        const unavailable=settled.find((result) => result.status==='rejected' && result.reason?.modelProblem)?.reason.modelProblem;
        for (const [index,result] of settled.entries()) {
          if (result.status === 'rejected') {
            const item = batch[index];
            const failure = result.reason;
            const previous = pendingDrafts.get(item.code);
            if (previous) {
              const doc = reuseFile(previous);
              docs.push(doc);
              job.files.push({code:doc.code,title:doc.title,source:doc.source,template:doc.template,
                review:'本轮重试未完成，保留上次生成件',reviewItems:doc.reviewItems});
            }
            job.failures.push({code:item.code,title:item.title,template:item.filename,
              reason:signal.aborted ? '已取消' : [422,502].includes(failure?.status) ? failure.message : '文件生成或保存失败'});
            if (!signal.aborted) console.error('[qip-real-workbench] 体系文件生成失败：',item.filename,failure?.message);
            continue;
          }
          const { doc,count } = result.value;
          docs.push(doc);
          job.files.push({ code: doc.code, title: doc.title, source: doc.source, template: doc.template, edits: count,
            review: doc.review.slice(1).join(' '), reviewItems:doc.reviewItems });
        }
        job.done = docs.length;
        save(job);
        if (signal.aborted || unavailable) {
          job.failures.push(...plan.slice(offset+batch.length).map((item) => ({code:item.code,title:item.title,template:item.filename,
            reason:signal.aborted ? '已取消' : unavailable})));
          break;
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (!docs.length) throw error(502,job.failures[0]?.reason || '没有可交付的文件');
      job.cancelled = signal.aborted;
      job.current = '校验文件并打包';
      save(job);
      const support=collectReferences(docs,library,survey,job.family?.code);
      for (const file of job.files) {
        const doc=docs.find(item=>item.code===file.code);
        if (doc) file.reviewItems=doc.reviewItems;
      }
      const overview = [
        '# ' + survey.company + ' · 体系文件清单', '草稿版本 ' + job.version + '，使用已保存调研：' + (job.surveyUpdatedAt || '历史调研'),
        ...(manualRef ? ['关联手册草稿 ' + manualRef.version] : []),
        '使用前须核对体系范围、实地流程、职责、记录、审核和批准。' +
          (job.reviewed.length ? ' 调研待补：' + job.reviewed.join('、') + '。' : ''),
        ...docs.map(describes),
        ...job.failures.map((failure) => '- 待重试 ' + failure.template + ' · ' + failure.reason),
      ].join('\n\n');
      const packageBytes = zipDocs(docs, artifact, overview, job.failures, name=>support.get(name));
      fs.writeFileSync(path.join(dir, 'download.zip'), packageBytes);
      fs.writeFileSync(path.join(dir, 'documents.json'), JSON.stringify(docs), 'utf8');
      job.status = job.failures.length || job.cancelled ? 'partial' : 'succeeded';
      job.current = '';
      job.finishedAt = new Date().toISOString();
      save(job);
      finished = docs;
    } catch (e) {
      job.status = signal.aborted ? 'cancelled' : 'failed';
      job.current = '';
      job.finishedAt = new Date().toISOString();
      job.error = signal.aborted ? '' : [422, 502].includes(e.status) ? e.message : '文件生成或保存失败，请重试。';
      if (!signal.aborted) console.error('[qip-real-workbench] 体系文件生成失败：', e.message);
      save(job);
    } finally {
      active.delete(job.type);
    }
    if (finished) {
      try { publish(job.type, finished.filter((doc) => !doc.reference)); }
      catch (e) { console.error('[qip-real-workbench] 体系文件索引更新失败：', e.message); }
    }
    return { job: listing(job), docs: finished?.map(metadata) || [] };
  }

  function start(type, target, retryId) {
    if (!kinds.includes(type)) throw error(400, '请选择手册或程序文件');
    const previous = active.get(type);
    if (previous) {
      if (target && target !== previous.job.family?.code) throw error(409, '请等待当前生成任务结束');
      return previous;
    }
    const survey = structuredClone(getSurvey() || {});
    const missing = draft.missing(survey);
    if (missing.length) throw error(400, '请先保存体系调研并补齐：' + missing.join('、'));
    const retry = retryId && read(retryId);
    if (retryId && (!retry || retry.type !== type || !['succeeded','partial','failed'].includes(retry.status) ||
        isVersionRemoved(retryId) || retry.surveyUpdatedAt !== (survey.updatedAt || null))) {
      throw error(409,'原任务或调研版本已变更，请重新生成');
    }
    const selection = library.select(type,survey,retry?.family?.code || target);
    const { issue,family } = selection;
    let plan = selection.plan;
    if (issue) throw error(409, issue);
    if (!plan.some((item) => ['docx','xlsx'].includes(item.outputFormat))) throw error(422, '请先在企业知识库上传适用的 Word 或 Excel 原件。');
    const templateKey=selection.key || plan[0].packId;
    if (retry && (retry.templateKey || retry.packId) !== templateKey) throw error(409,'知识库中的生成原件已变更，请点击一键生成。');
    const previousDocs = retry ? visible(retry) : [];
    const pendingDrafts = new Map(previousDocs.filter(doc=>doc.source==='partial').map(doc=>[doc.code,doc]));
    let reuse = previousDocs;
    const relatedProcedures = type === 'procedure' ? [...new Set(plan.map(item => bareTitle(item.title)))].filter(title => /程序$/.test(title)) : [];
    if (retry) {
      const failed = new Set([...(retry.failures || []).map(({code}) => code),...pendingDrafts.keys()]);
      plan = plan.filter(({code}) => failed.has(code));
      if (!plan.length) throw error(409,'原任务没有可重试的模板');
      reuse = previousDocs.filter(doc=>!failed.has(doc.code));
    }
    const llm = getModel();
    if (!llm) throw error(503, '当前没有可用模型，请在 DeepSeek Harness 接入模型后重试。');
    const jobs = all();
    const same = jobs.filter((item) => item.type === type);
    const manualSelection = type === 'procedure' ? library.select('manual',survey,family?.code) : null;
    const manualDigests = new Set((manualSelection?.plan || []).map(item=>item.digest).filter(Boolean));
    const manual = manualSelection && jobs.find((item) => item.type === 'manual' &&
      item.surveyUpdatedAt === (survey.updatedAt || null) && item.family?.code === family?.code &&
      visible(item).some(doc=>!doc.reference && (item.templateKey && item.templateKey===manualSelection.key ||
        manualDigests.has(doc.templateDigest))));
    const manualRef = manual ? { title: manual.files[0]?.title, version: manual.version, jobId: manual.id, surveyUpdatedAt: manual.surveyUpdatedAt } : null;
    const job = {
      id: randomUUID(), type, version: Math.max(0, ...same.map((item) => item.version)) + 1,
      status: 'queued', total: plan.length+reuse.length, done: 0, current: '等待开始', files: [], retryFrom:retry?.id,
      startedAt: new Date().toISOString(), surveyUpdatedAt: survey.updatedAt || null, surveyCompleted: !!survey.completed,
      reviewed: draft.reviewFields(survey), manualRef, family, templateKey,
    };
    save(job);
    const controller = new AbortController();
    const result = new Promise((resolve) => setImmediate(resolve))
      .then(() => execute(job, survey, plan, manualRef, llm, controller.signal,reuse,relatedProcedures,pendingDrafts))
      .catch((e) => {
        console.error('[qip-real-workbench] 无法写入体系文件任务状态：', e.message);
        job.status = 'failed';
        job.error = '无法保存任务状态，请检查磁盘后重试。';
        return { job: listing(job), docs: [] };
      });
    const task = { job, controller, result };
    active.set(type, task);
    return task;
  }

  function recover() {
    for (const job of all()) {
      if (job.pendingPurge) {
        try { finishPurge(job); }
        catch (e) { console.error('[qip-real-workbench] 体系文件彻底删除尚未完成：', e.message); }
      }
      if (inProgress.has(job.status)) {
        job.status = job.status === 'cancelling' ? 'cancelled' : 'interrupted';
        job.current = '';
        job.finishedAt = new Date().toISOString();
        save(job);
      }
    }
  }

  function findDoc(id, includeRemoved = false) {
    const match = docId.exec(id);
    const job = match && read(match[1]);
    if (!deliverable(job) || job.pendingPurge?.kind === 'version') return null;
    return (includeRemoved ? documents(job.id) : visible(job)).find((doc) => doc.id === id) || null;
  }

  function findVersion(id) {
    const job = read(id);
    return deliverable(job) ? listing(job) : null;
  }

  function removeFile(file) {
    try { fs.unlinkSync(file); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }

  function replaceFile(filename, bytes) {
    const temporary = filename + '.purge-tmp';
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, filename);
  }

  function savedSupporting(zipPath) {
    if (!fs.existsSync(zipPath)) return () => undefined;
    const files=office.zipRead(fs.readFileSync(zipPath),{include:name=>name.startsWith('关联原件/')});
    return name=>files[name];
  }

  function finishPurge(job) {
    const action = job.pendingPurge;
    const dir = jobDir(job.id);
    const documentsPath = path.join(dir, 'documents.json');
    const zipPath = path.join(dir, 'download.zip');
    if (action.kind === 'version') {
      for (const name of fs.readdirSync(dir)) {
        const stem = name.replace(/\.(?:docx|xlsx)$/, '');
        if (stem !== name && docId.exec(stem)?.[1] === job.id) removeFile(path.join(dir, name));
      }
      for (const file of [documentsPath, zipPath]) {
        removeFile(file);
        removeFile(file + '.purge-tmp');
      }
      const { id, type, version, startedAt } = job;
      save({ id, type, version, startedAt, status: 'purged' });
      return;
    }

    const original = documents(job.id);
    const remaining = original.filter((doc) => doc.id !== action.id);
    if (remaining.length !== original.length) {
      if (remaining.length) {
        const overview = ['# 体系文件清单', '草稿版本 ' + job.version, ...remaining.map(describes)].join('\n\n');
        replaceFile(zipPath, zipDocs(remaining, artifact, overview, job.failures, savedSupporting(zipPath)));
      } else {
        removeFile(zipPath);
      }
      replaceFile(documentsPath, JSON.stringify(remaining));
    }
    removeFile(path.join(dir, action.id + '.' + action.format));
    job.files = job.files.filter((file) => 'QMS-' + job.id + '-' + file.code !== action.id);
    delete job.pendingPurge;
    save(job);
  }

  function purge(type, kind, id, deletedAt) {
    const versionId = kind === 'version' ? id : docId.exec(id)?.[1];
    const job = versionId && read(versionId);
    if (!deliverable(job) || job.type !== type) throw error(404, '找不到指定的回收站条目');
    const pending = job.pendingPurge;
    if (pending?.id === id && pending.kind === kind) {
      finishPurge(job);
      return;
    }
    if (pending && kind !== 'version') throw error(409, '此版本还有一项彻底删除正在等待重试');
    let action = { kind, id, deletedAt };
    if (kind === 'doc') {
      const doc = documents(job.id).find((row) => row.id === id);
      if (!doc) throw error(404, '找不到指定文件');
      const format = doc.format || 'docx';
      if (!['docx', 'xlsx'].includes(format)) throw error(409, '无法识别此文件的保存格式');
      action = { ...action, title: doc.title, format };
    }
    job.pendingPurge = action;
    save(job);
    finishPurge(job);
  }

  function isPurgePending(kind, id) {
    const jobId = kind === 'version' ? id : docId.exec(id)?.[1];
    return !!jobId && read(jobId)?.pendingPurge?.id === id;
  }

  function trashRows(type) {
    const deleted = getTrash();
    if (!Object.keys(deleted.versions || {}).length && !Object.keys(deleted.docs || {}).length) return [];
    return all().filter((job) => job.type === type && deliverable(job)).flatMap((job) => {
      const pending = job.pendingPurge;
      if (isVersionRemoved(job.id)) {
        return [{ kind: 'version', id: job.id, title: '草稿 ' + job.version + '（整版）', deletedAt: deleted.versions[job.id], pending: pending?.kind === 'version' }];
      }
      const rows = documents(job.id).filter((doc) => isDocRemoved(doc.id) && doc.id !== pending?.id).map((doc) => ({
        kind: 'doc', id: doc.id, title: doc.title, version: job.version, deletedAt: deleted.docs[doc.id],
      }));
      if (pending?.kind === 'doc') rows.push({ ...pending, version: job.version, pending: true });
      return rows;
    });
  }

  return {
    busy: () => active.size > 0,
    status, start, recover, metadata, attachmentName, findDoc, findVersion, trashRows, purge, isPurgePending,
    *sourceReferences() {
      for (const job of all()) {
        if (!deliverable(job)) continue;
        for (const doc of documents(job.id)) yield [doc.templateSource,doc.references,doc.content];
      }
    },
    cancel(id) {
      const task = [...active.values()].find((item) => item.job.id === id);
      if (!task) {
        const job = read(id);
        if (!job) throw error(404, '任务不存在');
        return listing(job);
      }
      task.job.status = 'cancelling';
      task.job.current = '正在取消';
      save(task.job);
      task.controller.abort();
      return listing(task.job);
    },
    lookup(id) {
      const job = read(id);
      if (!job || job.status === 'purged' || isVersionRemoved(id)) throw error(404, '任务不存在');
      return listing(job);
    },
    docs(type, id) {
      if (id) {
        const job = read(id);
        const rows = job?.type === type ? visible(job) : [];
        return rows.length ? rows : null;
      }
      for (const job of all()) {
        if (job.type !== type) continue;
        const rows = visible(job);
        if (rows.length) return rows;
      }
      return null;
    },
    download(doc) {
      return doc.jobId ? artifact(doc) : word.word(doc.content);
    },
    archive(id) {
      const job = read(id);
      if (!deliverable(job) || isVersionRemoved(id) || job.pendingPurge?.kind === 'version') throw error(404, '没有可下载的文件包');
      const original = documents(id);
      const rows = original.filter((doc) => !isHiddenDoc(job, doc.id));
      if (!rows.length) throw error(404, '没有可下载的文件包');
      if (original.length !== rows.length) {
        const overview = ['# 体系文件清单', '草稿版本 ' + job.version, ...rows.map(describes)].join('\n\n');
        return { job, bytes: zipDocs(rows, artifact, overview, job.failures, savedSupporting(path.join(jobDir(id),'download.zip'))) };
      }
      return { job, path: path.join(jobDir(id), 'download.zip') };
    },
  };
}

module.exports = { createJobs, collectReferences };
