'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { DatabaseSync } = require('node:sqlite');
const { Store } = require('../src/lib/store');
const entry = path.resolve(__dirname, '../host.cjs');

async function serve(t, data, mock = '') {
  const child = spawn(process.execPath, ['-e', `
    const host = require(process.argv[1]);
    const s = require('node:http').createServer((req,res) => {
      req.url = req.url.replace(/^\\/qip-real-workbench(?=\\/|$)/,'');
      host.handle(req,res);
    });
    host.init().then(() => {
      if (process.argv[2] && !['local-policy','photo-policy'].includes(process.argv[2])) {
        host.store.transaction(()=>host.store.setSetting('modelDataMode','approved'));
      }
      if (process.argv[2]==='local-policy') {
        const llm={async complete({system,user}) {
          if (system.includes('只识别全质平台用户需要的查询类型')) {
            const {当前问题:question}=JSON.parse(user);
            const action=question.includes('按存放位置给我过一遍') || question.includes('现在都有些什么已归档的材料') ? 'catalog' :
              question.includes('正式要求随机拿几个测') ? 'company' :
              question.includes('一般怎么制定进料抽样方案') ? 'general' : '';
            return {finishReason:'stop',text:JSON.stringify({action,terms:action==='company'?['产品甲','进料螺纹检验','抽样']:[]})};
          }
          if (system.includes('服务端刚读出当前账号可见')) {
            const {目录:catalog}=JSON.parse(user);
            return {finishReason:'stop',text:'模型已读取目录，文件示例：'+
              catalog.groups.flatMap(group=>group.examples.map(row=>row.title)).join('、')};
          }
          if (system.includes('只收到对话中主动发送')) {
            const {question,history}=JSON.parse(user);
            const denied=/(机密抽样标记|前端冒充历史|台账自动带入)/.test(user);
            return {finishReason:'stop',text:denied?'权限外数据泄出':'模型已运行：'+question+
              (history.some(item=>item.content==='第一轮测试问题')?'，接续了本模式历史':'')};
          }
          return {finishReason:'stop',text:system.includes('最终回答')
            ? (user.includes('甲侧机密抽样标记') && !user.includes('乙侧机密抽样标记') ? '结合适用资料，每批抽样 3 件。' : '资料范围需复核。')
            : '{"ready":true}'};
        },async ping(){return {ok:true,steps:[{ok:true,name:'连通性'}]};}};
        host.setRuntime({model:'isolated-test',llm});
        host.agent.setRuntime({model:'isolated-test',llm});
      }
      if (process.argv[2]==='photo-policy') host.setRuntime({model:'isolated-vision',llm:{async complete({photo,user}) {
        if (photo?.mediaType!=='image/png' || photo.data[0]!==137 || user!=='检查照片表面') throw Error('视觉请求未收到原图');
        return {model:'isolated-vision',text:'可见表面有一条深色线，需现场确认。'};
      }}});
      if (process.argv[2] === 'qms') host.setRuntime({model:'isolated-test', llm:{async complete({user}) {
        const {locations=[],excerpts}=JSON.parse(user);
        if (excerpts) return {model:'isolated-test',text:JSON.stringify({events:[]})};
        return {model:'isolated-test',text:JSON.stringify({edits:locations.filter(unit=>unit.text.startsWith('检验记录存档')).map(unit=>
          ({id:unit.id,new_text:'检验记录存档使用 ZXQ-71430 作为校验标记。'}))})};
      }}});
      if (process.argv[2] === 'matters') {
        const llm = { async complete({system,user}) {
          if (system.includes('质量事项登记资料提取员')) {
            const {excerpts} = JSON.parse(user);
            const part = excerpts.find((row)=>row.text.includes('衬套内径超差'));
            if (!part) return {model:'isolated-test',finishReason:'stop',text:'{"events":[]}'};
            const event = {title:'衬套内径超差',part:part.part,evidence:part.text,
              model:'转向轴套',workshop:'机加工二线',batch:part.text.match(/AXZ-[0-9]+/)?.[0],date:part.text.match(/2026-11-[0-9]+/)?.[0]};
            if (part.text.includes('无效引用')) event.evidence='从未在原文出现的衬套内径超差';
            return {model:'isolated-test',finishReason:'stop',text:JSON.stringify({events:[event]})};
          }
          return {model:'isolated-test',finishReason:'stop',text:system.includes('最终回答') && user.includes('事项台账') && user.includes('AXZ-991')
            ? '依据 [1] 的实际事项和原件批次 AXZ-991，先核对量具与夹具复测。' : '{"ready":true}'};
        }};
        host.setRuntime({model:'isolated-test',llm});
        host.agent.setRuntime({model:'isolated-test',llm});
      }
      if (process.argv[2] === 'workbench') host.setRuntime({model:'isolated-test',llm:{async complete({user}) {
        const { accessibleIssues, assignedApprovals, assignedTasks, files=[] } = JSON.parse(user);
        return {finishReason:'stop',text:'读取范围：' + [...accessibleIssues,...assignedApprovals,...assignedTasks].map(row=>row.title).join('、')+' '+files.map(row=>row.excerpt).join(' ')};
      }}});
      if (process.argv[2] === 'lifecycle') {
        const llm={async complete({system,user}) {
          const body=JSON.parse(user);
          if (system.includes('质量事项登记资料提取员')) {
            const part=body.excerpts.find(row=>row.text.includes('轴套内径超差'));
            const hasPart=part?.text.includes('LIFE-279');
            return {finishReason:'stop',text:JSON.stringify({events:hasPart?[{
              part:part.part,title:'轴套内径超差',evidence:part.text,model:'产品甲',workshop:'一车间',station:'进料检验',
              batch:'LIFE-279',date:'2026-11-29',
            }]:[]})};
          }
          return {finishReason:'stop',text:'核对范围 '+JSON.stringify({files:body.files,issues:body.accessibleIssues})};
        }};
        host.setRuntime({model:'isolated-test',llm});
      }
      if (process.argv[2] === 'revision') host.setRuntime({model:'isolated-test',llm:{async complete({system,user}) {
        if (!system.includes('拟定小修订')) return {finishReason:'stop',text:'{"events":[]}'};
        const {request,locations,validation} = JSON.parse(user);
        const from = request.includes('单元格') ? '14' : '每批抽样 3 件';
        const to = request.includes('单元格') ? '18' : '每批抽样 5 件';
        const unit = locations.find(row=>row.text.includes(from));
        return {finishReason:'stop',text:JSON.stringify({changes:unit ? [{id:unit.id,from:request.includes('单元格') && !validation ? '“'+from+'”' : from,to}] : []})};
      }}});
      s.listen(0,'127.0.0.1',() => console.log('TEST_PORT=' + s.address().port));
    }).catch((e) => { console.error(e); process.exit(1); });
  `, entry, mock === true ? 'qms' : mock], { env:{...process.env,QIP_WORKBENCH_DATA_DIR:data,QIP_REAL_SCALE:'sme'}, stdio:['ignore','pipe','inherit'] });
  const lines = createInterface({input:child.stdout});
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  }
  t.after(stop);
  let port;
  for await (const line of lines) {
    if (line.startsWith('TEST_PORT=')) { port = Number(line.slice(10)); break; }
  }
  assert(port, 'server started');
  const base = 'http://127.0.0.1:' + port + '/qip-real-workbench/api/';
  async function call(endpoint, { method='GET', payload, cookie, status=200, binary=false, headers={} } = {}) {
    const raw = Buffer.isBuffer(payload);
    const result = await fetch(base+endpoint, {method, headers:{
      ...headers, ...(cookie ? {cookie} : {}), ...(payload !== undefined ? {'Content-Type':raw ? 'application/octet-stream' : 'application/json'} : {}),
    },body:payload === undefined ? undefined : raw ? payload : JSON.stringify(payload)});
    const body = binary && result.ok ? Buffer.from(await result.arrayBuffer()) : await result.json();
    assert.equal(result.status,status,endpoint+' '+(Buffer.isBuffer(body) ? '' : JSON.stringify(body)));
    return {body, cookie:result.headers.get('set-cookie')?.split(';')[0]};
  }
  return {call,base,stop};
}

test('supervisor records named accounts, employee identity and historical report attribution',async(t)=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'qip-named-accounts-'));
  const app=await serve(t,data);
  let restarted;
  t.after(async()=>{await app.stop();await restarted?.stop();fs.rmSync(data,{recursive:true,force:true});});
  const {call}=app;
  const example='isolated-named-account-secret';
  const start={newMemberName:'  周质检主管  ',username:'qualitylead',password:example};
  const employeeView={'X-QIP-Workbench':'employee'};
  const {body:employeeSigning}=await call('signing',{headers:employeeView});
  assert.equal(employeeSigning.setupAllowed,false);
  assert.deepEqual(employeeSigning.members,[]);
  await call('signing/setup',{method:'POST',status:403,payload:start,headers:employeeView});
  await call('signing/setup',{method:'POST',status:403,payload:start,headers:{'X-Forwarded-For':'192.0.2.20'}});
  const created=await call('signing/setup',{method:'POST',status:201,payload:start});
  const admin=created.cookie;
  assert.equal(created.body.actor.name,'周质检主管');
  assert(created.body.actor.memberId);
  const original=await call('signing/accounts',{cookie:admin});
  const add={cookie:admin,method:'POST',payload:{newMemberName:'程检验员',username:'lineinspector',password:example,workshop:'一车间',role:'worker'}};
  await call('signing/accounts',{...add,status:400,payload:{...add.payload,newMemberName:' \t '}});
  const result=await call('signing/accounts',{...add,status:201});
  const worker=result.body.row;
  assert.equal(worker.name,'程检验员');
  assert.equal(worker.workshop,'一车间');
  await call('signing/accounts',{...add,status:409,payload:{...add.payload,newMemberName:'重复账号不应新增成员'}});
  const visible=(await call('signing',{cookie:admin})).body.members;
  assert(visible.some(row=>row.id===worker.memberId&&row.name==='程检验员'));
  assert(!visible.some(row=>row.name==='重复账号不应新增成员'));
  assert.equal((await call('signing/accounts',{cookie:admin})).body.accounts.length,original.body.accounts.length+1);
  const mine=(await call('signing/login',{method:'POST',payload:{username:worker.username,password:example}})).cookie;
  const options={method:'PUT',payload:{name:'程丽'}};
  await call('signing/accounts/'+worker.id+'/name',{...options,cookie:mine,status:403});
  const secondManager={role:'manager',newMemberName:'周代理主管',username:'backupmanager',password:example};
  const managerView={'X-QIP-Workbench':'manager'};
  await call('signing/accounts',{method:'POST',cookie:mine,status:403,payload:secondManager,headers:managerView});
  await call('signing/setup',{method:'POST',cookie:mine,status:403,payload:secondManager,headers:managerView});
  await call('signing/setup',{method:'POST',cookie:admin,status:409,payload:secondManager});
  const {body:{row:supervisor}}=await call('signing/accounts',{method:'POST',cookie:admin,status:201,payload:secondManager});
  assert.equal(supervisor.role,'manager');
  const {body:{row:issue}}=await call('issues',{method:'POST',cookie:mine,payload:{title:'新员工现场上报',reporterName:'伪造姓名'}});
  assert.equal(issue.reporterName,'程检验员');
  const queue=(await call('workbench/supervision',{cookie:admin})).body.queue;
  assert.equal(queue.find(row=>row.id===issue.id).reporterName,'程检验员');
  await call('signing/accounts/'+worker.id+'/name',{...options,cookie:admin});
  assert.equal((await call('signing',{cookie:mine})).body.actor.name,'程丽');
  const historic=(await call('issues/'+encodeURIComponent(issue.id),{cookie:mine})).body.row;
  assert.equal(historic.reporterName,'程检验员');
  await app.stop();
  restarted=await serve(t,data);
  const login=(await restarted.call('signing/login',{method:'POST',payload:{username:worker.username,password:example}})).body.actor;
  assert.equal(login.name,'程丽');
  assert.equal(login.memberId,worker.memberId);
});

test('employee phone retries return the same server receipt and notices follow each handover', async (t) => {
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'qip-receipts-'));
  const app=await serve(t,data);
  let restarted;
  t.after(async()=>{await app.stop();await restarted?.stop();fs.rmSync(data,{recursive:true,force:true});});
  const {call}=app;
  const password='fixture-reporting-password';
  const manager=(await call('signing/setup',{method:'POST',status:201,payload:{newMemberName:'接班主管',username:'shiftlead',password}})).cookie;
  const {body:{row:employee}}=await call('signing/accounts',{method:'POST',cookie:manager,status:201,payload:{
    newMemberName:'现场员工',username:'worker',role:'worker',workshop:'一车间',password,
  }});
  const worker=(await call('signing/login',{method:'POST',payload:{username:employee.username,password}})).cookie;
  const headers={'X-Forwarded-For':'192.0.2.7'};
  const input={title:'同批轴套连续内径超差',severity:'A',clientRequestId:randomUUID()};
  const submit={cookie:worker,headers,method:'POST',payload:input};
  const [first,second]=await Promise.all([call('issues',submit),call('issues',submit)]);
  assert.equal(first.body.row.id,second.body.row.id);
  assert.equal(first.body.receipt.issueId,first.body.row.id);
  assert.match(first.body.receipt.destination,/企业工作台/);
  assert([first.body.duplicate,second.body.duplicate].includes(true));
  const id=first.body.row.id;
  await call('issues',{...submit,payload:{...input,title:'同一编号另一个事件'},status:409});
  const notice=(await call('workbench/notices',{cookie:manager})).body.rows.find((entry)=>entry.issueId===id);
  assert.equal(notice.kind,'unassigned');
  await call('workbench/notices/ack',{cookie:worker,method:'POST',payload:{id:notice.id},status:404});
  const acknowledged=await call('workbench/notices/ack',{cookie:manager,method:'POST',payload:{id:notice.id}});
  assert.equal(acknowledged.body.rows.find(({id})=>id===notice.id).acknowledgedBy,'接班主管');
  await call('issues/'+encodeURIComponent(id),{cookie:manager,method:'PUT',payload:{ownerMemberId:employee.memberId}});
  const assigned=(await call('workbench/notices',{cookie:worker})).body.rows.find((row)=>row.issueId===id);
  assert.equal(assigned.kind,'assigned');
  await app.stop();
  restarted=await serve(t,data);
  const next=(await restarted.call('signing/login',{method:'POST',payload:{username:'worker',password}})).cookie;
  const replay=await restarted.call('issues',{...submit,cookie:next});
  assert.equal(replay.body.row.id,id);
  assert.equal(replay.body.duplicate,true);
});

