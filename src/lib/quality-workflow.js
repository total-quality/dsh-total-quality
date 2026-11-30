'use strict';

const { randomUUID } = require('node:crypto');
const qualityState = require('./quality-state');

const fail = (message, status = 409) => { throw Object.assign(new Error(message),{status}); };
const detail = (value) => typeof value === 'string' ? value.trim().slice(0,4000) : '';

function request(store, issue, input, signer, files) {
  if (!qualityState.isOpen(issue)) fail('事项已结束');
  if (issue.review?.state === 'pending') {
    if (issue.review.requestId === input.requestId &&
        issue.review.submittedBy?.memberId === signer.memberId) return issue;
    fail('已有一份验收申请待处理');
  }
  if (!/^[a-f0-9-]{36}$/i.test(input.requestId || '')) fail('缺少提交编号，请重新打开表单',400);
  const note = detail(input.note);
  if (!note) fail('请填写整改完成情况和验收依据',400);
  if (!detail(issue.verifyResult) && !files.length) fail('请先补充复测结果，或上传相关证据',422);
  const at = new Date().toISOString();
  const review = {
    id:randomUUID(), requestId:input.requestId, state:'pending', requestedAt:at,
    submittedBy:signer, note, evidence:files.map(({id,name})=>({id,name})).slice(0,50),
    containment:issue.containment || '', verifyResult:issue.verifyResult || '',
  };
  store.audit({user:signer.name,plugin:'质量事项',action:'提交验收',params:{issueId:issue.id,reviewId:review.id,signature:signer}});
  const reviewHistory=issue.review ? [...(issue.reviewHistory||[]),issue.review] : issue.reviewHistory || [];
  return qualityState.changeIssue(store,issue,{status:'验证中',review,reviewHistory,reviewRequired:true},signer.name,note,{action:'提交验收',signature:signer});
}

function decide(store, issue, input, signer) {
  const before = issue.review;
  if (!before || before.id !== input.reviewId) fail('验收申请已变化，请刷新后核对');
  if (!['accepted','returned'].includes(input.decision)) fail('请选择通过或退回',400);
  if (before.state !== 'pending') {
    if (before.state === input.decision && before.decidedBy?.memberId === signer.memberId) return issue;
    fail('这份验收申请已经处理');
  }
  if (signer.verified && before.submittedBy?.memberId === signer.memberId) fail('请由另一位质量主管验收本人的申请',403);
  const opinion = detail(input.opinion);
  if (!opinion) fail('请填写验收结论或退回原因',400);
  const approved = input.decision === 'accepted';
  const action = approved ? '验收结案' : '退回整改';
  const review = {...before,state:input.decision,opinion,decidedAt:new Date().toISOString(),decidedBy:signer};
  const updated = qualityState.changeIssue(store,issue,{review,status:approved?'已关闭':'整改中'},signer.name,opinion,
    {action,signature:signer,acceptance:approved});
  store.audit({user:signer.name,plugin:'质量事项',action,params:{issueId:issue.id,reviewId:review.id,signature:signer}});
  return updated;
}

const nearDue = 3 * 86400000;
function duePriority(row, now = Date.now()) {
  const remaining = qualityState.deadlineTime(row.dueAt) - now;
  return remaining < 0 ? 'overdue' : remaining <= nearDue ? 'soon' : '';
}
function reporterName(row) {
  if (!row.reporterMemberId) return '';
  return row.reporterName || row.reportedBy || row.history?.find(entry=>entry.action==='发现问题')?.user || '';
}
function caseSummary(row) {
  return {id:row.id,title:row.title,workshop:row.workshop,owner:row.owner,reporterName:reporterName(row),severity:row.severity,
    status:row.status,review:row.review?.state || '',dueAt:row.dueAt,priority:duePriority(row)};
}

module.exports = { request, decide, duePriority, caseSummary, reporterName };
