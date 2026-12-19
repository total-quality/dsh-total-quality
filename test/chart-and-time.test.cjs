'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const {Store} = require('../src/lib/store');
const {seed} = require('../src/data/seed');
const {seedSme} = require('../src/data/seed-sme');
const demo = require('../src/lib/demo-data');

function browser() {
  const context = {};
  context.window = context;
  for (const file of ['ui','tool-wizards']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/js',file+'.js'),'utf8'),context);
  }
  return context;
}

test('audit, chat, reports and approval timestamps follow UTC+8 and keep unzoned times',()=>{
  const {UI}=browser();
  for(const [input,output] of [
    ['2026-12-14T02:04:01.999Z','2026-12-14 10:04'],
    ['2026-12-14T02:22:00Z','2026-12-14 10:22'],
    ['2026-12-14T00:54:00.000Z','2026-12-14 08:54'],
    ['2026-12-31T16:00:00Z','2027-01-01 00:00'],
    ['2026-12-14T10:58:00+08:00','2026-12-14 10:58'],
    ['2026-12-14T10:58','2026-12-14 10:58'],
    ['2026-12-14 10:58:59','2026-12-14 10:58'],
    ['2026-12-14','2026-12-14'],[null,'—'],['invalid','—']
  ]) assert.equal(UI.dt(input),output);
  assert.match(UI.recentAudit({rows:[{ts:'2026-12-14T02:04:00Z'}]},'audit'),/2026-12-14 10:04/);
});

test('pasted control chart renders time-less points, alarms, range and dynamic EWMA limits',()=>{
  const {QWizard}=browser();
  const values=QWizard.defs.controlchart.fields.find(f=>f.key==='values').def.split(',').map(Number);
  const spc=require('../src/lib/spc');
  for(const type of ['I-MR','EWMA']) {
    const data=spc.chartFor(spc.syntheticRows(values),type);
    const points=data.points.map(p=>({值:p.value,序号:p.index+1,UCL:p.ucl,LCL:p.lcl,超限:p.outOfControl}));
    const result={ok:true,点位明细:points,时间:Array(20).fill(null),控制限:{UCL:data.limits.ucl,LCL:data.limits.lcl,CL:data.limits.center},
      其他:[null,{记录:1},null]};
    if(data.secondary)result.波动图={名称:data.secondary.name,点位明细:data.secondary.points.map(p=>({值:p.value}))};
    const html=QWizard.render('stat_control_chart_calc',result);
    assert.equal((html.match(/<circle /g)||[]).length,type==='I-MR'?39:20);
    assert.doesNotMatch(html,/NaN|undefined|Cannot convert/);
    assert.match(html,/CL /);
    if(type==='EWMA')assert.equal((html.match(/<polyline /g)||[]).length,3);
    else assert.match(html,/MR 移动极差图/);
  }
});

for(const [scale,init] of [['sme',seedSme],['enterprise',seed]]) {
  test(scale+': new example approvals never start in the future. Only verified legacy examples are corrected',()=>{
    const store=new Store(), now=new Date('2026-12-14T02:51:00Z');
    init(store,now);
    const wf=store.db.workflows[0];
    const expected=wf.createdAt;
    assert.equal(expected,now.toISOString());
    for(const item of store.db.workflows) {
      const times=[item.createdAt,...item.approvers.map(p=>p.at).filter(Boolean)];
      assert(times.every((ts,i)=>ts<=now.toISOString() && (!i||ts>=times[i-1])));
    }
    const old=new Date(+now+10*3600000).toISOString();
    wf.createdAt=wf.updatedAt=old;
    const key='workflows/'+wf.id;
    const digest=createHash('sha256').update(JSON.stringify(wf)).digest('hex');
    const approval=new Date(+now+420000).toISOString();
    wf.history=[{action:'提交',at:old,user:wf.applicant,content:wf.content,round:1},
      {action:'批准',at:approval,user:wf.approvers[0].name,round:1}];
    wf.approvers[0].at=approval;
    wf.approvers[0].status='approved';
    wf.updatedAt=approval;
    store.db.meta.demoRecords={[key]:'unrelated'};
    demo.repairDemoSubmissions(store,scale,+now+86400000);
    assert.equal(store.db.workflows[0].createdAt,old);
    store.db.meta.demoRecords[key]=digest;
    demo.repairDemoSubmissions(store,scale,+now+86400000);
    const fixed=store.db.workflows[0];
    assert.equal(fixed.createdAt,expected);
    assert.equal(fixed.history[0].at,expected);
    assert.equal(fixed.history[1].at,approval);
    assert.equal(fixed.approvers[0].at,approval);
    assert.equal(fixed.updatedAt,approval);
    demo.repairDemoSubmissions(store,scale,+now+86400000);
    assert.deepEqual(fixed,store.db.workflows[0]);
    assert(!demo.preview(store.db,()=>false).candidates.has(key));
  });
}