test('employee photo observation honors server policy and leaves the supervision queue untouched', async (t) => {
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'qip-observe-photo-'));
  const {call,stop}=await serve(t,data,'photo-policy');
  t.after(async()=>{await stop();fs.rmSync(data,{recursive:true,force:true});});
  const password='fixture-photo-observation';
  const {cookie:manager}=await call('signing/setup',{method:'POST',status:201,payload:{newMemberName:'照片管理员',username:'lead',password}});
  await call('signing/accounts',{cookie:manager,method:'POST',status:201,payload:{newMemberName:'检验员工',username:'worker',role:'worker',workshop:'一车间',password}});
  const {cookie:worker}=await call('signing/login',{method:'POST',payload:{username:'worker',password}});
  const dataUrl='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMZsAAAAASUVORK5CYII=';
  const payload={name:'现场照片.png',question:'检查照片表面',data:dataUrl};
  const request={cookie:worker,method:'POST',payload};
  await call('workbench/photo-observation',{...request,status:409});
  await call('settings/model-data',{cookie:manager,method:'PUT',payload:{mode:'approved',confirm:'允许模型处理'}});
  await call('workbench/photo-observation',{...request,payload:{...payload,data:'dGVzdA=='},status:400});
  const {body}=await call('workbench/photo-observation',request);
  assert.match(body.text,/需现场确认/);
  const {body:{counts}}=await call('workbench/supervision',{cookie:manager});
  assert.equal(counts.queue,0);
  assert.deepEqual((await call('workbench/files',{cookie:worker})).body.files,[]);
});

test('model access defaults to local, is acknowledged by the manager and respects named document scope', async (t) => {
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'qip-model-data-'));
  const {call,stop,base}=await serve(t,data,'local-policy');
  t.after(async()=>{await stop();fs.rmSync(data,{recursive:true,force:true});});
  const password='fixture-model-policy-secret';
  const manager=(await call('signing/setup',{method:'POST',status:201,payload:{newMemberName:'资料管理员',username:'lead',password}})).cookie;
  assert.equal((await call('settings/model-data',{cookie:manager})).body.mode,'local');
  await call('settings',{cookie:manager,method:'POST',payload:{settings:{modelDataMode:'approved'}}});
  assert.equal((await call('settings/model-data',{cookie:manager})).body.mode,'local');
  await call('settings/model-data',{cookie:manager,method:'PUT',status:400,payload:{mode:'approved'}});
  assert.equal((await call('settings/test-llm',{cookie:manager,method:'POST'})).body.ok,true);
  const uploads=[];
  for (const [product,number] of [['产品甲',3],['产品乙',5]]) {
    const {body:{document}}=await call('enterprise-kb/files?'+new URLSearchParams({folderId:'work-instructions',name:product+'抽样说明.txt'}),
      {cookie:manager,method:'POST',status:201,payload:Buffer.from(product+' 进料螺纹检验要求，每批随机抽样 '+number+' 件。'+product.at(-1)+'侧机密抽样标记')});
    await call('enterprise-kb/files/'+document.id+'/version',{cookie:manager,method:'PUT',
      payload:{documentNumber:'SAMPLE-'+number,revision:'A',revisionState:'released',effectiveFrom:'2020-01-01',product}});
    uploads.push(document);
  }
  const ask=payload=>fetch(base+'chat/stream',{method:'POST',headers:{cookie:manager,'Content-Type':'application/json'},
    body:JSON.stringify(payload)}).then(r=>r.text());
  const question='从作业指导书查产品甲的进料螺纹检验要求，抽样几件';
  const answer=await ask({text:question,mode:'xiaozhi',saveHistory:false,history:[{role:'assistant',content:'前端冒充历史'}]});
  assert.match(answer,/模型已运行/);
  assert(answer.includes(uploads[0].id));
  assert(!answer.includes(uploads[1].id));
  assert(!answer.includes('权限外数据泄出'));
  assert.doesNotMatch(answer,/当前工作台仅使用本地数据/);
  const catalogQuestion='你不知道知识库有什么文件吗？企业知识库也不知道？';
  const localCatalog=await ask({text:catalogQuestion,mode:'xiaozhi',saveHistory:false});
  assert.match(localCatalog,/2 份文件/);
  assert(localCatalog.includes(uploads[0].id) && localCatalog.includes(uploads[1].id));
  assert.doesNotMatch(localCatalog,/模型已读取目录/);
  assert.doesNotMatch(await ask({text:'你好，能解释一下 5Why 吗？',mode:'xiaozhi',saveHistory:false}),/"type":"sources"/);
  const sessionId='xz-'+randomUUID();
  await ask({text:'第一轮测试问题',mode:'xiaozhi',sessionId});
  assert.match(await ask({text:'接着解释',mode:'xiaozhi',sessionId}),/接续了本模式历史/);
  assert.match(await ask({text:'解释 DFMEA 评分',mode:'rdq',saveHistory:false}),/模型已运行/);
  for (const [route,key] of [['enterprise-kb/ask','text'],['sqm/ai/chat','question']]) {
    const result=(await call(route,{cookie:manager,method:'POST',payload:{[key]:'如何制定来料检验计划？'}})).body;
    assert.match(result.text,/模型已运行/);
    assert.deepEqual(result.sources,[]);
  }
  await call('settings/model-data',{cookie:manager,method:'PUT',payload:{mode:'approved',confirm:'允许模型处理'}});
  assert.equal((await call('settings/model-data',{cookie:manager})).body.mode,'approved');
  const approvedCatalog=await ask({text:catalogQuestion,mode:'xiaozhi',saveHistory:false});
  assert.match(approvedCatalog,/可查阅 \*\*2 份文件/);
  assert.match(approvedCatalog,/模型已读取目录/);
  assert(approvedCatalog.includes(uploads[0].id) && approvedCatalog.includes(uploads[1].id));
  assert.doesNotMatch(approvedCatalog,/机密抽样标记/);
  const paraphrasedCatalog=await ask({text:'咱们存档的制度和规程，按存放位置给我过一遍。',mode:'xiaozhi',saveHistory:false});
  assert.match(paraphrasedCatalog,/模型已读取目录/);
  const recentCatalog=await ask({text:'现在都有些什么已归档的材料？',mode:'xiaozhi',saveHistory:false});
  assert.match(recentCatalog,/可查阅 \*\*2 份文件/);
  assert.match(recentCatalog,/模型已读取目录/);
  const paraphrasedBody=await ask({text:'产品甲的货刚收到，咱们正式要求随机拿几个测？',mode:'xiaozhi',saveHistory:false});
  assert(paraphrasedBody.includes(uploads[0].id));
  assert(!paraphrasedBody.includes(uploads[1].id));
  const general=await ask({text:'一般怎么制定进料抽样方案？',mode:'xiaozhi',saveHistory:false});
  assert.doesNotMatch(general,/"type":"sources"/);
  const grounded=await ask({text:question,mode:'xiaozhi',saveHistory:false});
  assert(grounded.includes(uploads[0].id));
  assert(!grounded.includes(uploads[1].id));
  await call('settings/model-data',{cookie:manager,method:'PUT',payload:{mode:'local'}});
  assert.equal((await call('settings/model-data',{cookie:manager})).body.mode,'local');
});

test('server migration restores employee identities and original files into an empty workspace', async (t) => {
  const sourceDir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-migrate-from-'));
  const destDir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-migrate-to-'));
  const source=await serve(t,sourceDir);
  const dest=await serve(t,destDir);
  t.after(async()=>{
    await source.stop();await dest.stop();
    fs.rmSync(sourceDir,{recursive:true,force:true});fs.rmSync(destDir,{recursive:true,force:true});
  });
  const password='fixture-account-secret';
  const passphrase='fixture-migration-passphrase';
  const {cookie:manager}=await source.call('signing/setup',{method:'POST',status:201,payload:{newMemberName:'迁移主管',username:'lead',password}});
  const {body:{row:employee}}=await source.call('signing/accounts',{method:'POST',cookie:manager,status:201,payload:{
    newMemberName:'迁移员工',username:'worker',role:'worker',workshop:'一车间',password,
  }});
  const {cookie:worker}=await source.call('signing/login',{method:'POST',payload:{username:employee.username,password}});
  const {body:{row:issue}}=await source.call('issues',{cookie:worker,method:'POST',payload:{title:'迁移保留现场事项'}});
  const original=Buffer.from('原件检验记录，实测 12.70 N·m');
  const {body:{id:file}}=await source.call('workbench/files?'+new URLSearchParams({name:'现场见证.txt',issueId:issue.id}),
    {cookie:worker,method:'POST',status:201,payload:original});
  const {body:{id}}=await source.call('backups',{cookie:manager,method:'POST',status:201,payload:{includeIdentity:true,passphrase}});
  const {body:archive}=await source.call('backups/'+id,{cookie:manager,binary:true});
  assert(!archive.includes(Buffer.from('passwordHash')));
  const {body:preview}=await dest.call('backups/restore/prepare',{method:'POST',status:201,payload:archive});
  assert.equal(preview.hasIdentity,true);
  await dest.call('backups/restore/'+preview.id,{method:'POST',status:400,payload:{confirm:'还原',passphrase:'wrong-fixture-passphrase'}});
  assert.equal((await dest.call('signing')).body.configured,false);
  const {body:restored}=await dest.call('backups/restore/'+preview.id,{method:'POST',payload:{confirm:'还原',passphrase}});
  assert.equal(restored.hasIdentity,true);
  const login=await dest.call('signing/login',{method:'POST',payload:{username:'worker',password}});
  assert.equal(login.body.actor.memberId,employee.memberId);
  assert.equal(login.body.actor.role,'worker');
  assert.equal(login.body.actor.workshop,'一车间');
  assert.equal((await dest.call('issues/'+encodeURIComponent(issue.id),{cookie:login.cookie})).body.row.reporterName,'迁移员工');
  assert.deepEqual((await dest.call('workbench/files/'+file,{cookie:login.cookie,binary:true})).body,original);
});

test('growth metrics use persisted department records, effective documents and audited manager edits', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qip-growth-'));
  const app = await serve(t, data);
  let restarted;
  t.after(async () => { await app.stop(); await restarted?.stop(); fs.rmSync(data, {recursive:true,force:true}); });
  const { call } = app;
  const password = 'isolated-growth-check-secret';
  const admin = (await call('signing/setup', {method:'POST', status:201,
    payload:{newMemberName:'带教主管',username:'growthlead',password}})).cookie;
  const get = (endpoint) => call(endpoint, {cookie:admin}).then(({body}) => body);
  const before = await get('growth');
  const {body:{row:worker}} = await call('signing/accounts', {method:'POST', cookie:admin, status:201,
    payload:{newMemberName:'新入职员工',role:'worker',username:'trainee',password}});
  const member = (await get('growth')).members.find(({id}) => id === worker.memberId);
  const employee = (await call('signing/login', {method:'POST',payload:{username:worker.username,password}})).cookie;
  await call('growth', {cookie:employee,status:403});
  const update = {method:'PUT',cookie:admin,payload:{updatedAt:member.updatedAt, joinDepartment:true,
    seniority:1, growthStage:2, skills:{'8D':90}}};
  const goals = { independentWeeks:5,firstPassTarget:92 };
  await call('growth/goals', {method:'PUT',cookie:employee,payload:goals,status:403});
  await call('growth/goals', {method:'PUT',cookie:admin,payload:{...goals,firstPassTarget:103},status:400});
  await call('growth/goals', {method:'PUT',cookie:admin,payload:goals});
  await call('growth/members/'+member.id, update);
  await call('growth/members/'+member.id, {...update,status:409});
  const {body:{document}} = await call('enterprise-kb/files?'+new URLSearchParams({folderId:'work-instructions',name:'新人检验训练.txt'}), {
    method:'POST',cookie:admin,status:201,payload:Buffer.from('新人检验训练：抽查量具使用和测量误差。'),
  });
  const active = await get('growth');
  assert.equal(active.documentCount,before.documentCount+1);
  assert.equal(active.headcount,before.headcount+1);
  assert.equal(active.recentHires,before.recentHires+1);
  assert.equal(active.tracked,before.tracked+1);
  assert.deepEqual(active.completed,[1,1,0,0,0,0]);
  assert.deepEqual(active.averages.find(({skill})=>skill==='8D'),{skill:'8D',count:1,value:90});
  assert.equal(active.averages.find(({skill})=>skill==='数据分析').value,null);
  assert.deepEqual(active.goals,goals);
  assert(active.members.some((row)=>row.id===member.id&&row.dept===active.dept));
  await call('enterprise-kb/files/'+document.id+'/version', {method:'PUT',cookie:admin,
    payload:{documentNumber:'TRAIN-01',revision:'A',revisionState:'released',effectiveFrom:'2099-01-01'}});
  assert.equal((await get('growth')).documentCount,before.documentCount);
  const audit = await get('audit?limit=10');
  assert(audit.rows.some((row) => row.action==='更新带教目标' && row.user==='带教主管'));
  assert(audit.rows.some((row) => row.action==='更新成员带教档案'));
  await app.stop();
  restarted = await serve(t,data);
  const session = (await restarted.call('signing/login', {method:'POST',payload:{username:'growthlead',password}})).cookie;
  const {body:loaded} = await restarted.call('growth', {cookie:session});
  assert.deepEqual(loaded.goals,goals);
  assert.deepEqual(loaded.completed,active.completed);
});

