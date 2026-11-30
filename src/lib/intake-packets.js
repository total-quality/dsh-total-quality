'use strict';

const { createHash,randomUUID } = require('node:crypto');
const issueIntake = require('./issue-intake');
const qualityState = require('./quality-state');
const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };
const clean = (value, max=100) => typeof value==='string' ? value.trim().slice(0,max) : '';

function create(store,key,person,workshop,files,note) {
  const digest = createHash('sha256').update(JSON.stringify([key,workshop,files.map(f=>f.id).sort(),note])).digest('hex');
  const prior = store.col('intakePackets').one(row=>row.digest===digest);
  if (prior) return prior;
  const state = files.some(file=>file.chunkCount>0) ? 'queued' : 'review';
  return store.col('intakePackets').insert({id:'IN-'+randomUUID(),key,person,workshop,files,note,state,digest,
    results:[],items:state==='review'?[{id:randomUUID(),reason:'只有照片或无可读正文，需要核对异常、批次和事项归属。'}]:[]});
}

async function extract(packet,library,model,mask,signal) {
  const events = [], items = [];
  for (const file of packet.files.filter(file=>file.chunkCount>0)) {
    signal.throwIfAborted();
    const document = library.document(file.id);
    const parts = library.documentText(file.id,{limit:issueIntake.maxParts}).map(part=>({...part,text:mask(part.text)}));
    const output = await issueIntake.readEvents(model,document,parts,signal);
    events.push(...output.events.map(event=>({...event,fileId:file.id})));
    items.push(...output.review.map(review=>({...review,fileId:file.id})));
  }
  return {events,items};
}

function evidence(packet,event,photos) {
  const doc = packet.files.find(file=>file.id===event?.fileId);
  return [
    ...(doc ? [{id:doc.id,name:doc.name,part:event.part,evidence:event.evidence,employeeEvidence:true}] : []),
    ...photos.map(({id,name})=>({id,name,employeeEvidence:true})),
  ];
}
function distinct(existing,files) {
  return files.filter(file=>!existing.some(row=>row.id===file.id && (row.part || 0)===(file.part || 0)));
}

function createIssue(store,packet,event,files,operator=packet.person) {
  return store.col('issues').insert({
    title:event.title,description:event.evidence || packet.note,workshop:event.workshop || packet.workshop,model:event.model || '',
    station:event.station || '',batch:event.batch || '',externalIssueNumber:event.externalIssueNumber || '',
    occurredAt:event.occurredAt || '',source:'员工提交资料',owner:'待指派',status:'整改中',severity:'B',reviewRequired:true,
    reporterMemberId:packet.key,reporterName:packet.person,sourceFiles:files,
    history:[{ts:new Date().toISOString(),user:operator,action:'从提交资料登记',note:packet.id}],
  });
}
function link(store,packet,row,files,operator=packet.person) {
  const present = row.sourceFiles || [];
  const add = distinct(present,files);
  if (!add.length) return false;
  if (!qualityState.isOpen(row) || row.review?.state==='pending') fail('事项已结束或验收中，证据保留在本次提交中',409);
  qualityState.changeIssue(store,row,{sourceFiles:[...present,...add]},operator,'提交 '+packet.id,{action:'追加原始证据'});
  return true;
}

function finish(store,packet,extracted,validWorkshops,realIssues) {
  if (packet.state!=='queued') return packet;
  const results=[], items=extracted.items.map(item=>({...item,id:randomUUID()}));
  const photos = packet.files.filter(file=>/\.(?:png|jpe?g)$/i.test(file.name));
  const usePhotos = extracted.events.length===1 && !items.length;
  for (const event of extracted.events) {
    const workshop = event.workshop || packet.workshop;
    if (!validWorkshops.includes(workshop) || packet.workshop && packet.workshop!==workshop) {
      items.push({id:randomUUID(),...event,reason:'原文车间缺失或与本次提交范围不同。'});
      continue;
    }
    const request = {...event,workshop};
    const match = issueIntake.matchIssue(request,realIssues.filter(row=>row.workshop===workshop));
    const sources = evidence(packet,event,usePhotos ? photos : []);
    if (match.kind==='review' ||
        match.kind==='duplicate' && distinct(match.issue.sourceFiles||[],sources).length &&
        (!qualityState.isOpen(match.issue) || match.issue.review?.state==='pending')) {
      items.push({id:randomUUID(),...request,issueId:match.issue?.id,reason:'同一事件或证据归属需主管核对。'});
    } else if (match.kind==='duplicate') {
      const attached = link(store,packet,match.issue,sources);
      results.push({state:attached?'linked':'duplicate',issueId:match.issue.id,title:match.issue.title});
    } else {
      const row = createIssue(store,packet,request,sources);
      realIssues.push(row);
      results.push({state:'created',issueId:row.id,title:row.title});
    }
  }
  if (photos.length && !usePhotos) items.push({id:randomUUID(),reason:'照片未自动关联，请选择需要补充证据的事项。',photos:true});
  const state = items.length ? 'review' : 'done';
  return store.col('intakePackets').update(packet.id,{state,items,results,processedAt:new Date().toISOString()});
}

function resolve(store,packet,input,operator,workshops) {
  if (!['create','link','dismiss'].includes(input.action)) fail('请选择登记、关联或结束复核');
  const item = packet.items.find(row=>row.id===input.itemId);
  if (!item || item.resolved) fail('这条复核已经处理',409);
  const opinion = clean(input.opinion,1000);
  if (!opinion) fail('请填写复核意见');
  let outcome = {state:'dismissed'};
  if (input.action==='link') {
    const row = store.col('issues').get(input.issueId);
    if (!row || packet.workshop && row.workshop!==packet.workshop) fail('请选择同车间的事项',404);
    const files = item.fileId ? evidence(packet,item,[]) : packet.files.map(({id,name})=>({id,name,employeeEvidence:true}));
    const changed = link(store,packet,row,files,operator.name);
    outcome = {state:changed?'linked':'duplicate',issueId:row.id,title:row.title};
  }
  if (input.action==='create') {
    const title = clean(input.title,200);
    const workshop = clean(input.workshop) || packet.workshop;
    if (!title || !workshops.includes(workshop) || packet.workshop && workshop!==packet.workshop) fail('请填写异常标题和有效车间');
    const row = createIssue(store,packet,{...item,title,workshop,evidence:item.evidence || opinion},
      packet.files.map(({id,name})=>({id,name,employeeEvidence:true})),operator.name);
    outcome = {state:'created',issueId:row.id,title:row.title};
  }
  const items = packet.items.map(row=>row.id===item.id?{...row,resolved:{...outcome,opinion,operator,at:new Date().toISOString()}}:row);
  return store.col('intakePackets').update(packet.id,{items,results:[...(packet.results||[]),outcome],
    state:items.every(row=>row.resolved)?'done':'review'});
}

module.exports = { create, extract, finish, resolve };
