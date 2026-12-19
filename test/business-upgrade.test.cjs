'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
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
      if (process.argv[2] && !['local-policy','photo-policy','skill-chat'].includes(process.argv[2])) {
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
      if (process.argv[2] === 'skill-chat') host.setRuntime({model:'isolated-test',llm:{async complete({user}) {
        const {history=[]} = JSON.parse(user);
        return {finishReason:'stop',text:'历史角色=' + history.map(row=>row.role).join(',')};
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

test('Xiaozhi excludes the current follow-up from history and keeps skills separate', async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(),'qip-skill-chat-'));
  const {base} = await serve(t,data,'skill-chat');
  t.after(()=>fs.rmSync(data,{recursive:true,force:true}));
  async function ask(sessionId,text) {
    const res = await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({mode:'xiaozhi',sessionId,text})});
    assert.equal(res.status,200);
    const events = (await res.text()).split('\n').filter(line=>line.startsWith('data: {')).map(line=>JSON.parse(line.slice(6)));
    return events.find(event=>event.type==='done')?.content;
  }
  assert.equal(await ask('xz-skill-why','用5Why排查根因'),'历史角色=');
  assert.equal(await ask('xz-skill-why','继续分析'),'历史角色=user,assistant');
  assert.equal(await ask('xz-skill-8d','请以 8D 工作法为框架'),'历史角色=');
});

test('enterprise header follows the saved company, even when a legacy brand is stale', async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qip-header-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const original = '全质开源质量平台';
  const first = await serve(t, data);
  const { defaults } = (await first.call('naming')).body;
  assert.equal((await first.call('bootstrap')).body.brand, original);
  const save = (company) => first.call('naming', { method: 'POST', payload: { ...defaults, company, brand: '过期的名称' } });
  await save('  新城精密部件有限公司  ');
  assert.equal((await first.call('brand')).body.brand, '新城精密部件有限公司');
  await save('某制造型企业');
  assert.equal((await first.call('bootstrap')).body.brand, original);
  await save(defaults.company);
  assert.equal((await first.call('brand')).body.brand, original);
  await first.stop();
  const old = new Store();
  await old.init(data, { scale: 'sme' });
  old.transaction(() => {
    old.setSetting('org.company', '东湖制造有限公司');
    old.setSetting('brand', original);
  });
  old.persist.close();
  const restarted = await serve(t, data);
  assert.equal((await restarted.call('bootstrap')).body.brand, '东湖制造有限公司');
  assert.equal((await restarted.call('naming')).body.brand, '东湖制造有限公司');
  await restarted.stop();
});

test('unified workbench opens an existing workspace locally and retires role-specific access', async t => {
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'qip-unified-'));
  const oldDirectory=path.join(data,'signing-accounts.json');
  const formerDirectory=JSON.stringify({accounts:[{id:'former',role:'manager',memberId:'legacy',name:'历史人员'}],delegations:[]});
  fs.writeFileSync(oldDirectory,formerDirectory);
  const {call,stop,base}=await serve(t,data);
  t.after(async()=>{await stop();fs.rmSync(data,{recursive:true,force:true});});
  assert.equal((await call('bootstrap')).body.ok,true);
  const oldHeaders={'X-QIP-Workbench':'employee'};
  assert.equal((await call('bootstrap',{headers:oldHeaders})).body.ok,true);
  await call('bootstrap',{headers:{'X-Forwarded-For':'192.0.2.50'},status:403});
  for (const [route,method] of [['signing','GET'],['signing/login','POST'],['signing/accounts','POST'],
    ['workbench/employee','GET'],['workbench/data','GET'],['workbench/supervision','GET'],
    ['workbench/files','POST'],['intake/records','POST'],['kb-federation/keys','POST']]) {
    await call(route,{method,status:404});
  }
  const team=(await call('members',{method:'POST',payload:{name:'质量工程师',dept:'质量部'}})).body.row;
  const issue=(await call('issues',{method:'POST',payload:{title:'抽样发现轴套尺寸偏大',description:'抽样 3 件超上限',model:'产品甲',workshop:'一车间'}})).body.row;
  const issueId=encodeURIComponent(issue.id);
  const assigned=(await call('issues/'+issueId,{method:'PUT',payload:{ownerMemberId:team.id,verifyResult:'复测 10 件均符合'}})).body.row;
  assert.equal(assigned.owner,team.name);
  const review=(await call('workbench/cases/'+issueId+'/request-review',{method:'POST',payload:{requestId:randomUUID(),note:'整改后复测 10 件合格'}})).body.row;
  assert.equal(review.status,'验证中');
  const accepted=(await call('workbench/cases/'+issueId+'/decision',{method:'POST',payload:{reviewId:review.review.id,decision:'accepted',opinion:'复测数据已核对'}})).body.row;
  assert.equal(accepted.status,'已关闭');
  const workflow=(await call('actions/oa_start_workflow',{method:'POST',payload:{requestId:randomUUID(),args:{title:'统一工作台审批',type:'临时措施审批'}}})).body;
  assert.equal(workflow.ok,true);
  const key=encodeURIComponent(workflow.result.审批单号);
  const pending=(await call('workflows/'+key)).body.row;
  let approved;
  for (const {name} of pending.approvers) {
    approved=(await call('workflows/'+key+'/decision',{method:'POST',payload:{decision:'approved',approver:name}})).body.row;
  }
  assert.equal(approved.status,'approved');
  await call('backups',{method:'POST',status:201});
  await call('remote-kb/status',{status:404});
  assert.equal(fs.readFileSync(oldDirectory,'utf8'),formerDirectory);
  const html=await fetch(new URL('../?qipView=employee',base)).then(response=>response.text());
  assert.match(html,/id="nav"/);
  assert.doesNotMatch(html,/employeeNav|员工账号|员工签核|切换工作台/);
});

