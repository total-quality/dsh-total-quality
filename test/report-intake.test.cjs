'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {draft,localDraft,validateFields}=require('../src/lib/report-draft');
const {zipWrite,xlsxWrite}=require('../src/lib/office');
const {create}=require('../src/lib/issue-photos');
const file=(name,bytes)=>({name,data:Buffer.from(bytes).toString('base64')});
const similar=()=>[];
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR3sAAAAASUVORK5CYII=';
test('local intake distinguishes sample count from defects and preserves unknown values',async()=>{
  const a=localDraft('昨晚二车间巡检，门板有缩水，800 件里挑出 60 件，已隔离这 60 件。');
  assert.deepEqual([a.workshop,a.total,a.quantity,a.owner,a.occurredAt,a.containment],['二车间',800,60,'','','已隔离这 60 件']);
  const b=localDraft('客户退回 3 台门锁，批次 LK-1208。');
  assert.deepEqual([b.severity,b.batch,b.total,b.quantity],['A','LK-1208',null,3]);
  const c=localDraft('抽检100件，偏差为 0.2 mm，不良率3%，已隔离20件。');
  assert.equal(c.quantity,null);
  assert.equal(c.total,100);
  assert.deepEqual(validateFields({quantity:0,total:null}),{quantity:0,total:null});
  for(const bad of [{total:2,quantity:3},{quantity:-1},{total:2.5},{quantity:[3]},{criterion:'a'.repeat(501)}]){
    assert.throws(()=>validateFields(bad),{status:400});
  }
});
test('a Word complaint alone produces an editable draft and checks similar issues',async()=>{
  const doc=zipWrite([{name:'word/document.xml',data:'<w:document><w:p><w:r><w:t>客户退回 3 台门锁，锁舌无法复位。</w:t></w:r></w:p></w:document>'}]);
  const r=await draft({text:'',files:[file('客户投诉.docx',doc)]},{similar:q=>[{问题:q}]});
  assert.equal(r.ai,false);
  assert.equal(r.fields.quantity,3);
  assert.match(r.matches[0].问题,/无法复位/);
});
test('Excel and CSV tables are read by header without mixing incidents',async()=>{
  const rows=[['问题描述','不良数量','涉及总数','产品','车间'],['外观划痕',4,40,'车门','装配车间'],['螺纹损坏',5,90,'螺钉','机加']];
  for(const f of [file('缺陷.xlsx',xlsxWrite([{name:'现场',rows}])),file('缺陷.csv',rows.map(r=>r.join(',')).join('\n'))]){
    const r=await draft({text:'',files:[f]},{similar});
    const d=r.fields;
    assert.deepEqual([d.title,d.quantity,d.total,d.model,d.workshop],['外观划痕',4,40,'车门','装配车间']);
    assert.match(r.warnings.join(''),/多条/);
  }
});
test('image failure retries text with masking and rejects unsupported model guesses',async()=>{
  let calls=0;
  const llm={async complete({photos,user}){
    calls++;
    assert.doesNotMatch(user,/私密号码/);
    if(photos.length)throw Error('text only');
    return {text:JSON.stringify({title:'尺寸超差',quantity:99,owner:'虚构人',model:'虚构产品'})};
  }};
  const r=await draft({text:'抽检 100 件发现 3 件超差。私密号码',images:[png]},{
    llm,similar,mask:text=>text.replace('私密号码','***')});
  assert.equal(calls,2);
  assert.equal(r.ai,true);
  assert.match(r.warnings.join(''),/图片未能识别/);
  assert.deepEqual([r.fields.quantity,r.fields.owner,r.fields.model],[3,'','']);
  await assert.rejects(draft({text:'',images:[png]},{similar}),{status:400});
});
test('a vision model may draft from images alone, with no automatic registration',async()=>{
  const r=await draft({text:'',images:[png]},{similar,llm:{async complete({photos}){
    assert.equal(photos[0].mediaType,'image/png');
    return {text:'{"title":"边角破损","quantity":2,"severity":"B"}'};
  }}});
  assert.equal(r.fields.title,'边角破损');
  assert.equal(r.fields.quantity,2);
  assert.equal(r.fields.total,null);
  assert.equal(r.ai,true);
});
test('invalid files rejected, attachment staged per draft and saved only with the issue',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qip-intake-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const repo=create(dir),request=randomUUID(),bytes=Buffer.from('客户反馈'),name='反馈.txt';
  for(const bad of ['../text.txt','data.exe','x.docx','x.pdf']){
    assert.throws(()=>repo.stage(request,bytes,bad),{status:400});
    await assert.rejects(draft({text:'',files:[file(bad,bytes)]},{similar}),{status:400});
  }
  const entry={name,id:repo.stage(request,bytes,name)};
  assert.throws(()=>repo.commit(randomUUID(),[entry],()=>({ok:true})),{status:409});
  assert.throws(()=>repo.commit(request,[entry],()=>({ok:false})),{status:409});
  assert.throws(()=>repo.read(entry),{status:404});
  const result=repo.commit(request,[entry],items=>({ok:true,items}));
  assert.deepEqual(create(dir).read(result.items[0]),bytes);
});