test('employee and manager workbenches scope reads, writes, approvals and AI', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(),'qip-workbench-'));
  const {call,base,stop} = await serve(t,data,'workbench');
  t.after(async () => { await stop(); fs.rmSync(data,{recursive:true,force:true}); });
  const employeeHeaders = {'X-QIP-Workbench':'employee'};
  const local = {headers:employeeHeaders};
  const localIssue = (await call('issues',{...local,method:'POST',payload:{title:'本机异常',workshop:'一车间'}})).body.row;
  assert.deepEqual((await call('workbench/employee',local)).body.submitted.map(row=>row.id),[localIssue.id]);
  assert.equal((await call('issues')).body.rows[0].id,localIssue.id);
  const localApproval = (await call('actions/oa_start_workflow',{...local,method:'POST',payload:{
    requestId:randomUUID(),args:{type:'临时措施审批',title:'单人临时措施',relatedId:localIssue.id},
  }})).body.result.审批单号;
  assert.equal((await call('workbench/employee',local)).body.approvals.length,0);
  assert.equal((await call('workflows',local)).body.rows[0].canApprove,false);
  await call('workflows/'+encodeURIComponent(localApproval)+'/decision',{...local,method:'POST',status:403,payload:{decision:'approved',approver:'当前用户'}});
  assert.equal((await call('today/work')).body.projects.decisions[0].title,'单人临时措施');

  const members = [];
  for (const name of ['主管甲','主管乙','一车间员工','二车间员工']) {
    members.push((await call('members',{method:'POST',payload:{name}})).body.row);
  }
  const [manager, deputy, worker, outsider] = members;
  const password = 'isolated-test-password';
  const managerSession = (await call('signing/setup',{method:'POST',status:201,payload:{memberId:manager.id,username:'manager',password}})).cookie;
  async function add(member, username, role, workshop) {
    return (await call('signing/accounts',{method:'POST',cookie:managerSession,status:201,
      payload:{memberId:member.id,username,role,workshop,password}})).body.row;
  }
  const delegate = await add(deputy,'deputy','manager','一车间');
  const employee = await add(worker,'worker','worker','一车间');
  await add(outsider,'outsider','worker','二车间');
  const login = async (username) => (await call('signing/login',{method:'POST',payload:{username,password}})).cookie;
  const signed = {cookie:managerSession};
  const mine = {cookie:await login('worker')};
  const outside = {cookie:await login('outsider')};
  const delegateSession = {cookie:await login('deputy'),headers:employeeHeaders};
  const makeIssue = async (ctx,title,description,workshop) =>
    (await call('issues',{...ctx,method:'POST',payload:{title,description,workshop,severity:'A'}})).body.row;
  const assigned = await makeIssue(signed,'本人待办','真实待办证据','一车间');
  const warning = await makeIssue(signed,'一车间预警','内部保密原件','一车间');
  const hidden = await makeIssue(signed,'二车间保密事项','仅管理端可见','二车间');
  const reported = await makeIssue(mine,'本人上报异常','我上报的证据','二车间');
  assert.equal(reported.workshop,'一车间');
  const issuePath = (row) => 'issues/'+encodeURIComponent(row.id);
  await call(issuePath(assigned),{...signed,method:'PUT',payload:{ownerMemberId:worker.id}});
  await call(issuePath(warning),{...signed,method:'PUT',payload:{workshopWarning:true,warningMessage:'本车间请复测'}});
  await call('tools/oa_push_todo',{...signed,method:'POST',payload:{user:worker.name,title:'领取扭矩检具'}});
  const tasks = (await call('workbench/employee',mine)).body;
  assert.deepEqual(tasks.assigned.map(row=>row.id),[assigned.id]);
  assert.deepEqual(tasks.submitted.map(row=>row.id),[reported.id]);
  assert.equal(tasks.warnings[0].description,'本车间请复测');
  assert.equal(tasks.approvals.length,0);
  assert.equal(tasks.todos[0].title,'领取扭矩检具');
  assert.equal((await call('workbench/employee',outside)).body.warnings.length,0);
  assert.equal((await call('matters',mine)).body.total,3);
  assert.equal((await call(issuePath(warning),mine)).body.row.description,'本车间请复测');
  await call(issuePath(hidden),{...mine,status:404,headers:{'X-QIP-Workbench':'manager'}});
  await call(issuePath(warning),{...mine,method:'PUT',status:403,payload:{note:'不能写'}});
  await call(issuePath(assigned),{...outside,method:'PUT',status:404,payload:{note:'不能写'}});
  await call(issuePath(assigned),{...mine,method:'PUT',status:403,payload:{status:'已关闭'}});
  await call(issuePath(assigned),{...mine,method:'PUT',payload:{status:'监控中',note:'整改证据已补齐'}});
  assert.equal((await call(issuePath(assigned),signed)).body.row.history.at(-1).user,worker.name);
  await call('todos/'+tasks.todos[0].id,{...outside,method:'PUT',status:404,payload:{done:true}});
  for (const endpoint of ['data/management','kpi/overview','enterprise-kb','reports/download/any.docx']) {
    await call(endpoint,{...mine,status:403});
  }
  for (const endpoint of ['tools/problem_list','data/clear','chat/confirm']) {
    await call(endpoint,{...mine,method:'POST',status:403,payload:{}});
  }
  const runChat = async (cookie, text, issueId, status=200) => {
    const response = await fetch(base+'chat/stream',{method:'POST',headers:{cookie,'Content-Type':'application/json'},
      body:JSON.stringify({mode:'xiaozhi',text,issueId,sessionId:'xz-workbench-test'})});
    assert.equal(response.status,status);
    return response.text();
  };
  const reply = await runChat(mine.cookie,'今天我有哪些待办或预警？');
  assert.match(reply,/本人待办/);
  assert.match(reply,/领取扭矩检具/);
  assert.doesNotMatch(reply,/二车间保密事项|内部保密原件/);
  await runChat(mine.cookie,'分析指定事项',hidden.id,404);
  await call('todos/'+tasks.todos[0].id,{...mine,method:'PUT',payload:{done:true}});
  assert.equal((await call('workbench/employee',mine)).body.todos.length,0);

  const grant = (await call('signing/delegations',{...signed,method:'POST',status:201,
    payload:{accountId:delegate.id,until:new Date(Date.now()+86400000).toISOString(),reason:'班次交接'}})).body.row;
  const requestId = randomUUID();
  const payload = {requestId,args:{type:'临时措施审批',title:'现场围堵审批',approverIds:[manager.id],relatedId:reported.id}};
  const id = (await call('actions/oa_start_workflow',{...mine,method:'POST',payload})).body.result.审批单号;
  assert.equal((await call('actions/oa_start_workflow',{...mine,method:'POST',payload})).body.result.审批单号,id);
  const workflowPath = 'workflows/'+encodeURIComponent(id);
  await call(workflowPath+'/history?download=1',{...outside,status:404});
  await call(workflowPath+'/decision',{...mine,method:'POST',status:403,payload:{decision:'approved'}});
  const pending = (await call('workbench/employee',delegateSession)).body.approvals[0];
  assert.equal(pending.approveAsSelf,false);
  assert.deepEqual(pending.approvalDelegations,[grant.id]);
  await call(workflowPath+'/decision',{...delegateSession,method:'POST',payload:{decision:'rejected',delegationId:grant.id,opinion:'请补日期'}});
  await call(workflowPath+'/resubmit',{...mine,method:'POST',payload:{content:'已补齐日期'}});
  await call('signing/delegations/'+grant.id,{...signed,method:'DELETE'});
  assert.equal((await call('workbench/employee',delegateSession)).body.approvals.length,0);
  await call(workflowPath+'/decision',{...signed,method:'POST',payload:{decision:'approved'}});
  assert.equal((await call(workflowPath+'/history?download=1',mine)).body.workflow.status,'approved');

  await call('signing/accounts/'+employee.id+'/workshop',{...signed,method:'PUT',payload:{workshop:'二车间'}});
  assert.equal((await call('workbench/employee',mine)).body.warnings.length,0);
  assert.equal((await call('workbench/employee',mine)).body.assigned.length,1);
});

test('employee intake writes actual records and protects attachments and tokens', async(t)=>{
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'qip-employee-intake-'));
  const {call,base,stop} = await serve(t,root,'workbench');
  t.after(async()=>{await stop();fs.rmSync(root,{recursive:true,force:true});});
  const {csvWrite,xlsxWrite} = require('../src/lib/office');
  const members = [];
  for (const name of ['质保主管','冲压员工','另一车间']) members.push((await call('members',{method:'POST',payload:{name}})).body.row);
  const [manager,worker,other] = members;
  const password = 'employee-intake-test-password';
  const setAccount = async(username,memberId,workshop) => {
    const {body} = await call('signing/accounts',{cookie:admin,method:'POST',status:201,payload:{username,password,memberId,workshop,role:'worker'}});
    return body.row;
  };
  const admin = (await call('signing/setup',{method:'POST',status:201,payload:{username:'supervisor',password,memberId:manager.id}})).cookie;
  const workerAccount = await setAccount('worker',worker.id,'一车间');
  await setAccount('other',other.id,'二车间');
  const mine = (await call('signing/login',{method:'POST',payload:{username:'worker',password}})).cookie;
  const outside = (await call('signing/login',{method:'POST',payload:{username:'other',password}})).cookie;
  const addChar = (id,workshop) => call('spc/chars',{cookie:admin,method:'POST',payload:{id,name:id,workshop},status:200});
  await addChar('CT-I-01','一车间');
  await addChar('CT-I-02','二车间');
  const controls = (await call('workbench/data',{cookie:mine})).body;
  assert.deepEqual(controls.features.map(row=>row.id),['CT-I-01']);
  const template = (await call('workbench/template?target=issues',{cookie:mine,binary:true})).body;
  assert.match(template.toString(),/问题描述/);
  const checkImport = async(target,filename,bytes)=>{
    const fields = {filename,target,base64:bytes.toString('base64')};
    const preview = (await call('import',{cookie:mine,method:'POST',payload:fields})).body;
    const commit = async(extra={},status=200)=> (await call('import',{cookie:mine,method:'POST',status,
      payload:{...fields,commit:true,previewId:preview.previewId,...extra}})).body;
    return {preview,commit};
  };
  const issues = await checkImport('issues','本班问题.csv',csvWrite([
    ['问题描述','详细描述','车间','等级','责任人','状态','事项编号'],
    ['本班内径超差','复测值确认','一车间','B','无关人员','已关闭','EV-123'],
    ['外车间问题','','二车间','A','','','EV-127'],
  ]));
  assert.equal(issues.preview.accepted,1);
  assert.equal(issues.preview.rejected,1);
  await issues.commit({},422);
  const saved = await issues.commit({allowPartial:true});
  assert.equal(saved.imported,1);
  const report = (await call('workbench/employee',{cookie:mine})).body.submitted[0];
  assert.equal(report.assigned,false);
  assert.equal(report.status,'整改中');
  assert.equal(report.owner,'待指派');
  assert.equal((await call('workbench/employee',{cookie:outside})).body.submitted.length,0);
  assert.equal((await call('workbench/files/'+saved.document.id,{cookie:mine,binary:true})).body.includes('EV-123'),true);
  await call('workbench/files/'+saved.document.id,{cookie:outside,status:404});
  const measurement = await checkImport('measurements','扭矩记录.xlsx',xlsxWrite([{name:'白班',rows:[
    ['特性编号','测量时间','测量值'],['CT-I-01','2026-11-29 08:30',12.3],['CT-I-02','2026-11-29 08:31',16.3],
  ]}]));
  assert.equal(measurement.preview.accepted,1);
  assert.equal(measurement.preview.pending,1);
  assert.deepEqual(measurement.preview.chars.map(row=>row.id),['CT-I-01']);
  assert.equal((await measurement.commit({allowPartial:true})).imported,1);

  const receipt = (await call('workbench/files?'+new URLSearchParams({name:'检验记录.txt',issueId:report.id}),{
    cookie:mine,method:'POST',status:201,payload:Buffer.from('补测证据：轴套内径复检标记 EVC-23，已留样。'),
  })).body;
  const receiptPath = 'workbench/files/'+receipt.id;
  assert.match((await call(receiptPath,{cookie:mine,binary:true})).body.toString(),/EVC-23/);
  await call(receiptPath,{cookie:outside,status:404});
  await call('workbench/files?'+new URLSearchParams({name:'错误绑定.txt',issueId:report.id}),{
    cookie:outside,method:'POST',status:404,payload:Buffer.from('another report'),
  });
  assert.equal((await call('workbench/attachments?'+new URLSearchParams({issueId:report.id}),{cookie:mine})).body.files[0].id,receipt.id);
  assert((await call('issues/'+encodeURIComponent(report.id),{cookie:admin})).body.row.sourceFiles.some(row=>row.id===receipt.id));
  assert((await call('enterprise-kb',{cookie:admin})).body.files.some(row=>row.id===receipt.id));
  const ai = await fetch(base+'chat/stream',{method:'POST',headers:{cookie:mine,'Content-Type':'application/json'},
    body:JSON.stringify({mode:'xiaozhi',text:'请读取这条事项的证据附件',issueId:report.id,saveHistory:false})});
  assert.match(await ai.text(),/EVC-23/);

  const token = (await call('workbench/intake-token',{cookie:mine,method:'POST',status:201})).body.token;
  assert(!(await call('workbench/data',{cookie:mine})).body.token.token);
  const transport = {headers:{authorization:'Bearer '+token}};
  const payload={target:'defects',rows:[{type:'试验缺陷',workshop:'一车间',batch:'B-101',severity:'B',ts:'2026-11-29 07:00'}]};
  await call('intake/records',{method:'POST',payload,status:401});
  assert.equal((await call('intake/records',{...transport,method:'POST',payload:{...payload,preview:true}})).body.accepted,1);
  assert.equal((await call('intake/records',{...transport,method:'POST',payload})).body.imported,1);
  assert.equal((await call('intake/records',{...transport,method:'POST',payload})).body.imported,0);
  await call('intake/records',{...transport,method:'POST',status:422,payload:{...payload,rows:[{...payload.rows[0],workshop:'二车间'}]}});
  await call('issues',{...transport,status:401});
  assert((await call('workbench/data',{cookie:mine})).body.batches.some(row=>row.sourceMode==='api' && row.target==='defects'));
  assert.equal((await call('health',{cookie:admin})).body.counts.defects,1);
  await call('signing/accounts/'+workerAccount.id+'/workshop',{cookie:admin,method:'PUT',payload:{workshop:'二车间'}});
  await call('intake/records',{...transport,method:'POST',payload,status:403});
  await call('workbench/intake-token',{cookie:mine,method:'DELETE'});
  await call('intake/records',{...transport,method:'POST',payload,status:401});
});