test('model access defaults to local, is acknowledged locally and respects named document scope', async (t) => {
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'qip-model-data-'));
  const {call,stop,base}=await serve(t,data,'local-policy');
  t.after(async()=>{await stop();fs.rmSync(data,{recursive:true,force:true});});
  assert.equal((await call('settings/model-data',{})).body.mode,'local');
  await call('settings',{method:'POST',payload:{settings:{modelDataMode:'approved'}}});
  assert.equal((await call('settings/model-data',{})).body.mode,'local');
  await call('settings/model-data',{method:'PUT',status:400,payload:{mode:'approved'}});
  assert.equal((await call('settings/test-llm',{method:'POST'})).body.ok,true);
  const uploads=[];
  for (const [product,number] of [['产品甲',3],['产品乙',5]]) {
    const {body:{document}}=await call('enterprise-kb/files?'+new URLSearchParams({folderId:'work-instructions',name:product+'抽样说明.txt'}),
      {method:'POST',status:201,payload:Buffer.from(product+' 进料螺纹检验要求，每批随机抽样 '+number+' 件。'+product.at(-1)+'侧机密抽样标记')});
    await call('enterprise-kb/files/'+document.id+'/version',{method:'PUT',
      payload:{documentNumber:'SAMPLE-'+number,revision:'A',revisionState:'released',effectiveFrom:'2020-01-01',product}});
    uploads.push(document);
  }
  const ask=payload=>fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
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
    const result=(await call(route,{method:'POST',payload:{[key]:'如何制定来料检验计划？'}})).body;
    assert.match(result.text,/模型已运行/);
    assert.deepEqual(result.sources,[]);
  }
  await call('settings/model-data',{method:'PUT',payload:{mode:'approved',confirm:'允许模型处理'}});
  assert.equal((await call('settings/model-data',{})).body.mode,'approved');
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
  await call('settings/model-data',{method:'PUT',payload:{mode:'local'}});
  assert.equal((await call('settings/model-data',{})).body.mode,'local');
});

