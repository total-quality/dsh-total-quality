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

const requestedAt='2026-12-22T16:01:59.000Z';
const modelTime=(occurredAt,occurredAtSource)=>({async complete(){
  return {text:JSON.stringify({title:'门板变形',occurredAt,occurredAtSource})};
}});
test('draft time is the Beijing minute of the click without attachment evidence',async()=>{
  const text='原文中有日期 2026-10-11 12:25，门板变形';
  for(const files of [[],[file('投诉.txt','发函时间：2026-10-11 12:25\n发生日期：2026-10-10\n要求回复：2026-10-12 15:00\n问题：门板变形')]]){
    const r=await draft({text,files,requestedAt},{similar,llm:modelTime('2026-10-11T12:25','file')});
    assert.equal(r.fields.occurredAt,'2026-12-23T00:01');
    assert.equal(r.occurrenceSource,'request');
  }
});
test('explicit event time in a file takes precedence over unrelated times, model guesses and text',async()=>{
  const text='收到客户文件 2026-12-22 15:30，请登记';
  for(const [raw,expected] of [
    ['发现时间：2026-12-20 10:30\n发生时间：2026-12-20 09:00','2026-12-20T09:00'],
    ['问题发生时间：2026年12月20日下午3点09分','2026-12-20T15:09'],
    ['发函时间：2026-12-21 16:00\n异常发生时间：2026年12月20日 9时08分\n问题：门板变形','2026-12-20T09:08'],
    ['2026/12/19 8:23 巡检发现门板变形','2026-12-19T08:23'],
    ['故障发生于 2026-12-19T23:16:03Z，门板变形','2026-12-20T07:16'],
    ['发现时间：2026-12-20T05:02:01+07:00','2026-12-20T06:02'],
  ]){
    const files=[file('报告.txt',raw)];
    const r=await draft({text,files,requestedAt},{similar,llm:modelTime('2026-12-22T15:30','file')});
    assert.equal(r.fields.occurredAt,expected);
    assert.equal(r.occurrenceSource,'file');
  }
  const modelDraft=await draft({text,files:[file('现场记录.txt','异响首次记录于 2026/12/21 09:51。')],requestedAt},
    {similar,llm:modelTime('2026-12-21T09:51','file')});
  assert.equal(modelDraft.fields.occurredAt,'2026-12-21T09:51');
  const files=[file('投诉.csv','问题描述,发生时间,截止时间\n门板变形,2026-12-20 09:01,2026-12-22 12:30\n裂纹,2026-12-21 09:02,')];
  const r=await draft({text,files,requestedAt},{similar});
  assert.equal(r.fields.occurredAt,'2026-12-20T09:01');
});
test('photo event must have a real calendar date and time and a successful image read',async()=>{
  const body={text:'门板变形',images:[png],requestedAt};
  const r=await draft(body,{llm:modelTime('2026-12-21T18:02:00Z','image'),similar});
  assert.equal(r.fields.occurredAt,'2026-12-22T02:02');
  assert.equal(r.occurrenceSource,'image');
  for(const value of ['','2026-02-30T12:40','2026-02-28','2026-12-12T27:00']){
    const result=await draft(body,{llm:modelTime(value,'image'),similar});
    assert.equal(result.fields.occurredAt,'2026-12-23T00:01');
  }
  const partial=await draft(body,{similar,llm:{async complete({photos}){
    if(photos.length)throw Error('no vision');
    return modelTime('2026-01-01T10:00','image').complete();
  }}});
  assert.equal(partial.fields.occurredAt,'2026-12-23T00:01');
});