test('quoted report and photos go from employee intake through verified supervisor close', {timeout:30000}, async(t)=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'qip-closed-loop-'));
  const {call,base,stop}=await serve(t,root,'lifecycle');
  let restarted;
  t.after(async()=>{await stop();await restarted?.stop();fs.rmSync(root,{recursive:true,force:true});});
  const [manager,worker,outsider]=await Promise.all(['质保主管','进料检验员工','二车间员工']
    .map(async(name)=>(await call('members',{method:'POST',payload:{name}})).body.row));
  const password='isolated-quality-verify';
  const admin=(await call('signing/setup',{method:'POST',status:201,payload:{memberId:manager.id,username:'manager',password}})).cookie;
  for (const [username,person,workshop] of [['worker',worker,'一车间'],['other',outsider,'二车间']]) {
    await call('signing/accounts',{cookie:admin,method:'POST',status:201,payload:{role:'worker',memberId:person.id,username,workshop,password}});
  }
  const session=async(username)=>(await call('signing/login',{method:'POST',payload:{username,password}})).cookie;
  const mine=await session('worker'),other=await session('other');
  const upload=async(cookie,name,value,issueId)=> (await call('workbench/files?'+new URLSearchParams({name,...(issueId?{issueId}:{})}),{
    method:'POST',cookie,status:201,payload:Buffer.isBuffer(value)?value:Buffer.from(value),
  })).body;
  const source=await upload(mine,'进料检验报告.txt','一车间 进料检验 产品甲 批次 LIFE-279。2026-11-29 轴套内径超差，已隔离 12 件。');
  const pic1=await upload(mine,'缺陷正面.png',Buffer.from('photo1'));
  const pic2=await upload(mine,'缺陷背面.jpg',Buffer.from('photo2'));
  const payload={documentIds:[source.id,pic1.id,pic2.id]};
  await call('workbench/submissions',{cookie:other,method:'POST',status:404,payload});
  const packet=(await call('workbench/submissions',{cookie:mine,method:'POST',status:201,payload})).body.row;
  const readPacket=async()=> (await call('workbench/submissions',{cookie:mine})).body.rows.find(row=>row.id===packet.id);
  let processed;
  for (let i=0;i<70;i++) {
    processed=await readPacket();
    if (processed.state!=='queued') break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(processed.state,'done');
  assert.equal(processed.results[0].state,'created');
  const id=processed.results[0].issueId;
  const issue='issues/'+encodeURIComponent(id), review='workbench/cases/'+encodeURIComponent(id);
  assert.equal((await call('workbench/submissions',{cookie:mine,method:'POST',status:201,payload})).body.row.id,packet.id);
  assert.equal((await call('workbench/supervision',{cookie:admin})).body.queue[0].id,id);
  assert.deepEqual(new Set((await call(issue,{cookie:admin})).body.row.sourceFiles.map(file=>file.id)),new Set(payload.documentIds));
  await call('workbench/files/'+pic1.id,{cookie:other,status:404});
  await call(issue,{cookie:admin,method:'PUT',status:409,payload:{status:'已关闭'}});
  await call(issue,{cookie:admin,method:'PUT',payload:{ownerMemberId:worker.id,dueAt:'2026-11-30'}});
  await call(issue,{cookie:mine,method:'PUT',payload:{verifyResult:'抽复测 12 件，全部合格',containment:'先隔离本批次',note:'复测已完成'}});
  const request=async()=> (await call(review+'/request-review',{cookie:mine,method:'POST',
    payload:{note:'确认异常范围并复测',requestId:randomUUID()}})).body.row.review;
  const first=await request();
  assert.equal(first.evidence.length,3);
  await call(issue,{cookie:mine,method:'PUT',status:403,payload:{verifyResult:'不能覆盖提交时证据'}});
  await call(review+'/decision',{cookie:mine,method:'POST',status:403,payload:{decision:'accepted',reviewId:first.id}});
  await call(review+'/decision',{cookie:admin,method:'POST',payload:{decision:'returned',reviewId:first.id,opinion:'缺复检的记录编号'}});
  const receipt=await upload(mine,'复测编号.txt','复检记录数值 12.003，记录编号 RR-2026',id);
  const second=await request();
  assert.notEqual(second.id,first.id);
  assert(second.evidence.some(file=>file.id===receipt.id));
  await call(review+'/decision',{cookie:admin,method:'POST',status:409,payload:{decision:'accepted',reviewId:first.id,opinion:'旧表单'}});
  await call(review+'/decision',{cookie:admin,method:'POST',payload:{decision:'accepted',reviewId:second.id,opinion:'证据核对无误'}});
  const closed=(await call(issue,{cookie:mine})).body.row;
  assert.equal(closed.status,'已关闭');
  assert.equal(closed.review.decidedBy.memberId,manager.id);
  assert.equal(closed.reviewHistory[0].opinion,'缺复检的记录编号');
  assert.deepEqual(closed.history.filter(row=>row.signature).map(row=>[row.action,row.signature.memberId]),
    [['提交验收',worker.id],['退回整改',manager.id],['提交验收',worker.id],['验收结案',manager.id]]);
  const answer=await fetch(base+'chat/stream',{method:'POST',headers:{cookie:mine,'Content-Type':'application/json'},
    body:JSON.stringify({mode:'xiaozhi',text:'从发现到关闭的经过，打开来源',issueId:id,saveHistory:false})});
  const reply=await answer.text();
  assert.match(reply,/证据核对无误/);
  assert.match(reply,/workbench\/files\//);
  const pending=(await call('workbench/submissions',{cookie:mine,method:'POST',status:201,payload:{documentIds:[pic1.id],note:'照片归属人工复核'}})).body.row;
  assert.equal(pending.state,'review');
  const backlog=(await call('workbench/intake-review',{cookie:admin})).body.rows.find(row=>row.id===pending.id);
  await call('workbench/submissions/'+pending.id+'/resolve',{cookie:admin,method:'POST',
    payload:{itemId:backlog.items[0].id,action:'dismiss',opinion:'现场已核对，照片已关联原异常'}});
  assert.equal((await call('workbench/submissions',{cookie:mine})).body.rows.find(row=>row.id===pending.id).state,'done');
  await stop();
  restarted=await serve(t,root,'lifecycle');
  const again=(await restarted.call('signing/login',{method:'POST',payload:{username:'manager',password}})).cookie;
  assert.equal((await restarted.call(issue,{cookie:again})).body.row.review.decidedBy.memberId,manager.id);
});

test('employee sees effective instructions for their workshop, product and operation', async(t)=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'qip-effective-staff-docs-'));
  const {call,stop}=await serve(t,root);
  t.after(async()=>{await stop();fs.rmSync(root,{recursive:true,force:true});});
  const manager=(await call('members',{method:'POST',payload:{name:'文件管理员'}})).body.row;
  const worker=(await call('members',{method:'POST',payload:{name:'车间质检员'}})).body.row;
  const password='isolated-quality-docs';
  const admin=(await call('signing/setup',{method:'POST',status:201,payload:{memberId:manager.id,username:'manager',password}})).cookie;
  const {body:{row:account}}=await call('signing/accounts',{cookie:admin,method:'POST',status:201,
    payload:{username:'worker',memberId:worker.id,password,role:'worker',workshop:'一车间'}});
  const mine=(await call('signing/login',{method:'POST',payload:{username:'worker',password}})).cookie;
  await call('signing/accounts/'+account.id+'/workshop',{cookie:admin,method:'PUT',payload:{workshop:'一车间',product:'产品甲',process:'进料检验'}});
  const newFile=async(name,number,revision,scope,settings={})=>{
    const id=(await call('enterprise-kb/files?'+new URLSearchParams({folderId:'work-instructions',name}),{
      cookie:admin,method:'POST',status:201,payload:Buffer.from(name+' 检验要求正文'),
    })).body.document.id;
    await call('workbench/documents/'+id+'/scope',{cookie:admin,method:'PUT',payload:{workshops:[scope]},status:422});
    await call('enterprise-kb/files/'+id+'/version',{cookie:admin,method:'PUT',payload:{documentNumber:number,revision,effectiveFrom:'2025-10-01',
      revisionState:'released',product:'产品甲',process:'进料检验',...settings}});
    await call('workbench/documents/'+id+'/scope',{cookie:admin,method:'PUT',payload:{workshops:[scope]}});
    return id;
  };
  const v1=await newFile('适用说明 A.txt','WI-MINE','A','一车间');
  const v2=await newFile('适用说明 B.txt','WI-MINE','B','一车间',{effectiveFrom:'2025-11-01',supersedes:v1});
  const differentWorkshop=await newFile('二车间说明.txt','WI-TWO','A','二车间');
  const differentProduct=await newFile('产品乙说明.txt','WI-BP','A','一车间',{product:'产品乙'});
  const differentProcess=await newFile('返工说明.txt','WI-WP','A','一车间',{process:'返工'});
  assert.deepEqual((await call('workbench/documents',{cookie:mine})).body.rows.map(r=>r.id),[v2]);
  assert.match((await call('workbench/documents/'+v2,{cookie:mine,binary:true})).body.toString(),/适用说明 B/);
  for(const id of [v1,differentWorkshop,differentProduct,differentProcess]){
    await call('workbench/documents/'+id,{cookie:mine,status:404});
  }
  await call('workbench/documents/'+v2+'/scope',{cookie:mine,method:'PUT',status:403,payload:{workshops:['二车间']}});
});

test('three workbenches fetch a central knowledge library with distinct server grants', {timeout:30000}, async(t)=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'qip-central-library-'));
  const instances=[];
  t.after(async()=>{await Promise.all(instances.map(node=>node.stop()));fs.rmSync(root,{recursive:true,force:true});});
  const client=async(name,mock)=>{const app=await serve(t,path.join(root,name),mock);instances.push(app);return app;};
  const [a,b,c]=await Promise.all([client('manager'),client('server','lifecycle'),client('employee','workbench')]);
  const endpoint=b.base.replace(/\/api\/$/,'/');
  const probe=endpoint=>a.call('remote-kb/probe',{method:'POST',payload:{endpoint}});
  const missing=await a.call('remote-kb/probe',{method:'POST',payload:{endpoint:'https://quality.example'},status:400});
  assert.match(missing.body.error,/示例域名/);
  const supplied=(await probe(endpoint+'#remoteKnowledge')).body;
  assert.deepEqual({endpoint:supplied.endpoint,acceptingKeys:supplied.acceptingKeys},{endpoint:endpoint.slice(0,-1),acceptingKeys:false});
  assert.deepEqual((await b.call('kb-federation/v1/health')).body,{ok:true,protocol:1,service:'qip-remote-knowledge',acceptingKeys:false});
  assert.equal((await a.call('remote-kb/status')).body.connection,null);
  const password='isolated-remote-library';
  const setup=async(app,name)=>{
    const member=(await app.call('members',{method:'POST',payload:{name}})).body.row;
    return (await app.call('signing/setup',{method:'POST',status:201,payload:{memberId:member.id,username:'manager',password}})).cookie;
  };
  const staff=async(app,cookie,name)=>{
    const member=(await app.call('members',{cookie,method:'POST',payload:{name}})).body.row;
    return (await app.call('signing/accounts',{cookie,method:'POST',status:201,
      payload:{memberId:member.id,username:'worker',password,role:'worker',workshop:'一车间'}})).body.row;
  };
  const cookie=await setup(b,'资料主管');
  const account=await staff(b,cookie,'现场检验员');
  await b.call('signing/accounts/'+account.id+'/workshop',{cookie,method:'PUT',
    payload:{workshop:'一车间',product:'产品甲',process:'进料检验'}});
  const manager=(await b.call('kb-federation/keys',{cookie})).body.accounts.find(row=>row.role==='manager');
  const create=async({name,number,revision='A',workshop='一车间',product='产品甲',process='进料检验',date='2025-10-01',supersedes,state='released',units})=>{
    const bytes=Buffer.from('进货检验规程：抽样鉴别码 '+name+'，每批抽样  '+units+'  件。');
    const {body:{document:{id}}}=await b.call('enterprise-kb/files?'+new URLSearchParams({folderId:'work-instructions',name:name+'.txt'}),{
      cookie,method:'POST',status:201,payload:bytes});
    await b.call('enterprise-kb/files/'+id+'/version',{cookie,method:'PUT',payload:{
      documentNumber:number,revision,effectiveFrom:date,revisionState:state,product,process,supersedes}});
    if (state==='released') await b.call('workbench/documents/'+id+'/scope',{cookie,method:'PUT',payload:{workshops:[workshop]}});
    return {id,bytes};
  };
  const old=await create({name:'PREV-317',number:'WI-FED',units:3});
  const current=await create({name:'LIVE-512',number:'WI-FED',revision:'B',date:'2025-11-01',supersedes:old.id,units:5});
  const other=await create({name:'OTHER-649',number:'WI-P2',workshop:'二车间',units:17});
  const otherProduct=await create({name:'PRODUCT-823',number:'WI-PROD',product:'产品乙',units:19});
  const otherProcess=await create({name:'PROCESS-227',number:'WI-PROC',process:'返工',units:23});
  const future=await create({name:'FUTURE-530',number:'WI-FED',revision:'C',date:'2099-01-01',supersedes:current.id,units:29});
  const draft=await create({name:'DRAFT-996',number:'WI-DRAFT',state:'draft',units:31});

  const centralStaff=(await b.call('signing/login',{method:'POST',payload:{username:'worker',password}})).cookie;
  const submission=(await b.call('workbench/files?'+new URLSearchParams({name:'进料异常报告.txt'}),{
    cookie:centralStaff,method:'POST',status:201,payload:Buffer.from('一车间 进料检验 产品甲 批次 LIFE-279。2026-11-29 轴套内径超差，已隔离 12 件。'),
  })).body;
  const packetOptions={cookie:centralStaff,method:'POST',status:201,payload:{documentIds:[submission.id]}};
  const packet=(await b.call('workbench/submissions',packetOptions)).body.row;
  let processed;
  for (let i=0;i<65;i++) {
    processed=(await b.call('workbench/submissions',{cookie:centralStaff})).body.rows.find(row=>row.id===packet.id);
    if (!['queued','waiting_model'].includes(processed.state)) break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(processed.state,'done');
  const centralIssue=encodeURIComponent(processed.results[0].issueId);
  assert.equal((await b.call('issues/'+centralIssue,{cookie})).body.row.id,decodeURIComponent(centralIssue));
  assert.equal((await b.call('workbench/submissions',packetOptions)).body.row.id,packet.id);
  await a.call('issues/'+centralIssue,{status:404});
  await c.call('issues/'+centralIssue,{status:404});

  const issue=async(accountId,label)=> (await b.call('kb-federation/keys',{cookie,method:'POST',status:201,
    payload:{accountId,label,days:1}})).body;
  const admin=await issue(manager.id,'电脑 A'), employee=await issue(account.id,'电脑 C');
  const ready=(await probe(endpoint+'api/kb-federation/v1/health')).body;
  assert.equal(ready.acceptingKeys,true);
  assert.match(ready.healthUrl,/\/kb-federation\/v1\/health$/);
  const header={headers:{'X-QIP-Workbench':'employee'}};
  const bearer={headers:{authorization:'Bearer '+employee.token}};
  await b.call('kb-federation/v1/meta',{status:401});
  await b.call('enterprise-kb',{...bearer,status:401});
  await a.call('remote-kb/connection',{method:'POST',payload:{endpoint,token:admin.token}});
  await c.call('remote-kb/connection',{...header,method:'POST',payload:{endpoint,token:admin.token},status:403});
  await a.call('remote-kb/connection',{method:'POST',payload:{endpoint,token:employee.token},status:403});
  const {body:{connection,total:connectedCount}}=await c.call('remote-kb/connection',{...header,method:'POST',payload:{endpoint:ready.healthUrl,token:employee.token}});
  assert.equal(connectedCount,1);
  assert.equal(connection.name,'现场检验员');
  assert.equal(connection.workshop,'一车间');
  assert.equal(connection.token,undefined);
  assert.doesNotMatch(JSON.stringify((await b.call('kb-federation/keys',{cookie})).body),/qkb_|"hash"/);
  const manageList=(await a.call('remote-kb/documents',{ })).body.rows.map(r=>r.id);
  assert(manageList.includes(current.id) && manageList.includes(other.id));
  assert(!manageList.includes(submission.id));
  assert.equal((await a.call('remote-kb/search?q=LIFE-279')).body.rows.length,0);
  for (const hidden of [old,future,draft]) assert(!manageList.includes(hidden.id));
  const list=(await c.call('remote-kb/documents',header)).body;
  assert.deepEqual(list.rows.map(r=>r.id),[current.id]);
  assert.equal(list.rows[0].revision,'B');
  assert.deepEqual((await c.call('remote-kb/search?q='+encodeURIComponent('进货检验规程'),header)).body.rows.map(row=>row.id),[current.id]);
  assert.match((await c.call('remote-kb/search?q='+encodeURIComponent('进货检验规程'),header)).body.rows[0].excerpt,/LIVE-512/);
  assert.deepEqual((await c.call(list.rows[0].url.split('/api/')[1],{binary:true})).body,current.bytes);
  await c.call('remote-kb/documents/'+current.id+'?workbench=employee&connection=stale',{status:404});
  for(const row of [old,other,otherProduct,otherProcess,future,draft]){
    await b.call('kb-federation/v1/documents/'+row.id,{...bearer,status:404});
  }
  assert.deepEqual((await c.call('remote-kb/documents?product='+encodeURIComponent('产品乙'),header)).body.rows,[]);
  await c.call('kb-federation/keys',{...header,status:403});
  await c.call('remote-kb/endpoint',{...header,method:'PUT',status:403,payload:{endpoint}});

  const chat=async(text)=>{
    const response=await fetch(c.base+'chat/stream',{method:'POST',headers:{...header.headers,'content-type':'application/json'},
      body:JSON.stringify({mode:'xiaozhi',text,saveHistory:false})});
    assert.equal(response.status,200);
    return (await response.text()).split('\n').filter(line=>line.startsWith('data: ')&&line!=='data: [DONE]').map(line=>JSON.parse(line.slice(6)));
  };
  const answer=await chat('按进货检验规程，每批抽样多少件？');
  assert(answer.some(event=>event.type==='sources'&&event.sources.some(row=>row.kind==='远程知识库'&&row.url.includes(current.id))));
  assert.match(answer.find(event=>event.type==='done').content,/LIVE-512/);
  assert.doesNotMatch(JSON.stringify(answer),/PREV-317|OTHER-649|PRODUCT-823|PROCESS-227|FUTURE-530|DRAFT-996/);
  const live=await chat('今天有哪些高风险或即将到期的事项？');
  assert(!live.some(event=>event.type==='sources'&&event.sources.some(row=>row.kind==='远程知识库')));
  await b.call('signing/accounts/'+account.id+'/workshop',{cookie,method:'PUT',payload:{workshop:'二车间',product:'产品甲',process:'进料检验'}});
  assert.deepEqual((await c.call('remote-kb/documents',header)).body.rows.map(r=>r.id),[other.id]);
  await c.call(list.rows[0].url.split('/api/')[1],{status:404});
  await b.call('kb-federation/keys/'+employee.grant.id,{cookie,method:'DELETE'});
  await c.call('remote-kb/documents',{...header,status:403});
  await b.call('kb-federation/v1/meta',{...bearer,status:401});
  const revoked=await chat('按进货检验规程，每批抽样多少件？');
  assert(revoked.some(event=>event.type==='notice'));
  assert.doesNotMatch(JSON.stringify(revoked),/LIVE-512|OTHER-649/);
  assert((await a.call('remote-kb/documents')).body.rows.some(r=>r.id===current.id));

  const signedC=await setup(c,'本机设置主管');
  const localStaff=await staff(c,signedC,'本机员工');
  const localLogin=(await c.call('signing/login',{method:'POST',payload:{username:'worker',password}})).cookie;
  const replacement=await issue(account.id,'电脑 C 新密钥');
  const connect={cookie:localLogin,method:'POST',payload:{endpoint:'http://127.0.0.1:1',token:replacement.token}};
  await c.call('remote-kb/connection',{...connect,status:409});
  await c.call('remote-kb/probe',{...connect,status:409});
  await c.call('remote-kb/endpoint',{cookie:signedC,method:'PUT',payload:{endpoint}});
  const approved=(await c.call('remote-kb/probe',connect)).body;
  assert.equal(approved.endpoint,endpoint.slice(0,-1));
  await c.call('remote-kb/connection',connect);
  assert.deepEqual((await c.call('remote-kb/documents',{cookie:localLogin})).body.rows.map(r=>r.id),[other.id]);
  await c.call('remote-kb/documents',{cookie:signedC,status:409});
  assert(localStaff.id);
});