test('growth metrics use persisted department records, effective documents and audited manager edits', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qip-growth-'));
  const app = await serve(t, data);
  let restarted;
  t.after(async () => { await app.stop(); await restarted?.stop(); fs.rmSync(data, {recursive:true,force:true}); });
  const { call } = app;
  const get = endpoint => call(endpoint).then(({body}) => body);
  const before = await get('growth');
  const {body:{row:member}} = await call('members',{method:'POST',payload:{name:'新入职员工',dept:'待调入'}});
  await call('growth',{headers:{'X-Forwarded-For':'192.0.2.50'},status:403});
  const update = {method:'PUT',payload:{updatedAt:member.updatedAt, joinDepartment:true,
    seniority:1, growthStage:2, skills:{'8D':90}}};
  const goals = { independentWeeks:5,firstPassTarget:92 };
  await call('growth/goals', {method:'PUT',headers:{'X-Forwarded-For':'192.0.2.50'},payload:goals,status:403});
  await call('growth/goals', {method:'PUT',payload:{...goals,firstPassTarget:103},status:400});
  await call('growth/goals', {method:'PUT',payload:goals});
  await call('growth/members/'+member.id, update);
  await call('growth/members/'+member.id, {...update,status:409});
  const {body:{document}} = await call('enterprise-kb/files?'+new URLSearchParams({folderId:'work-instructions',name:'新人检验训练.txt'}), {
    method:'POST',status:201,payload:Buffer.from('新人检验训练：抽查量具使用和测量误差。'),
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
  await call('enterprise-kb/files/'+document.id+'/version', {method:'PUT',
    payload:{documentNumber:'TRAIN-01',revision:'A',revisionState:'released',effectiveFrom:'2099-01-01'}});
  assert.equal((await get('growth')).documentCount,before.documentCount);
  const audit = await get('audit?limit=10');
  assert(audit.rows.some((row) => row.action==='更新带教目标' && row.user==='本机使用者'));
  assert(audit.rows.some((row) => row.action==='更新成员带教档案'));
  await app.stop();
  restarted = await serve(t,data);
  const {body:loaded} = await restarted.call('growth');
  assert.deepEqual(loaded.goals,goals);
  assert.deepEqual(loaded.completed,active.completed);
});

test('the remote knowledge module is unavailable through legacy API paths', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'qip-remote-knowledge-disabled-'));
  const { call, stop } = await serve(t, data);
  t.after(async () => { await stop(); fs.rmSync(data, { recursive: true, force: true }); });
  for (const route of ['status', 'documents', 'search', 'documents/old-reference']) {
    await call('remote-kb/' + route, { status: 404 });
  }
  for (const route of ['probe', 'connection']) {
    await call('remote-kb/' + route, { method: 'POST', payload: {}, status: 404 });
  }
  await call('remote-kb/connection', { method: 'DELETE', status: 404 });
  assert((await call('enterprise-kb')).body.ok);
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
  await call('workbench/sources',{headers:{'X-Forwarded-For':'192.0.2.50'},status:403});
});

test('chat revisions replace the searchable version on confirmation and preserve historical originals across restart', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-kb-revision-'));
  const office = require('../src/lib/office');
  let {call,base,stop} = await serve(t,dir,'revision');
  const name = '轴套来料抽样细则.docx';
  const original = office.docxWrite([{type:'p',text:'来料进厂后每批抽样 3 件。'},{type:'p',text:'保留检验签核记录。'}]);
  const upload = async (name, payload) => (await call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name}),{
    method:'POST',payload,status:201,
  })).body.document;
  const file = await upload(name,original);
  const send = async (text,headers={},sessionId='xz-revision-test',extra={},status=200) => {
    const response = await fetch(base+'chat/stream',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({mode:'xiaozhi',text,sessionId,...extra})});
    assert.equal(response.status,status);
    const lines = await response.text();
    if (status!==200) return lines;
    return lines.split(/\r?\n/).filter(line=>line.startsWith('data: {')).map(line=>JSON.parse(line.slice(6)));
  };
  const question = '请把《轴套来料抽样细则》的“每批抽样 3 件”改为“每批抽样 5 件”。';
  assert.equal(require('../src/lib/kb-revision').requested('帮我查一下《轴套来料抽样细则》最近的更新内容'),false);
  assert.match((await send('请把《轴套来料抽样细则》C 版的抽样规则改成每批 5 件。',{},'xz-absent')).at(-1).content,/指定的版次/);
  await send(question,{'X-Forwarded-For':'192.0.2.50'},'xz-unauthorized',{},403);
  const preview = (await send(question)).find(event=>event.kind==='knowledgeRevision');
  const stale = (await send(question.replace('5 件','9 件'),{},'xz-stale')).find(event=>event.kind==='knowledgeRevision');
  assert.equal(preview.state,'pending');
  assert.deepEqual(preview.changes.map(({from,to})=>[from,to]),[['每批抽样 3 件','每批抽样 5 件']]);
  assert.equal((await call('enterprise-kb')).body.files.filter(row=>row.name===name).length,1);
  await call('enterprise-kb/revisions/'+preview.id,{method:'POST',headers:{'X-Forwarded-For':'192.0.2.50'},payload:{approved:true},status:403});
  const decide = (id,approved=true) => call('enterprise-kb/revisions/'+id,{method:'POST',payload:{approved}});
  await stop();
  ({call,base,stop} = await serve(t,dir,'revision'));
  const history = async () => (await call('chats/xz-revision-test?mode=xiaozhi')).body.row.messages.at(-1).pending[0];
  assert.equal((await history()).state,'pending');
  const result = await Promise.all([decide(preview.id),decide(preview.id)]);
  const updatedId = result[0].body.preview.documentId;
  assert.equal(result[1].body.preview.documentId,updatedId);
  assert.equal((await history()).state,'updated');
  await call('enterprise-kb/revisions/'+stale.id,{method:'POST',payload:{approved:true},status:409});
  const files = async () => (await call('enterprise-kb')).body.files;
  assert.equal((await files()).filter(row=>row.name===name).length,2);
  const metadata = (await files()).find(row=>row.id===updatedId);
  assert.equal(metadata.revisionState,'released');
  assert.equal(metadata.revision,'R1');
  assert.equal(metadata.supersedes,file.id);
  assert.equal(metadata.effective,1);
  const download = async id => (await call('enterprise-kb/files/'+id,{binary:true})).body;
  assert((await download(file.id)).equals(original));
  const revision = office.zipRead(await download(updatedId));
  const xml = revision['word/document.xml'].toString();
  assert.match(xml,/每批抽样 5 件/);
  assert.match(xml,/保留检验签核记录/);
  assert(!revision['word/styles.xml'] || revision['word/styles.xml'].equals(office.zipRead(original)['word/styles.xml']));
  await call('enterprise-kb/files/'+file.id,{method:'DELETE',status:409});
  assert.equal((await files()).find(row=>row.id===file.id).effective,0);
  const undoQuery = '请把《轴套来料抽样细则》的“每批抽样 5 件”改为“每批抽样 3 件”。';
  const undo = (await send(undoQuery,{},'xz-undo')).find(event=>event.kind==='knowledgeRevision');
  const undoneId = (await decide(undo.id)).body.preview.documentId;
  const versions = await files();
  assert.equal(versions.find(row=>row.id===undoneId).effectiveFrom,metadata.effectiveFrom);
  assert.equal(versions.find(row=>row.id===undoneId).revision,'R2');
  assert.equal(versions.find(row=>row.id===updatedId).effective,0);
  assert.equal(versions.find(row=>row.id===undoneId).effective,1);
  assert.match(office.zipRead(await download(undoneId))['word/document.xml'].toString(),/每批抽样 3 件/);
  const survey = (await call('qms/survey/sources')).body;
  assert.deepEqual(survey.sources.filter(row=>row.name===name).map(row=>row.id),[undoneId]);
  const library = require('../src/lib/company-library').open(dir);
  try {
    assert.deepEqual([...new Set(library.search('来料进厂 每批抽样','company',true).map(row=>row.id))],[undoneId]);
  } finally { library.close(); }

  const calc = await upload('抽样参数.xlsx',office.xlsxWrite([{name:'首件',rows:[['下限','备注'],[14,'扭矩']]}]));
  const excelPreview = (await send('请把《抽样参数.xlsx》的首件工作表 A2 单元格下限改成 18。',{},'xz-excel',
    {revisionFileId:calc.id})).find(event=>event.kind==='knowledgeRevision');
  assert.equal(excelPreview.changes[0].where,'首件!A2');
  const cancel = (await send('请修改《抽样参数.xlsx》的 A2 单元格为 18。',{},'xz-cancel',
    {revisionFileId:calc.id})).find(event=>event.kind==='knowledgeRevision');
  const excel = (await decide(excelPreview.id)).body.preview.documentId;
  assert.match(office.zipRead(await download(excel))['xl/worksheets/sheet1.xml'].toString(),/<c r="A2"[^>]*><v>18<\/v><\/c>/);
  assert.deepEqual((await files()).filter(row=>row.effective && [undoneId,excel].includes(row.id)).map(row=>row.id).sort(),[undoneId,excel].sort());
  assert.equal((await decide(cancel.id,false)).body.preview.state,'rejected');
  await call('enterprise-kb/revisions/'+cancel.id,{method:'POST',payload:{approved:true},status:409});

  const governed = await upload('转轴出厂规程.docx',office.docxWrite([{type:'p',text:'每批检验 2 件。'}]));
  const upcoming = await upload('转轴出厂规程B.docx',office.docxWrite([{type:'p',text:'每批检验 8 件。'}]));
  const publish = (id,revision,effectiveFrom,supersedes='') => call('enterprise-kb/files/'+id+'/version',{
    method:'PUT',payload:{documentNumber:'QC-020',revision,effectiveFrom,supersedes,revisionState:'released',product:'转轴',process:'出厂检验'},
  });
  await publish(governed.id,'A',metadata.effectiveFrom);
  const tomorrow = new Date(Date.now()+86400000).toLocaleDateString('en-CA');
  await publish(upcoming.id,'B',tomorrow,governed.id);
  const controlled = (await send('请把《转轴出厂规程.docx》的“每批检验 2 件”改为“每批检验 4 件”。',{},'xz-controlled'))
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
  const {docxWrite,zipRead}=require('../src/lib/office');
  const source=docxWrite([{type:'p',text:'检验记录存档以企业正式的制度文件为准。'},{type:'p',text:'四、记录：'}]);
  const uploads=[];
  for(const [,folderId,name] of plan){
    uploads.push((await call('enterprise-kb/files?'+new URLSearchParams({name,folderId}),{
      method:'POST',payload:source,status:201,
    })).body.document);
  }
  await call('qms/survey',{method:'POST',payload:{survey:{certs:['IATF16949'],products:'试用轴套',documentPrefix:'QA'}}});
  await call('settings/model-data',{method:'PUT',payload:{mode:'local'}});
  const blocked=await call('qms/jobs',{method:'POST',payload:{type:'manual',family:'AAA'},status:403});
  assert.match(blocked.body.error,/模型数据权限/);
  await call('settings/model-data',{method:'PUT',payload:{mode:'approved',confirm:'允许模型处理'}});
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
    const preview=(await call('qms/doc/'+doc.id)).body.doc;
    assert.match(preview.content,/ZXQ-71430/);
    const word=(await call('qms/doc/'+doc.id+'/docx',{binary:true})).body;
    assert.match(zipRead(word)['word/document.xml'].toString(),/ZXQ-71430/);
    const bundle=zipRead((await call('qms/jobs/'+job.id+'/zip',{binary:true})).body);
    assert(Object.values(bundle).some((file)=>file.equals(word)));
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