test('knowledge address discovery handles older servers and rejects unrelated web pages', async(t)=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'qip-remote-discovery-'));
  const client=await serve(t,data);
  const seen=[];
  const http=require('node:http');
  const server=http.createServer((req,res)=>{
    seen.push({path:req.url,authenticated:Object.hasOwn(req.headers,'authorization')});
    if (req.url.startsWith('/website/')) {
      res.writeHead(200,{'Content-Type':'text/html'}); return res.end('<title>Internal home</title>');
    }
    if (req.url.startsWith('/redirect/')) {
      res.writeHead(302,{Location:'/qip-real-workbench/api/kb-federation/v1/meta'}); return res.end();
    }
    res.setHeader('Content-Type','application/json');
    res.statusCode=req.url.endsWith('/meta')?401:404;
    res.end(JSON.stringify({ok:false,error:res.statusCode===401?'请提供远程知识库访问授权':'接口不存在'}));
  });
  t.after(async()=>{await client.stop();await new Promise(resolve=>server.close(resolve));fs.rmSync(data,{recursive:true,force:true});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const probe=(endpoint,status)=>client.call('remote-kb/probe',{method:'POST',payload:{endpoint},status});
  const legacy=(await probe(base,200)).body;
  assert.equal(legacy.acceptingKeys,null);
  assert.match(legacy.healthUrl,/\/v1\/meta$/);
  const unrelated=await probe(base+'/website/',502);
  assert.match(unrelated.body.error,/兼容的远程知识库接口/);
  const redirect=await probe(base+'/redirect/',502);
  assert.match(redirect.body.error,/重定向/);
  assert.equal(seen.filter(row=>row.authenticated).length,0);
});

test('SQLite and HTTP sources preview, checkpoint, resume and retain rejected batches', {timeout:30000}, async(t)=>{
  const root=fs.mkdtempSync(path.join(process.env.QIP_TEST_TMP_DIR || os.tmpdir(),'qip-connected-data-'));
  const {call,stop}=await serve(t,path.join(root,'app'));
  t.after(async()=>{await stop();fs.rmSync(root,{recursive:true,force:true});});
  const filename=path.join(root,'mes-source.db');
  let db=new DatabaseSync(filename);
  db.exec("CREATE TABLE defects (serial INTEGER PRIMARY KEY, name TEXT, site TEXT); INSERT INTO defects VALUES (1,'毛刺超标','一车间');");
  db.close();
  const config={name:'车间 SQLite',workshop:'一车间',kind:'sqlite',target:'defects',filename,table:'defects',cursorField:'serial',
    mapping:{type:'name',workshop:'site'},minutes:1,enabled:false};
  const {body:{row:source}}=await call('workbench/sources',{method:'POST',payload:config});
  const sourcePath='workbench/sources/'+source.id;
  const run=async(mode,options={})=>(await call(sourcePath+'/'+mode,{method:'POST',payload:{},...options})).body.result;
  assert.equal((await run('preview')).accepted,1);
  assert.equal((await call('health')).body.counts.defects,0);
  assert.equal((await run('sync')).imported,1);
  assert.equal((await run('sync')).read,0);
  db=new DatabaseSync(filename);
  db.exec("INSERT INTO defects VALUES (2,'外观碰伤','二车间');");
  db.close();
  const blocked=await run('sync');
  assert.equal(blocked.state,'blocked');
  assert.equal(blocked.rejected,1);
  assert.equal((await call('workbench/sources')).body.rows.find(row=>row.id===source.id).cursor,1);
  db=new DatabaseSync(filename);
  db.exec("UPDATE defects SET site='一车间' WHERE serial=2;");
  db.close();
  await call('workbench/sources',{method:'POST',payload:{...config,id:source.id,enabled:true}});
  let saved;
  for (let i=0;i<80;i++) {
    saved=(await call('workbench/sources')).body.rows.find(row=>row.id===source.id);
    if (saved.cursor===2) break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.equal(saved.cursor,2);
  assert.equal(saved.last.imported,1);
  assert.equal((await call('health')).body.counts.defects,2);
  db=new DatabaseSync(filename,{readOnly:true});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM defects').get().n,2);
  db.close();

  let received=[];
  const server=require('node:http').createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    received.push([Number(url.searchParams.get('after')),req.headers.authorization]);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({rows:Number(url.searchParams.get('after'))===0?[{id:12,label:'表面涂层破损',site:'一车间'}]:[]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const httpKey='isolated-connector-token';
  const httpSource=(await call('workbench/sources',{method:'POST',payload:{...config,name:'MES JSON',kind:'http',endpoint:
    'http://127.0.0.1:'+server.address().port+'/records',cursorField:'id',mapping:{type:'label',workshop:'site'},apiKey:httpKey}})).body.row;
  assert.equal(httpSource.hasKey,true);
  assert(!JSON.stringify(httpSource).includes(httpKey));
  await call('workbench/sources/'+httpSource.id+'/preview',{method:'POST'});
  await call('workbench/sources/'+httpSource.id+'/sync',{method:'POST'});
  await call('workbench/sources/'+httpSource.id+'/sync',{method:'POST'});
  assert.deepEqual(received,[[0,'Bearer '+httpKey],[0,'Bearer '+httpKey],[12,'Bearer '+httpKey]]);
  const staff=(await call('workbench/data',{headers:{'X-QIP-Workbench':'employee'}})).body;
  assert(staff.sources.find(row=>row.id===source.id));
  assert(!JSON.stringify(staff).includes(filename));
  await call('workbench/sources',{headers:{'X-QIP-Workbench':'employee'},status:403});
});

test('partial sheet imports retain repairable rows and close the receipt on retry', async(t)=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'qip-import-resume-'));
  const {call,stop}=await serve(t,root);
  t.after(async()=>{await stop();fs.rmSync(root,{recursive:true,force:true});});
  const options={headers:{'X-QIP-Workbench':'employee'},method:'POST'};
  const office=require('../src/lib/office');
  const sheet=office.csvWrite([['问题描述','车间','事项编号'],['误装防护盖','一车间','RCPT-1'],['气密测试漏检','旧车间','RCPT-2']]);
  const submit=async(bytes,receiptId,status=200)=>{
    const payload={filename:'交班问题.csv',base64:bytes.toString('base64'),target:'issues',receiptId};
    const {body:preview}=await call('import',{...options,payload,status});
    if (status!==200) return preview;
    return (await call('import',{...options,payload:{...payload,commit:true,allowPartial:true,previewId:preview.previewId}})).body;
  };
  const first=await submit(sheet);
  assert.equal(first.imported,1);
  const receipt=(await call('workbench/data',{headers:options.headers})).body.receipts[0];
  assert.equal(receipt.failed,1);
  assert.equal(receipt.status,'needs_fix');
  const values=office.csvRead((await call('workbench/receipts/'+receipt.id,{headers:options.headers,binary:true})).body);
  assert.equal(values.length,2);
  assert.deepEqual(values[0],['回执行号','问题描述','车间','事项编号']);
  assert.deepEqual(values[1],['3','气密测试漏检','旧车间','RCPT-2']);
  await submit(sheet,receipt.id,422);
  values[1][2]='一车间';
  assert.equal((await submit(office.csvWrite(values),receipt.id)).imported,1);
  const next=(await call('workbench/data',{headers:options.headers})).body.receipts.find(row=>row.id===receipt.id);
  assert.equal(next.status,'resolved');
  assert.equal((await call('health')).body.counts.issues,2);
});