test('import previews after the first business upload match deduplication', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-scenario-import-'));
  const {call,stop} = await serve(t,dir);
  await call('data/demo',{method:'POST'});
  await call('enterprise-kb/files?'+new URLSearchParams({folderId:'quality-manuals',name:'现场规程.txt'}),
    {method:'POST',status:201,payload:Buffer.from('正式现场规程')});
  await call('bootstrap');
  const ch=(await call('spcChars',{method:'POST',payload:{name:'检验宽度',unit:'mm',usl:12,lsl:8}})).body.row;
  const pre=async (target,text,options={})=>{
    const payload={filename:'验收.csv',target,base64:Buffer.from(text).toString('base64'),...options};
    const preview=(await call('import',{method:'POST',payload})).body;
    return {preview,apply:async()=>(await call('import',{method:'POST',payload:{...payload,commit:true,previewId:preview.previewId}})).body};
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


test('R&D and supplier material libraries keep defaults, ownership, backups and project-scoped chat',async(t)=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-project-materials-'));
  const {call,stop,base}=await serve(t,dir);
  t.after(async()=>{await stop();fs.rmSync(dir,{recursive:true,force:true});});
  const post=(route,payload,status=200)=>call(route,{method:'POST',payload,status}).then(({body})=>body);
  const get=(route)=>call(route).then(({body})=>body);
  const a=(await post('rdq/project',{})).project;
  const b=(await post('rdq/project',{})).project;
  assert.deepEqual([a.name,b.name],['研发项目一','研发项目二']);
  const custom=(await post('rdq/project',{name:'旧图纸替换项目'})).project;
  assert.equal(custom.name,'旧图纸替换项目');
  const next=await get('rdq/projects');
  assert.equal(next.nextProjectName,'研发项目三');
  const ap='rdq/library/'+encodeURIComponent(a.id);
  const bp='rdq/library/'+encodeURIComponent(b.id);
  const first=await get(ap);
  assert.deepEqual(first.folders.map(row=>row.name),['综合资料']);
  const root=first.defaultFolderId;
  assert.equal((await get(ap)).defaultFolderId,root);
  assert.notEqual((await get(bp)).defaultFolderId,root);
  const top=(await post(ap+'/folders',{name:'图纸分类',parentId:''})).folder;
  const sub=(await post(ap+'/folders',{name:'验证子目录',parentId:top.id})).folder;
  assert.equal(sub.parentId,top.id);
  assert.equal((await get(ap)).folders[0].id,root);
  await post(bp+'/folders',{name:'拒绝跨项目',parentId:sub.id},404);
  await call(ap+'/folders/'+root,{method:'DELETE',status:409});
  const bytes=Buffer.from('同轴度预检指标小于0.05毫米，待复测。');
  const file=(await post(ap+'/files?'+new URLSearchParams({name:'同轴度试验记录.txt',folder:sub.id}),bytes)).document;
  assert.equal(file.folderId,sub.id);
  assert.equal((await post(ap+'/files?'+new URLSearchParams({name:'同轴度试验记录.txt',folder:sub.id}),bytes)).duplicate,true);
  assert((await call(ap+'/files/'+file.id,{binary:true})).body.equals(bytes));
  await call(bp+'/files/'+file.id,{status:404});
  const plain=(await post(bp+'/files?'+new URLSearchParams({name:'无关项目记录.txt'}),Buffer.from('独立项目'))).document;
  assert.equal(plain.folderId,(await get(bp)).defaultFolderId);

  const supplier=(await post('sqm/supplier',{name:'旧供应商档案'})).supplier;
  const sp='sqm/library/'+encodeURIComponent(supplier.id);
  const old=(await post(sp+'/folders',{name:'综合资料',parentId:''})).folder;
  const vendor=await get(sp);
  assert.equal(vendor.defaultFolderId,old.id);
  assert.deepEqual(vendor.folders.map(row=>row.name),['综合资料']);

  const chatId='rdq-'+randomUUID();
  const question={mode:'rdq',projectId:a.id,text:'查找同轴度试验项目资料',sessionId:chatId};
  const chat=await fetch(base+'chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(question)});
  assert.equal(chat.status,200);
  const events=(await chat.text()).split('\n').filter(line=>line.startsWith('data: {')).map(line=>JSON.parse(line.slice(6)));
  const sources=events.find(event=>event.type==='sources')?.sources;
  assert(sources?.some(source=>source.title==='同轴度试验记录.txt'));
  assert(!sources.some(source=>source.title==='无关项目记录.txt'));
  assert((await get('chats?'+new URLSearchParams({mode:'rdq',projectId:a.id}))).rows.some(row=>row.id===chatId));
  assert(!(await get('chats?mode=rdq')).rows.some(row=>row.id===chatId));
  await post('chat/stream',{...question,projectId:b.id},404);

  const backup=await post('backups',{},201);
  const archive=(await call('backups/'+backup.id,{binary:true})).body;
  await call(ap+'/files/'+file.id,{method:'DELETE'});
  const restore=await post('backups/restore/prepare',archive,201);
  await post('backups/restore/'+restore.id,{confirm:'还原'});
  assert.equal((await get(ap)).defaultFolderId,root);
  assert((await call(ap+'/files/'+file.id,{binary:true})).body.equals(bytes));
});


test('R&D example names are numbered on load and on upgrade without replacing custom names', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qip-rd-example-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const initial = await serve(t, dir);
  await initial.call('data/demo', { method: 'POST' });
  const { rows, nextProjectName } = (await initial.call('rdq/projects')).body;
  assert.deepEqual(rows.map(({ name }) => name), ['研发项目一', '研发项目二', '研发项目三']);
  assert.equal(nextProjectName, '研发项目四');
  await initial.stop();

  const fixture = new Store();
  await fixture.init(dir, { scale: 'sme' });
  const digest = (row) => createHash('sha256').update(JSON.stringify(row)).digest('hex');
  fixture.transaction(() => {
    const projects = fixture.col('rdprojects').all();
    const legacy = { ...projects[0], name: '产品甲二代·轻量化外壳' };
    fixture.replace('rdprojects', [legacy, { ...projects[1], name: '客户自定义项目' }, projects[2],
      { id: 'RDP-CUSTOM', name: '研发项目一' }]);
    fixture.db.meta.demoRecords['rdprojects/RDP-001'] = digest(legacy);
    delete fixture.db.meta.rdExampleNamesNumbered;
  });
  fixture.persist.close();

  const upgraded = await serve(t, dir);
  const list = (await upgraded.call('rdq/projects')).body.rows;
  assert.deepEqual(list.map(({ id, name }) => [id, name]), [
    ['RDP-001', '研发项目四'], ['RDP-002', '客户自定义项目'], ['RDP-003', '研发项目三'], ['RDP-CUSTOM', '研发项目一'],
  ]);
  const { project, dfmea } = (await upgraded.call('rdq/project/RDP-001')).body;
  assert.equal(project.updatedAt, rows[0].updatedAt);
  assert(dfmea.some((record) => record.projectId === 'RDP-001'));
  await upgraded.stop();

  const saved = new Store();
  await saved.init(dir, { scale: 'sme' });
  assert.equal(saved.db.meta.demoRecords['rdprojects/RDP-001'], digest(saved.col('rdprojects').get('RDP-001')));
  saved.persist.close();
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

test('platform templates and expert sources are hidden while generation and expert answers still work', {timeout:90000}, async (t) => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-platform-template-'));
  const expertLibrary=require('../src/lib/company-library');
  const {docxWrite,zipRead}=require('../src/lib/office');
  const [profile]=expertLibrary.experts;
  const seed=expertLibrary.open(dir);
  const stream=bytes=>require('node:stream').Readable.from([bytes]);
  const {document:expert}=await seed.upload(expertLibrary.expertFolder(profile.slug),profile.name+'资料.docx',
    stream(docxWrite([{type:'p',text:profile.name+'讲义，匿名检验识别码 TP-7821。'}])));
  const {document:legacy}=await seed.upload('quality-manuals','旧平台模板.docx',
    stream(docxWrite([{type:'p',text:'旧平台原件，不参与搜索。'}])),{createdAt:'1970-01-01T00:00:00.000Z'});
  seed.saveLegacySource(legacy.id,'old-platform/template');
  seed.close();
  const db=new DatabaseSync(path.join(dir,'enterprise-knowledge.db'));
  const [platform]=require('../resources/qms-templates/manifest.json');
  db.prepare('UPDATE documents SET legacyOriginal=1, sha=? WHERE id=?').run(platform.originalDigest,legacy.id);
  db.close();

  const {call,stop}=await serve(t,dir,true);
  const kb=(await call('enterprise-kb')).body;
  assert(!kb.folders.some(folder=>folder.scope!=='company'));
  assert.deepEqual(kb.files,[]);
  for (const {id} of [expert,legacy]) {
    await call('enterprise-kb/files/'+id,{status:404});
    await call('enterprise-kb/passages/'+id,{status:404});
  }
  assert.deepEqual(Object.keys((await call('enterprise-kb/experts')).body).sort(),['experts','ok']);
  const hidden=expertLibrary.open(dir,{hiddenTemplateDigests:[platform.originalDigest]});
  let receivedPrivateEvidence=false;
  const response=await expertLibrary.answer(hidden,{async complete({user}) {
    receivedPrivateEvidence=Boolean(JSON.parse(user).evidence.some(text=>text.includes('TP-7821')));
    return {text:'请核对检验条件。',finishReason:'stop'};
  }},{text:'匿名检验识别码 TP-7821'},new AbortController().signal);
  assert(receivedPrivateEvidence);
  assert.deepEqual(response.sources,[]);
  assert(!response.text.includes('TP-7821'));
  assert.deepEqual(hidden.search('旧平台原件','company'),[]);
  hidden.close();

  await call('qms/survey',{method:'POST',payload:{survey:{
    certs:['IATF 16949','ISO 9001','ISO 14001','ISO 45001'],products:'试用轴套',documentPrefix:'PL',
  }}});
  for(const family of ['AAA','BBB','CCC','DDD']){
    for(const type of ['manual','procedure']){
      const body=(await call('qms/jobs?'+new URLSearchParams({type,family}))).body;
      assert.equal(body.templateIssue,'');
      assert.equal(body.family.code,family);
      assert(body.plan.length>0 && body.plan.every(item=>item.folderId===null && item.sourcePath==='平台模板' && !item.filename && !item.id));
    }
  }
  for(const type of ['manual','procedure']){
    const {job}=(await call('qms/jobs',{method:'POST',payload:{type,family:'DDD'},status:202})).body;
    let result;
    for(let retry=0;retry<500;retry++){
      result=(await call('qms/jobs/'+job.id)).body.job;
      if (!['queued','running'].includes(result.status)) break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert(['succeeded','partial'].includes(result.status),JSON.stringify(result));
    const {rows}=(await call('qms/docs?type='+type+'&run='+job.id)).body;
    assert(rows.length>0);
    const [doc]=rows;
    const preview=(await call('qms/doc/'+doc.id)).body.doc;
    assert.match(preview.content,/平台模板/);
    const download=(await call('qms/doc/'+doc.id+'/docx',{binary:true})).body;
    assert(zipRead(download)['word/document.xml']);
    assert(Object.values(zipRead((await call('qms/jobs/'+job.id+'/zip',{binary:true})).body)).some(file=>file.equals(download)));
  }
  const uploaded=(await call('enterprise-kb/files?'+new URLSearchParams({name:'DDD 企业手册.docx',folderId:'quality-manuals'}),{
    method:'POST',payload:docxWrite([{type:'p',text:'企业自己的生效手册。'}]),status:201,
  })).body.document;
  const selected=(await call('qms/jobs?type=manual&family=DDD')).body;
  assert.deepEqual(selected.plan.map(item=>item.id),[uploaded.id]);
  assert.deepEqual((await call('enterprise-kb')).body.files.map(item=>item.id),[uploaded.id]);

  await stop();
  fs.rmSync(dir,{recursive:true,force:true});
});

test('manual demo removal recognizes only provable status switches and invalidates stale previews',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-status-only-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const {call,stop}=await serve(t,dir);
  await call('data/demo',{method:'POST'});
  const issue='issues/'+encodeURIComponent('#QI-S-0116');
  await call(issue,{method:'PUT',payload:{status:'QRQC 跟踪'}});
  const plan=(await call('data/management')).body;
  assert.deepEqual(plan.statusOnly,['#QI-S-0116']);
  assert.equal(plan.remove.issues,48);
  await call(issue,{method:'PUT',payload:{status:'监控中'}});
  await call('data/demo/remove',{method:'POST',payload:{token:plan.token},status:409});
  const fresh=(await call('data/management')).body;
  assert.deepEqual(fresh.statusOnly,['#QI-S-0116']);
  const removed=(await call('data/demo/remove',{method:'POST',payload:{token:fresh.token}})).body.removed;
  assert.equal(removed.issues,48);
  assert.equal((await call('health')).body.counts.issues,0);
  await stop();
});

test('signatures, evidence, receipts and business links protect status-only examples',()=>{
  const demo=require('../src/lib/demo-data');
  const {changeIssue}=require('../src/lib/quality-state');
  const store=new Store();
  demo.load(store,'sme');
  const id='#QI-S-0116',issue=store.col('issues').get(id);
  changeIssue(store,issue,{status:'QRQC 跟踪'},'test');
  const plan=(db,hasEvidence=()=>false)=>demo.preview(db,()=>false,undefined,undefined,{includeStatusOnly:true,hasEvidence});
  assert.deepEqual(demo.preview(store.db,()=>false).statusOnly,[]);
  assert.deepEqual(plan(store.db).statusOnly,[id]);
  assert.deepEqual(plan(store.db,i=>i===id).statusOnly,[]);
  assert.equal(plan(store.db,i=>i==='#QI-S-0121').candidates.has('issues/#QI-S-0121'),false);
  for(const mutate of [
    (db,row)=>row.history.at(-1).signature='signed',
    (db,row)=>row.receipt={id:'signed'},
    (db,row)=>row.owner='业务人员',
    (db,row)=>row.history.at(-1).note='实测记录',
    db=>db.todos.push({id:'real-task',issueId:id}),
    db=>delete db.meta.demoRecords['issues/'+id],
  ]){
    const copy=structuredClone(store.db);
    mutate(copy,copy.issues.find(x=>x.id===id));
    assert.equal(plan(copy).candidates.has('issues/'+id),false);
  }
});