test('chat revisions replace the searchable version on confirmation and preserve historical originals across restart', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-kb-revision-'));
  const office = require('../src/lib/office');
  let {call,base,stop} = await serve(t,dir,'revision');
  const [manager,worker,other] = await Promise.all(['管理员','操作员','另一位主管'].map(async name=>
    (await call('members',{method:'POST',payload:{name,role:'验收'}})).body.row));
  const password = 'isolated-test-password';
  let admin = (await call('signing/setup',{method:'POST',payload:{username:'manager',password,memberId:manager.id},status:201})).cookie;
  for (const [username,member,role] of [['worker',worker,'worker'],['other',other,'manager']]) {
    await call('signing/accounts',{method:'POST',cookie:admin,payload:{username,memberId:member.id,role,password},status:201});
  }
  const regular = (await call('signing/login',{method:'POST',payload:{username:'worker',password}})).cookie;
  const outsider = (await call('signing/login',{method:'POST',payload:{username:'other',password}})).cookie;
  const name = '轴套来料抽样细则.docx';
  const original = office.docxWrite([{type:'p',text:'来料进厂后每批抽样 3 件。'},{type:'p',text:'保留检验签核记录。'}]);
  const upload = async (name, payload) => (await call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name}),{
    method:'POST',cookie:admin,payload,status:201,
  })).body.document;
  const file = await upload(name,original);
  const send = async (text,cookie=admin,sessionId='xz-revision-test',extra={},status=200) => {
    const response = await fetch(base+'chat/stream',{method:'POST',headers:{cookie,'Content-Type':'application/json'},
      body:JSON.stringify({mode:'xiaozhi',text,sessionId,...extra})});
    assert.equal(response.status,status);
    const lines = await response.text();
    if (status!==200) return lines;
    return lines.split(/\r?\n/).filter(line=>line.startsWith('data: {')).map(line=>JSON.parse(line.slice(6)));
  };
  const question = '请把《轴套来料抽样细则》的“每批抽样 3 件”改为“每批抽样 5 件”。';
  assert.equal(require('../src/lib/kb-revision').requested('帮我查一下《轴套来料抽样细则》最近的更新内容'),false);
  assert.match((await send('请把《轴套来料抽样细则》C 版的抽样规则改成每批 5 件。',admin,'xz-absent')).at(-1).content,/指定的版次/);
  await send(question,regular,'xz-unauthorized',{},403);
  const preview = (await send(question)).find(event=>event.kind==='knowledgeRevision');
  const stale = (await send(question.replace('5 件','9 件'),admin,'xz-stale')).find(event=>event.kind==='knowledgeRevision');
  assert.equal(preview.state,'pending');
  assert.deepEqual(preview.changes.map(({from,to})=>[from,to]),[['每批抽样 3 件','每批抽样 5 件']]);
  assert.equal((await call('enterprise-kb',{cookie:admin})).body.files.filter(row=>row.name===name).length,1);
  await call('enterprise-kb/revisions/'+preview.id,{method:'POST',cookie:regular,payload:{approved:true},status:403});
  await call('enterprise-kb/revisions/'+preview.id,{method:'POST',cookie:outsider,payload:{approved:true},status:404});
  const decide = (id,approved=true) => call('enterprise-kb/revisions/'+id,{method:'POST',cookie:admin,payload:{approved}});
  await stop();
  ({call,base,stop} = await serve(t,dir,'revision'));
  admin = (await call('signing/login',{method:'POST',payload:{username:'manager',password}})).cookie;
  const history = async () => (await call('chats/xz-revision-test?mode=xiaozhi',{cookie:admin})).body.row.messages.at(-1).pending[0];
  assert.equal((await history()).state,'pending');
  const result = await Promise.all([decide(preview.id),decide(preview.id)]);
  const updatedId = result[0].body.preview.documentId;
  assert.equal(result[1].body.preview.documentId,updatedId);
  assert.equal((await history()).state,'updated');
  await call('enterprise-kb/revisions/'+stale.id,{method:'POST',cookie:admin,payload:{approved:true},status:409});
  const files = async () => (await call('enterprise-kb',{cookie:admin})).body.files;
  assert.equal((await files()).filter(row=>row.name===name).length,2);
  const metadata = (await files()).find(row=>row.id===updatedId);
  assert.equal(metadata.revisionState,'released');
  assert.equal(metadata.revision,'R1');
  assert.equal(metadata.supersedes,file.id);
  assert.equal(metadata.effective,1);
  const download = async id => (await call('enterprise-kb/files/'+id,{cookie:admin,binary:true})).body;
  assert((await download(file.id)).equals(original));
  const revision = office.zipRead(await download(updatedId));
  const xml = revision['word/document.xml'].toString();
  assert.match(xml,/每批抽样 5 件/);
  assert.match(xml,/保留检验签核记录/);
  assert(!revision['word/styles.xml'] || revision['word/styles.xml'].equals(office.zipRead(original)['word/styles.xml']));
  await call('enterprise-kb/files/'+file.id,{method:'DELETE',cookie:admin,status:409});
  assert.equal((await files()).find(row=>row.id===file.id).effective,0);
  const undoQuery = '请把《轴套来料抽样细则》的“每批抽样 5 件”改为“每批抽样 3 件”。';
  const undo = (await send(undoQuery,admin,'xz-undo')).find(event=>event.kind==='knowledgeRevision');
  const undoneId = (await decide(undo.id)).body.preview.documentId;
  const versions = await files();
  assert.equal(versions.find(row=>row.id===undoneId).effectiveFrom,metadata.effectiveFrom);
  assert.equal(versions.find(row=>row.id===undoneId).revision,'R2');
  assert.equal(versions.find(row=>row.id===updatedId).effective,0);
  assert.equal(versions.find(row=>row.id===undoneId).effective,1);
  assert.match(office.zipRead(await download(undoneId))['word/document.xml'].toString(),/每批抽样 3 件/);
  const survey = (await call('qms/survey/sources',{cookie:admin})).body;
  assert.deepEqual(survey.sources.filter(row=>row.name===name).map(row=>row.id),[undoneId]);
  const library = require('../src/lib/company-library').open(dir);
  try {
    assert.deepEqual([...new Set(library.search('来料进厂 每批抽样','company',true).map(row=>row.id))],[undoneId]);
  } finally { library.close(); }

  const calc = await upload('抽样参数.xlsx',office.xlsxWrite([{name:'首件',rows:[['下限','备注'],[14,'扭矩']]}]));
  const excelPreview = (await send('请把《抽样参数.xlsx》的首件工作表 A2 单元格下限改成 18。',admin,'xz-excel',
    {revisionFileId:calc.id})).find(event=>event.kind==='knowledgeRevision');
  assert.equal(excelPreview.changes[0].where,'首件!A2');
  const cancel = (await send('请修改《抽样参数.xlsx》的 A2 单元格为 18。',admin,'xz-cancel',
    {revisionFileId:calc.id})).find(event=>event.kind==='knowledgeRevision');
  const excel = (await decide(excelPreview.id)).body.preview.documentId;
  assert.match(office.zipRead(await download(excel))['xl/worksheets/sheet1.xml'].toString(),/<c r="A2"[^>]*><v>18<\/v><\/c>/);
  assert.deepEqual((await files()).filter(row=>row.effective && [undoneId,excel].includes(row.id)).map(row=>row.id).sort(),[undoneId,excel].sort());
  assert.equal((await decide(cancel.id,false)).body.preview.state,'rejected');
  await call('enterprise-kb/revisions/'+cancel.id,{method:'POST',cookie:admin,payload:{approved:true},status:409});

  const governed = await upload('转轴出厂规程.docx',office.docxWrite([{type:'p',text:'每批检验 2 件。'}]));
  const upcoming = await upload('转轴出厂规程B.docx',office.docxWrite([{type:'p',text:'每批检验 8 件。'}]));
  const publish = (id,revision,effectiveFrom,supersedes='') => call('enterprise-kb/files/'+id+'/version',{
    method:'PUT',cookie:admin,payload:{documentNumber:'QC-020',revision,effectiveFrom,supersedes,revisionState:'released',product:'转轴',process:'出厂检验'},
  });
  await publish(governed.id,'A',metadata.effectiveFrom);
  const tomorrow = new Date(Date.now()+86400000).toLocaleDateString('en-CA');
  await publish(upcoming.id,'B',tomorrow,governed.id);
  const controlled = (await send('请把《转轴出厂规程.docx》的“每批检验 2 件”改为“每批检验 4 件”。',admin,'xz-controlled'))
    .find(event=>event.kind==='knowledgeRevision');
  const controlledId = (await decide(controlled.id)).body.preview.documentId;
  const finalFiles = await files();
  const controlledRow = finalFiles.find(row=>row.id===controlledId);
  assert.deepEqual([controlledRow.documentNumber,controlledRow.revision,controlledRow.product,controlledRow.process,controlledRow.effective],
    ['QC-020','A-R1','转轴','出厂检验',1]);
  assert.equal(finalFiles.find(row=>row.id===governed.id).effective,0);
  assert.equal(finalFiles.find(row=>row.id===upcoming.id).effective,0);
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('revision retention keeps five recent old versions and the originals cited in chats, reports and QMS files', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'qip-revision-retention-'));
  const data = path.join(root,'source');
  const {docxWrite} = require('../src/lib/office');
  let {call,base,stop} = await serve(t,data,'revision');
  const name = '来料留存验收规则.docx';
  const source = (await call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name}),{
    method:'POST',status:201,payload:docxWrite([{type:'p',text:'来料抽样规定为0件。'}]),
  })).body.document;
  const versions = [source.id];
  const approvals = [];
  const fileUrl = id=>'/qip-real-workbench/api/enterprise-kb/files/'+id;
  const send = async (text,sessionId) => {
    const response = await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:'xiaozhi',text,sessionId})});
    assert.equal(response.status,200);
    return (await response.text()).split(/\r?\n/).filter(line=>line.startsWith('data: {')).map(line=>JSON.parse(line.slice(6)));
  };
  for (let i=1;i<=10;i++) {
    const preview = (await send('请把《'+name+'》中的“来料抽样规定为'+(i-1)+'件”改为“来料抽样规定为'+i+'件”。','xz-retention-'+i))
      .find(event=>event.kind==='knowledgeRevision');
    const approved = (await call('enterprise-kb/revisions/'+preview.id,{method:'POST',payload:{approved:true}})).body.preview;
    approvals.push(preview.id);
    versions.push(approved.documentId);
    if (i===1) {
      await call('tools/report_generate',{method:'POST',payload:{type:'专项分析报告',
        sections:[{heading:'检验依据',paragraphs:[fileUrl(versions[0])]}]}});
    }
    if (i===2) await send('留档的抽样依据 '+fileUrl(versions[2]),'xz-retention-cited');
    if (i===3) {
      const jobId = randomUUID();
      const dir = path.join(data,'qms-runs',jobId);
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,'job.json'),JSON.stringify({id:jobId,type:'procedure',status:'succeeded',startedAt:new Date().toISOString(),version:1,files:[]}));
      fs.writeFileSync(path.join(dir,'documents.json'),JSON.stringify([{templateSource:{id:versions[3]},references:[]}]));
    }
  }
  const liveFiles = async ()=> (await call('enterprise-kb')).body.files.filter(doc=>doc.name===name);
  const surviving = [0,2,3,5,6,7,8,9,10];
  assert.deepEqual((await liveFiles()).map(doc=>versions.indexOf(doc.id)).sort((a,b)=>a-b),surviving);
  assert.deepEqual((await liveFiles()).filter(doc=>doc.effective).map(doc=>doc.id),[versions[10]]);
  for (const i of surviving) await call('enterprise-kb/files/'+versions[i],{binary:true});
  const original = id=>path.join(data,'enterprise-knowledge-files',id+'.original');
  for (const i of [1,4]) {
    await call('enterprise-kb/files/'+versions[i],{status:410});
    await call('enterprise-kb/passages/'+versions[i],{status:410});
    assert.equal(fs.existsSync(original(versions[i])),false);
    const message = (await call('chats/xz-retention-'+i+'?mode=xiaozhi')).body.row.messages.at(-1);
    assert.equal(message.pending.find(entry=>entry.id===approvals[i-1]).state,'pruned');
  }
  const backupId = (await call('backups',{method:'POST',status:201})).body.id;
  const backup = (await call('backups/'+backupId,{binary:true})).body;
  await stop();
  ({call,base,stop} = await serve(t,path.join(root,'target'),'revision'));
  const restore = (await call('backups/restore/prepare',{method:'POST',payload:backup,status:201})).body;
  await call('backups/restore/'+restore.id,{method:'POST',payload:{confirm:'还原'}});
  assert.deepEqual((await liveFiles()).map(doc=>versions.indexOf(doc.id)).sort((a,b)=>a-b),surviving);
  await call('enterprise-kb/files/'+versions[0],{binary:true});
  await call('enterprise-kb/files/'+versions[1],{status:410});
  await stop();
  fs.rmSync(root,{recursive:true,force:true});
});

test('structured imports archive the actual CSV and link to issues while duplicate numbers are not registered twice', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-archive-import-'));
  const {call,base,stop} = await serve(t,dir);
  async function importIssues(filename, content) {
    const input = {filename,target:'issues',base64:Buffer.from(content).toString('base64')};
    const preview = (await call('import',{method:'POST',payload:input})).body;
    return (await call('import',{method:'POST',payload:{...input,commit:true,previewId:preview.previewId}})).body;
  }
  const header = '事项编号,问题,产品,车间,批次,发生日期\n';
  const original = header+'XW-4832,漏装钢球止推垫圈,传动组件,组装南线,XW-B872,2026-11-24';
  const first = await importIssues('组装南线问题.csv',original);
  assert.equal(first.imported,1);
  assert.equal(first.document.folderId,'business-import-issues');
  assert(first.document.chunkCount>0);
  assert.equal((await call('issues')).body.rows[0].sourceFiles[0].id,first.document.id);
  assert.equal((await call('enterprise-kb/files/'+first.document.id,{binary:true})).body.toString(),original);
  const second = await importIssues('复报同一质量问题.csv',header+'XW-4832,复查发现仍漏装钢球止推垫圈,传动组件,组装南线,XW-B872,2026-11-24');
  assert.equal(second.imported,0);
  assert.equal(second.overlaps,1);
  assert.equal((await call('issues')).body.total,1);
  assert.equal((await call('enterprise-kb')).body.files.length,2);
  const excel= require('../src/lib/office').xlsxWrite([{name:'白班质检',rows:[['缺陷类型','车间','批次'],['磁瓦棱角缺口','终检线','QC-Z101']]}]);
  const defectInput={filename:'白班质检缺陷.xlsx',target:'defects',base64:excel.toString('base64')};
  const defectPreview=(await call('import',{method:'POST',payload:defectInput})).body;
  const defect=(await call('import',{method:'POST',payload:{...defectInput,commit:true,previewId:defectPreview.previewId}})).body;
  assert.equal(defect.imported,1);
  assert.equal(defect.document.folderId,'business-import-defects');
  assert((await call('enterprise-kb/passages/'+defect.document.id)).body.rows.some((row)=>row.text.includes('磁瓦棱角缺口')));
  const response = await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({mode:'xiaozhi',saveHistory:false,text:'查企业知识库 组装南线问题 XW-B872 钢球止推垫圈'})});
  assert((await response.text()).includes(first.document.id));
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('document intake creates only verified distinct events, shows overlap or review, and root cause reads the exact issue', async (t) => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-matter-intake-'));
  const {call,base,stop}=await serve(t,dir,'matters');
  const {docxWrite}=require('../src/lib/office');
  const upload = async (name,text) => {
    const {document} = (await call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name}),{
      method:'POST',payload:docxWrite([{type:'p',text}]),status:201,
    })).body;
    for (let retry=0;retry<65;retry++) {
      const result=(await call('enterprise-kb/files/'+document.id+'/matter')).body;
      if (result.state!=='queued') return {document,result};
      await new Promise((resolve)=>setTimeout(resolve,100));
    }
    assert.fail('Document intake did not finish');
  };
  const evidence='2026-11-26，AXZ-991 批次，转向轴套在机加工二线发现衬套内径超差。';
  const first=await upload('下属当班质量报告.docx',evidence);
  assert.equal(first.result.state,'done');
  const [created]=first.result.created;
  assert(created.id);
  const issue=(await call('issues/'+encodeURIComponent(created.id))).body.row;
  assert.equal(issue.batch,'AXZ-991');
  assert.deepEqual(issue.sourceFiles.map(({id,part,evidence})=>({id,part,evidence})),[{id:first.document.id,part:1,evidence}]);
  const duplicate=await upload('班末复报.docx',evidence+' 复核上报。');
  assert.equal(duplicate.result.duplicates[0].id,created.id);
  const distinct=await upload('另一批质量异常.docx',evidence.replace('AXZ-991','AXZ-992'));
  assert.equal(distinct.result.created.length,1);
  const review=await upload('没有批次的质量异常.docx','转向轴套在机加工二线发现衬套内径超差。');
  assert.equal(review.result.state,'review');
  assert.equal(review.result.created.length,0);
  const hallucinated=await upload('无效证据报告.docx',evidence+' 无效引用。');
  assert.equal(hallucinated.result.state,'review');
  assert.equal(hallucinated.result.created.length,0);
  assert.equal((await call('issues')).body.total,2);
  await call('enterprise-kb/files/'+first.document.id,{method:'DELETE',status:409});
  const response = await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    mode:'xiaozhi',issueId:created.id,saveHistory:false,text:'分析这条事项的根因',
  })});
  const events=(await response.text()).split('\n').filter((line)=>line.startsWith('data: {')).map((line)=>JSON.parse(line.slice(6)));
  const sources=events.find((event)=>event.type==='sources').sources;
  assert.equal(sources[0].issueId,created.id);
  assert(sources.some((row)=>row.url?.endsWith(first.document.id)));
  assert(events.find((event)=>event.type==='done').content.includes('AXZ-991'));
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('business import automatically removes samples and preserves real imports, edits, dependencies and originals after restart', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-demo-'));
  const removeDir = () => fs.rmSync(dir, { recursive:true, force:true });
  const first = await serve(t, dir);
  const {call} = first;
  assert(Object.values((await call('health')).body.counts).every((count) => count === 0));
  assert.equal((await call('bootstrap')).body.workspaceWelcome, true);
  await call('data/start',{method:'POST'});
  assert.equal((await call('bootstrap')).body.workspaceWelcome, false);
  const real = (await call('projects',{method:'POST',payload:{title:'独立业务项目'}})).body.row;
  const doc = (await call('enterprise-kb/files?folderId=quality-manuals&name=real.txt',{
    method:'POST',payload:Buffer.from('实测轴套逐件复核工作说明'),status:201,
  })).body.document;
  const seeded = (await call('data/demo',{method:'POST'})).body.seeded;
  assert.equal((await call('projects/'+encodeURIComponent(real.id))).body.row.title,'独立业务项目');
  assert.equal(seeded.issues,48);
  const original = (await call('data/management')).body;
  assert.equal(original.remove.measurements,600);
  assert.deepEqual((await call('data/reset',{method:'POST'})).body.seeded,{});
  const issue = (await call('issues')).body.rows[1];
  await call('issues/'+encodeURIComponent(issue.id),{method:'PUT',payload:{description:'人工修改并补充实测数据'}});
  const supplierFile = (await call('sqm/library/SUP-0001/files?name=attachment.txt',{
    method:'POST',payload:Buffer.from('供应商原始验收记录'),
  })).body.document;
  await call('data/demo/remove',{method:'POST',payload:{token:original.token},status:409});
  const file = { filename:'real.csv', base64:Buffer.from('特性编号,时间,测量值\nCT-A01,2026-11-25 10:30:00,12.050','utf8').toString('base64') };
  const pending = (await call('import',{method:'POST',payload:file})).body;
  assert.equal((await call('health')).body.counts.measurements,600);
  await call('import',{method:'POST',payload:{...file,commit:true,previewId:'wrong'},status:409});
  assert.equal((await call('health')).body.counts.measurements,600);
  const {demoCleanup} = (await call('import',{method:'POST',payload:{...file,commit:true,previewId:pending.previewId}})).body;
  assert.equal(demoCleanup.status,'completed');
  assert.equal(demoCleanup.removed.measurements,600);
  assert.equal(demoCleanup.retained.issues,1);
  assert.equal(demoCleanup.retained.spcChars,1);
  assert.equal(demoCleanup.retained.suppliers,1);
  await first.stop();
  const restarted = await serve(t, dir);
  const check = restarted.call;
  assert.deepEqual((await check('data/management')).body.remove,{});
  const after = (await check('health')).body.counts;
  assert.deepEqual([after.measurements,after.spcChars,after.issues,after.projects],[1,1,1,1]);
  assert.equal((await check('issues/'+encodeURIComponent(issue.id))).body.row.description,'人工修改并补充实测数据');
  assert.equal((await check('projects/'+encodeURIComponent(real.id))).body.row.title,'独立业务项目');
  assert.match((await check('enterprise-kb/files/'+doc.id,{binary:true})).body.toString(),/实测轴套/);
  assert((await check('enterprise-kb/passages/'+doc.id)).body.rows.some((row) => row.text.includes('实测轴套')));
  assert.equal((await check('sqm/library/SUP-0001/files/'+supplierFile.id,{binary:true})).body.toString(),'供应商原始验收记录');
  await check('data/clear',{method:'POST',status:400});
  await restarted.stop();
  removeDir();
});

test('partial demo reload fills missing IDs without overwriting existing records or duplicating rows', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-demo-refill-'));
  const {call,stop} = await serve(t,dir);
  await call('data/demo',{method:'POST'});
  const last = (await call('issues')).body.rows.at(-1);
  await call('issues/'+encodeURIComponent(last.id),{method:'DELETE'});
  await call('data/clear',{method:'POST',payload:{confirm:'清空业务数据',collections:['measurements']}});
  const existing = (await call('issues')).body.rows[0];
  await call('issues/'+encodeURIComponent(existing.id),{method:'PUT',payload:{description:'保留原来的人工备注'}});
  const edited = (await call('issues/'+encodeURIComponent(existing.id))).body.row;
  const result = (await call('data/demo',{method:'POST'})).body;
  assert.deepEqual(result.seeded,{issues:1,measurements:600});
  assert.deepEqual((await call('issues/'+encodeURIComponent(existing.id))).body.row,edited);
  assert.equal((await call('issues')).body.total,48);
  assert.equal((await call('health')).body.counts.measurements,600);
  assert.deepEqual((await call('data/demo',{method:'POST'})).body.seeded,{});
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('refill skips simulated measurements on real or operationally adopted SPC characteristics', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-demo-collision-'));
  const {call,stop} = await serve(t,dir);
  const real = (await call('spc/chars',{method:'POST',payload:{id:'CT-B02',name:'真实生产扭矩'}})).body.row;
  const first = (await call('data/demo',{method:'POST'})).body;
  assert.equal(first.seeded.measurements,300);
  assert.equal(first.skipped,300);
  const file = { filename:'real.csv', base64:Buffer.from('特性编号,时间,测量值\nCT-A01,2026-11-25 10:30:00,12.050','utf8').toString('base64') };
  const preview = (await call('import',{method:'POST',payload:file})).body;
  await call('import',{method:'POST',payload:{...file,commit:true,previewId:preview.previewId}});
  assert.equal((await call('health')).body.counts.measurements,1);
  const result = (await call('data/demo',{method:'POST'})).body;
  assert.equal(result.seeded.issues,48);
  assert.equal(result.seeded.measurements,undefined);
  assert.equal(result.skipped,600);
  assert.equal((await call('health')).body.counts.measurements,1);
  assert.deepEqual((await call('spcChars/CT-B02')).body.row,real);
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('only a new user upload triggers cleanup and new DOCX text reaches preview, survey sources and Xiaozhi', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-demo-upload-'));
  const {call,base,stop} = await serve(t, dir);
  const {docxWrite} = require('../src/lib/office');
  const {Readable} = require('node:stream');
  const knowledge = require('../src/lib/company-library');
  const templateBytes = docxWrite([{type:'p',text:'质量手册内置模板正文'}]);
  const library = knowledge.open(dir);
  const {document:template} = await library.upload('quality-manuals','原始手册模板.docx',Readable.from([templateBytes]),{createdAt:'2026-11-20T01:00:00.000Z'});
  library.close();
  const real = (await call('issues',{method:'POST',payload:{title:'真实下线检验工单'}})).body.row;
  await call('data/demo',{method:'POST'});
  const upload = (name, bytes, status=201) => call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name}),{method:'POST',payload:bytes,status});
  assert.equal((await upload('原始手册模板.docx',templateBytes,200)).body.duplicate,true);
  await upload('空文件.txt',Buffer.alloc(0),400);
  assert.equal((await call('health')).body.counts.issues,49);
  const text = '传动轴扭振校核要求每批记录相位差上限8度，编号SK-20377。';
  const bytes = docxWrite([{type:'p',text}]);
  const {document, demoCleanup} = (await upload('扭振校核现场记录.docx',bytes)).body;
  assert.equal(document.chunkCount,1);
  assert.equal(demoCleanup.status,'completed');
  assert.equal(demoCleanup.removed.issues,48);
  assert.equal((await call('issues')).body.rows[0].id,real.id);
  assert.equal((await call('health')).body.counts.projects,0);
  const data = (await call('enterprise-kb')).body.files;
  assert(data.some((row)=>row.id===template.id && row.legacyOriginal));
  assert.deepEqual((await call('enterprise-kb/files/'+template.id,{binary:true})).body,templateBytes);
  assert.deepEqual((await call('enterprise-kb/files/'+document.id,{binary:true})).body,bytes);
  const snippets = (await call('enterprise-kb/passages/'+document.id+'?q='+encodeURIComponent('传动轴扭振校核'))).body;
  assert.equal(snippets.rows[0].text,text);
  assert((await call('qms/survey/sources')).body.sources.some((row)=>row.id===document.id&&row.chunkCount>0));
  const answer = await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({mode:'xiaozhi',saveHistory:false,text:'查找企业知识库 传动轴扭振校核相位差 SK-20377'})});
  assert.equal(answer.status,200);
  const events = (await answer.text()).split('\n').filter((line)=>line.startsWith('data: {')).map((line)=>JSON.parse(line.slice(6)));
  assert(events.filter((event)=>event.type==='sources').flatMap((event)=>event.sources).some((row)=>row.url.endsWith(document.id)&&row.excerpt.includes('相位差')));
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('restart completes cleanup queued in the same transaction as a user file', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-demo-recover-'));
  const first = await serve(t,dir);
  await first.call('data/demo',{method:'POST'});
  await first.stop();
  const {Readable} = require('node:stream');
  const library = require('../src/lib/company-library').open(dir);
  const {document} = await library.upload('quality-manuals','生产工序笔记.txt',Readable.from(['复位校准操作记录']),{demoCleanupMarker:'demo-cleanup:sme'});
  library.close();
  const second = await serve(t,dir);
  assert.equal((await second.call('health')).body.counts.issues,0);
  assert.equal((await second.call('data/management')).body.demoCleanupPending,false);
  assert((await second.call('enterprise-kb/passages/'+document.id)).body.rows[0].text.includes('复位校准'));
  await second.stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('legacy upgrade recognizes exact dated sample rows while preserving edited and unverified rows', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-demo-legacy-'));
  const former = await new Store().init(dir,{scale:'sme'});
  former.transaction(() => {
    require('../src/data/seed-sme').seedSme(former, new Date('2026-11-18T01:15:00.111Z'));
    former.db.meta.initialization = 'initialized';
    former.col('issues').update('#QI-S-0102', { description:'保留用户已填写的调查结论' });
    former.col('issues').insert({ id:'#QI-S-0199', title:'真实事项，恰好也是类似编号' });
  });
  former.persist.close();
  const {call,stop} = await serve(t, dir);
  const plan = (await call('data/management')).body;
  assert.equal(plan.remove.issues,47);
  await call('data/demo/remove',{method:'POST',payload:{token:plan.token}});
  const rows = (await call('issues')).body.rows;
  assert.deepEqual(rows.map(({id}) => id),['#QI-S-0102','#QI-S-0199']);
  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('generated manuals and procedures stay out of knowledge search and remain available in their own recycle bin', {timeout:30000}, async (t) => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-2024-drafts-'));
  const index=path.join(dir,'enterprise-knowledge.db');
  const former=new DatabaseSync(index);
  former.exec(`
    CREATE TABLE qms_references (id TEXT PRIMARY KEY, revision TEXT, indexStatus TEXT, chunkCount INT);
    CREATE TABLE qms_passages (id INTEGER PRIMARY KEY, referenceId TEXT REFERENCES qms_references(id), part INTEGER, text TEXT);
    CREATE VIRTUAL TABLE qms_reference_index USING fts5(words);
    INSERT INTO qms_references VALUES ('legacy-draft','v1','indexed',1);
    INSERT INTO qms_passages VALUES (1,'legacy-draft',1,'legacy-draft-body');
    INSERT INTO qms_reference_index VALUES ('legacy-draft-body');
  `);
  former.close();
  const {call,base}=await serve(t,dir,true);
  const plan=[['manual','quality-manuals','ZY-73095 质量手册.docx'],
    ['procedure','procedure-dept-0','ZY-73095 生产控制程序.docx']];
  const {docxWrite}=require('../src/lib/office');
  const source=docxWrite([{type:'p',text:'检验记录存档以企业正式的制度文件为准。'},{type:'p',text:'四、记录：'}]);
  const uploads=[];
  for(const [,folderId,name] of plan){
    uploads.push((await call('enterprise-kb/files?'+new URLSearchParams({name,folderId}),{
      method:'POST',payload:source,status:201,
    })).body.document);
  }
  await call('qms/survey',{method:'POST',payload:{survey:{certs:['IATF16949'],products:'试用轴套',documentPrefix:'QA'}}});
  const drafts=[];
  for(const [type] of plan){
    const {job}=(await call('qms/jobs',{method:'POST',payload:{type,family:'AAA'},status:202})).body;
    await call('qms/jobs/'+job.id);
    for(let retry=0;retry<80;retry++){
      const result=(await call('qms/jobs/'+job.id)).body.job;
      if (result.status==='succeeded') break;
      assert.notEqual(result.status,'failed',result.error);
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const {rows}=(await call('qms/docs?type='+type+'&run='+job.id)).body;
    assert.equal(rows.length,1);
    const [doc]=rows;
    drafts.push(doc);
    await call('qms/doc/'+doc.id+'/docx',{binary:true});
    await call('enterprise-kb/passages/'+doc.id,{status:404});
    const event={type,kind:'doc',id:doc.id};
    await call('qms/trash',{method:'POST',payload:{...event,action:'delete'}});
    assert((await call('qms/trash?type='+type)).body.rows.some(row=>row.id===doc.id));
    await call('qms/doc/'+doc.id+'/docx',{status:404});
    await call('qms/trash',{method:'POST',payload:{...event,action:'restore'}});
    await call('qms/doc/'+doc.id+'/docx',{binary:true});
  }
  const knowledge=(await call('enterprise-kb')).body;
  assert(!knowledge.folders.some(row=>row.virtual || /^已生成/.test(row.name)));
  assert.deepEqual(new Set(knowledge.files.map(item=>item.id)),new Set(uploads.map(item=>item.id)));
  const sources=(await call('qms/survey/sources')).body.sources;
  assert.deepEqual(new Set(sources.map(item=>item.id)),new Set(uploads.map(item=>item.id)));
  const indexed=(await call('enterprise-kb/passages/'+uploads[0].id+'?q='+encodeURIComponent('检验记录'))).body;
  assert(indexed.rows.some(row=>row.text.includes('检验记录存档')));
  async function chat(text){
    const response=await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:'xiaozhi',text,saveHistory:false})});
    assert.equal(response.status,200);
    return (await response.text()).split('\n').filter(line=>line.startsWith('data: {'))
      .map(line=>JSON.parse(line.slice(6))).filter(event=>event.type==='sources').flatMap(event=>event.sources);
  }
  assert.deepEqual(await chat('查找企业知识库 ZXQ-71430 规程'),[]);
  const matches=await chat('查找企业知识库 ZY-73095 质量手册');
  assert(matches.some(row=>row.url?.endsWith(uploads[0].id)));
  assert(matches.every(row=>!row.url?.includes('/api/qms/doc/')));
  const supplier=require('../src/lib/supplier-library');
  assert.deepEqual(supplier.collectPlatform({settings:{qmsDocs:drafts}},null,[],()=>''),[]);
  const db=new DatabaseSync(index,{readOnly:true});
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'qms_reference%' OR name='qms_passages'").all(),[]);
  db.close();
});

test('signed workflow history, active revisions, and complete cross-directory restore', {timeout:30000}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-2013-'));
  const source = path.join(dir,'source');
  const {call} = await serve(t, source);
  const sample = (await call('issues',{method:'POST',payload:{title:'独立抽样验收事项'}})).body.row;
  for (const name of ['沈工','孟工','吴工','秦工']) await call('members',{method:'POST',payload:{name,dept:'质量部'}});
  await call('sqm/supplier',{method:'POST',payload:{name:'独立验收供应商'}});
  const remark = '独立验收 · 需重新抽样';
  await call('issues/'+encodeURIComponent(sample.id),{method:'PUT',payload:{description:remark}});
  const library = (await call('enterprise-kb')).body;
  const folderId = library.folders.find((row) => row.id === 'quality-manuals').id;
  const textA = '进料检验 抽样规定 轴套每批抽 3 件。';
  const textB = '进料检验 抽样规定 轴套每批抽 5 件。';
  const upload = async (name, text) => (await call('enterprise-kb/files?' + new URLSearchParams({folderId,name}), {
    method:'POST',payload:Buffer.from(text),status:201,
  })).body.document.id;
  const a = await upload('WI-01-A.txt',textA), b = await upload('WI-01-B.txt',textB);
  const kb = require('../src/lib/company-library');
  const setup = (await call('signing')).body;
  const [manager,worker,deputy,secondManager] = setup.members;
  const password = 'isolated-test-password';
  const managerCookie = (await call('signing/setup',{method:'POST',payload:{username:'manager',password,memberId:manager.id},status:201})).cookie;
  await call('issues',{status:401});
  for (const [member,username,role] of [[worker,'worker','worker'],[deputy,'deputy','worker'],[secondManager,'manager2','manager']]) {
    await call('signing/accounts',{method:'POST',cookie:managerCookie,payload:{username,password,memberId:member.id,role},status:201});
  }
  await call('issues/'+encodeURIComponent(sample.id),{method:'PUT',cookie:managerCookie,payload:{ownerMemberId:deputy.id}});
  const workerCookie = (await call('signing/login',{method:'POST',payload:{username:'worker',password}})).cookie;
  const deputyLogin = await call('signing/login',{method:'POST',payload:{username:'deputy',password}});
  const deputyCookie = deputyLogin.cookie;
  const grant = (await call('signing/delegations',{method:'POST',cookie:workerCookie,status:201,payload:{
    accountId:deputyLogin.body.actor.id,until:new Date(Date.now()+86400000).toISOString(),reason:'交班代提交',
  }})).body.row;
  const publish = (id, revision, effectiveFrom, supersedes='', revisionState='released') => call('enterprise-kb/files/'+id+'/version',{
    method:'PUT',cookie:managerCookie,payload:{documentNumber:'WI-01',revision,effectiveFrom,supersedes,product:'轴套',process:'机加工',revisionState},
  });
  await publish(b,'B','2026-11-25',a,'draft');
  await publish(a,'A','2026-11-24');
  const inspectHits = (data) => {
    const k = kb.open(data);
    try { return [...new Set(k.search('进料检验 抽样规定','company',true,{product:'轴套'}).map((row) => row.id))]; }
    finally { k.close(); }
  };
  assert.deepEqual(inspectHits(source),[a]);
  const submit = await call('actions/oa_start_workflow',{method:'POST',cookie:deputyCookie,payload:{
    requestId:randomUUID(),delegationId:grant.id,args:{title:'抽样更新审批',type:'临时措施审批',relatedId:sample.id,
      content:'请复核受控资料',applicant:'伪造的提交人',approverIds:[manager.id]},
  }});
  assert.equal(submit.body.ok,true,JSON.stringify(submit.body));
  const wf = 'workflows/'+encodeURIComponent(submit.body.result.审批单号);
  await call(wf+'/decision',{method:'POST',cookie:workerCookie,payload:{decision:'approved',approver:manager.name},status:403});
  await call(wf+'/decision',{method:'POST',cookie:managerCookie,payload:{decision:'rejected',opinion:'请补充复试记录'}});
  const referenceWorkflow = await call('actions/oa_start_workflow',{method:'POST',cookie:managerCookie,payload:{
    requestId:randomUUID(),args:{title:'留存受控文件引用',type:'临时措施审批',relatedId:sample.id,
      content:'引用审核时使用的生效文件',approverIds:[secondManager.id],documentIds:[a]},
  }});
  assert.equal(referenceWorkflow.body.ok,true);
  const ref = 'workflows/'+encodeURIComponent(referenceWorkflow.body.result.审批单号);
  await publish(b,'B','2026-11-25',a);
  assert.deepEqual(inspectHits(source),[b]);
  await call(wf+'/resubmit',{method:'POST',cookie:workerCookie,payload:{content:'已补充复试记录'}});
  await call(wf+'/decision',{method:'POST',cookie:managerCookie,payload:{decision:'approved',opinion:'同意'}});
  const workflow = (await call(wf+'/history',{cookie:managerCookie})).body.workflow;
  assert.deepEqual(workflow.history.map(({action,user}) => [action,user]),
    [['提交',deputy.name],['退回',manager.name],['重新提交',worker.name],['批准',manager.name]]);
  assert.equal(workflow.history[0].signature.actingFor.memberId,worker.id);
  assert.equal((await call(ref+'/history',{cookie:managerCookie})).body.workflow.libraryRefs[0].id,a);
  await call('enterprise-kb/files/'+a,{method:'DELETE',cookie:managerCookie,status:409});
  await call('audit/retention',{method:'PUT',cookie:managerCookie,payload:{days:1}});
  const suppliers = (await call('sqm/suppliers',{cookie:managerCookie})).body.rows;
  const supplier = suppliers[0].id;
  const spec = '供应商验收附件原件';
  const supplierPath = 'sqm/library/'+encodeURIComponent(supplier)+'/files';
  const attached = (await call(supplierPath+'?name=proof.txt',{method:'POST',cookie:managerCookie,payload:Buffer.from(spec)})).body.document;
  const report = (await call('tools/report_generate',{method:'POST',cookie:managerCookie,payload:{type:'质量周报',title:'备份验收'}})).body;
  assert.equal(report.ok,true);
  const reports = (await call('reports',{cookie:managerCookie})).body.rows;
  assert(reports[0]?.file);
  const reportPath = 'reports/download/'+encodeURIComponent(reports[0].file);
  const originalReport = (await call(reportPath,{cookie:managerCookie,binary:true})).body;
  await call('backups',{method:'POST',cookie:workerCookie,status:403});
  const archiveId = (await call('backups',{method:'POST',cookie:managerCookie,status:201})).body.id;
  const archive = (await call('backups/'+archiveId,{cookie:managerCookie,binary:true})).body;

  const destination = path.join(dir,'destination');
  const {call: target} = await serve(t, destination);
  await target('data/clear',{method:'POST',payload:{confirm:'清空业务数据'}});
  assert.equal((await target('issues')).body.total,0);
  const restoring = (await target('backups/restore/prepare',{method:'POST',payload:archive,status:201})).body;
  assert.equal(restoring.documents,3);
  await target('backups/restore/'+restoring.id,{method:'POST',payload:{confirm:'还原'}});
  assert.equal((await target('issues/'+encodeURIComponent(sample.id))).body.row.description,remark);
  assert.equal((await target('enterprise-kb/files/'+a,{binary:true})).body.toString(),textA);
  assert.deepEqual(inspectHits(destination),[b]);
  assert.equal((await target(wf+'/history')).body.workflow.history[0].signature.actingFor.name,worker.name);
  assert.equal((await target(ref+'/history')).body.workflow.libraryRefs[0].id,a);
  assert.equal((await target(supplierPath+'/'+attached.id,{binary:true})).body.toString(),spec);
  assert.deepEqual((await target(reportPath,{binary:true})).body,originalReport);
  assert.equal((await target('signing')).body.configured,false);
});

test('ordinary saves bypass measurements and roll back a failed commit', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-inc-'));
  const store = await new Store().init(dir,{scale:'sme'});
  t.after(() => { clearTimeout(store._timer); store.persist.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const issue = store.col('issues').insert({title:'验收',description:'原始备注'});
  const measurements = Array.from({length:50000},(_,i) => ({ id:'MS-'+i,charId:'CT-X',value:10 }));
  store.transaction(() => store.replace('measurements',measurements));
  store.snapshot();
  const save = store.persist.save;
  let options;
  store.persist.save = (state,o) => { options = o; return save(state,o); };
  const start = performance.now();
  store.transaction(() => store.col('issues').update(issue.id,{description:'修改备注'}));
  t.diagnostic('50,000 measurements; note save '+(performance.now()-start).toFixed(1)+' ms');
  assert.equal(options.scanMeasurements,false);
  assert.equal(store.persist.load().issues[0].description,'修改备注');
  assert.equal(JSON.parse(fs.readFileSync(store.file,'utf8')).issues[0].description,'原始备注');
  store.persist.save = () => { throw Error('injected failure'); };
  assert.throws(() => store.transaction(() => store.col('measurements').remove('MS-49999')),/injected/);
  assert.equal(store.col('measurements').count(),50000);
  store.persist.save = save;
  store.transaction(() => store.col('measurements').remove('MS-49999'));
  assert.equal(store.persist.load().measurements.length,49999);
  store.transaction(() => store.audit({ts:'2020-01-01T00:00:00.000Z',user:'历史操作员',action:'历史审批'}));
  assert.equal(store.archiveAudit(),1);
  assert.equal(store.persist.load().auditArchive[0].user,'历史操作员');
});

test('first business upload keeps enrolled sample members and import previews match business deduplication', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-scenario-import-'));
  const {call,stop} = await serve(t,dir);
  await call('data/demo',{method:'POST'});
  const {members:[member]} = (await call('signing')).body;
  const password='isolated-test-password';
  const {cookie} = await call('signing/setup',{method:'POST',status:201,payload:{username:'manager',memberId:member.id,password}});
  await call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name:'现场规程.txt'}),
    {method:'POST',cookie,status:201,payload:Buffer.from('正式现场规程')});
  await call('bootstrap',{cookie});
  await call('signing/login',{method:'POST',payload:{username:'manager',password}});
  const ch=(await call('spcChars',{method:'POST',cookie,payload:{name:'检验宽度',unit:'mm',usl:12,lsl:8}})).body.row;
  const pre=async (target,text,options={})=>{
    const payload={filename:'验收.csv',target,base64:Buffer.from(text).toString('base64'),...options};
    const preview=(await call('import',{method:'POST',cookie,payload})).body;
    return {preview,apply:async()=>(await call('import',{method:'POST',cookie,payload:{...payload,commit:true,previewId:preview.previewId}})).body};
  };
  const csv='特性编号,测量时间,测量值,批次\n'+ch.id+',2026-11-15 09:00:00,10.01,B001\n'+ch.id+',2026-11-15 09:01:00,10.02,B001\n';
  assert.equal((await (await pre('measurements',csv)).apply()).imported,2);
  const resaved=await pre('measurements',csv.replaceAll('\n','\r\n'));
  assert.deepEqual([resaved.preview.accepted,resaved.preview.possibleDuplicates],[0,2]);
  assert.equal((await resaved.apply()).imported,0);
  const retest=await pre('measurements',csv.replaceAll('\n','\r\n'),{keepPossibleDuplicates:true});
  assert.equal(retest.preview.accepted,2);
  assert.equal((await retest.apply()).imported,2);
  const issues='问题,产品,车间,批次,发生日期\n组装漏装,轴套,装配一线,B100,';
  assert.equal((await (await pre('issues',issues+'2026-11-12')).apply()).imported,1);
  const second=await pre('issues',issues+'2026-11-15');
  assert.deepEqual([second.preview.accepted,(await second.apply()).imported],[1,1]);
  const duplicate=await pre('issues',issues+'2026-11-15\r\n');
  assert.deepEqual([duplicate.preview.accepted,duplicate.preview.overlaps],[0,1]);
  await stop();
  fs.rmSync(dir,{force:true,recursive:true});
});

test('8D advances only after approval of current D5 and RDQ reopens changed rejected trials for review', async(t)=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-scenario-states-'));
  const {call,stop} = await serve(t,dir);
  const tool = async(name,payload)=>(await call('tools/'+name,{method:'POST',payload})).body;
  const issue=(await call('issues',{method:'POST',payload:{title:'批次出现装配偏差',owner:'验收工程师'}})).body.row;
  const create=()=>tool('project_create',{title:'装配改进',issueId:issue.id});
  const id=(await create()).result.项目编号;
  assert(id);
  assert.equal((await create()).ok,false);
  const advance=(stage,content='隔离验证 '+stage)=>tool('project_advance',{id,stage,content});
  for (const stage of ['D1','D2','D3','D4','D5']) assert.equal((await advance(stage)).ok,true);
  assert.match((await advance('D6')).result.error,/OA 审批/);
  const sendOA=async()=>{
    const result=(await call('actions/oa_start_workflow',{method:'POST',payload:{requestId:randomUUID(),
      args:{type:'8D永久对策审批',title:'复核永久对策',relatedId:id,approvers:['验收复核人']}}})).body;
    assert.equal(result.ok,true,JSON.stringify(result));
    await call('workflows/'+encodeURIComponent(result.result.审批单号)+'/decision',{method:'POST',payload:{decision:'approved',approver:'验收复核人'}});
  };
  await sendOA();
  assert.equal((await advance('D5','已修改的永久对策')).ok,true);
  assert.match((await advance('D6')).result.error,/OA 审批/);
  await sendOA();
  for (const stage of ['D6','D7','D8']) assert.equal((await advance(stage)).ok,true);
  const closed=await call('actions/project_close',{method:'POST',payload:{requestId:randomUUID(),args:{id,summary:'验收结案'}}});
  assert.equal(closed.body.ok,true);
  assert.equal((await call('issues/'+encodeURIComponent(issue.id))).body.row.status,'已关闭');
  assert.equal((await call('todos')).body.rows.filter(row=>row.link===id&&!row.done).length,0);
  const project=(await call('rdq/project',{method:'POST',payload:{name:'研发试产'}})).body.project;
  const post=(name,payload,status=200)=>call('rdq/'+name,{method:'POST',payload,status});
  const trial=(await post('trial',{projectId:project.id,qty:100,defect:12})).body;
  await post('issue',{id:trial.issue.id,status:'已关闭'});
  const changed=(await post('trial',{id:trial.row.id,projectId:project.id,qty:100,defect:16})).body;
  assert.deepEqual([changed.issue.status,changed.issue.trialReviewRequired,changed.issue.closedAt],['整改中',true,null]);
  await post('issue',{id:trial.issue.id,status:'已关闭'},409);
  await post('issue',{id:trial.issue.id,status:'验证中',reviewed:true,reviewNote:'已核对批次和检验原始数据'});
  await post('project/gate',{id:project.id,gate:'通过',opinion:'已核对交付物'});
  const next=(await post('project/gate',{id:project.id,advance:true})).body.project;
  assert.equal(next.stageIndex,1);
  assert.equal(next.gateHistory[0].opinion,'已核对交付物');
  await stop();
  fs.rmSync(dir,{force:true,recursive:true});
});

test('signed conversation ownership and retained safety backups survive an independent restore',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-scenario-backup-'));
  const {call,base,stop}=await serve(t,path.join(dir,'source'));
  const member=(await call('members',{method:'POST',payload:{name:'质量主管',dept:'质量部'}})).body.row;
  const payload={memberId:member.id,username:'manager',password:'isolated-test-password'};
  const origin=await call('signing/setup',{method:'POST',status:201,payload});
  const saved=await fetch(base+'chat/stream',{method:'POST',headers:{cookie:origin.cookie,'Content-Type':'application/json'},
    body:JSON.stringify({mode:'xiaozhi',sessionId:'xz-private-restore',text:'归档验收私有会话'})});
  await saved.text();
  const id=(await call('backups',{method:'POST',cookie:origin.cookie,status:201})).body.id;
  const bytes=(await call('backups/'+id,{cookie:origin.cookie,binary:true})).body;
  const dest=await serve(t,path.join(dir,'target'));
  const manual=(await dest.call('backups',{method:'POST',status:201})).body.id;
  for (let i=0;i<6;i++) {
    const draft=(await dest.call('backups/restore/prepare',{method:'POST',payload:bytes,status:201})).body;
    await dest.call('backups/restore/'+draft.id,{method:'POST',payload:{confirm:'还原'}});
  }
  const list=(await dest.call('backups')).body.rows;
  assert.equal(list.filter(row=>row.kind==='safety').length,5);
  assert(list.some(row=>row.id===manual && row.kind==='manual'));
  await dest.call('backups/'+manual,{method:'DELETE',payload:{confirm:'删除备份'}});
  await dest.call('backups/'+manual,{status:404});
  assert.equal((await dest.call('chats?mode=xiaozhi')).body.rows.length,0);
  const actor=await dest.call('signing/setup',{method:'POST',status:201,payload});
  assert.notEqual(actor.body.actor.id,origin.body.actor.id);
  const threads=(await dest.call('chats?mode=xiaozhi',{cookie:actor.cookie})).body.rows;
  assert.deepEqual(threads.map(row=>row.id),['xz-private-restore']);
  await stop();
  await dest.stop();
  fs.rmSync(dir,{force:true,recursive:true});
});

test('a saved Xiaozhi citation blocks manual deletion of an uncontrolled original',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-scenario-file-citation-'));
  const {call,base,stop}=await serve(t,dir);
  const bytes=Buffer.from('锁紧抽样规格 RTF-7803，扭矩要求 15 牛米。');
  const doc=(await call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name:'锁紧规格.txt'}),
    {method:'POST',status:201,payload:bytes})).body.document;
  const response=await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({mode:'xiaozhi',text:'查企业知识库 锁紧抽样规格 RTF-7803',sessionId:'xz-cite-file'})});
  assert.match(await response.text(),new RegExp(doc.id));
  await call('enterprise-kb/files/'+doc.id,{method:'DELETE',status:409});
  assert.deepEqual((await call('enterprise-kb/files/'+doc.id,{binary:true})).body,bytes);
  await stop();
  fs.rmSync(dir,{force:true,recursive:true});
});
