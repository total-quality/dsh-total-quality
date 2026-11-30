'use strict';

const day = 86400000;
const closedStatus = /^(?:已关闭|已结案|已完成|已归档|已取消|closed|cancelled|canceled|done|completed)$/i;
const issueStatuses = new Set(['新建', '待处理', '待分派', '整改中', 'QRQC 跟踪', '监控中', '验证中', '已关闭']);

function deadlineTime(raw) {
  const value = String(raw || '').trim();
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return Date.parse(value + 'T23:59:59.999+08:00');
  if (/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(value)) return Date.parse(value.replace(' ', 'T') + '+08:00');
  return Date.parse(value);
}

function legacyReopening(row, closed) {
  if (!issueStatuses.has(row.status) || closedStatus.test(row.status) || !Array.isArray(row.history)) return null;
  if (!row.history.some((event) => event.action === '发现问题' || event.action === '更新问题')) return null;
  for (let i=row.history.length-1;i>=0;i--) {
    const event=row.history[i];
    if (event.action!=='更新问题' || Date.parse(event.ts)<=closed) continue;
    try { if (JSON.parse(event.note).status===row.status) return event.ts; }
    catch (_) { /* Preserve the fallback for legacy notes typed by the user. */ }
  }
  return Date.parse(row.updatedAt)>closed ? row.updatedAt : null;
}

function isOpen(row, at = Date.now() + 1) {
  if (row.deletedAt || row.done === true) return false;
  const created = Date.parse(row.createdAt || row.ts);
  if (created >= at) return false;
  if (row.statusTransitions?.length) {
    let status = row.statusTransitions[0].from;
    for (const event of row.statusTransitions) {
      if (Date.parse(event.at) < at) status = event.to;
    }
    return !closedStatus.test(status || '');
  }
  const completion = Date.parse(row.closedAt || row.completedAt);
  if (Number.isFinite(completion)) return completion >= at || Date.parse(legacyReopening(row,completion)) < at;
  return !closedStatus.test(row.status || '') && !closedStatus.test(row.stage || '');
}

function projectTiming(project, at = Date.now() + 1) {
  const deadline = deadlineTime(project.dueAt);
  const overdue = isOpen(project, at) && deadline < at;
  return { ...project, overdue, overdueDays: overdue ? Math.floor((at - deadline) / day) : 0 };
}

function changeIssue(store, issue, changes, user, note, event = {}) {
  if (issue.review?.state==='accepted' && (Object.keys(changes).length || note)) {
    throw Object.assign(Error('该事项已经验收结案，原验收记录保留供追溯'),{status:409});
  }
  if (issue.review?.state === 'pending' && !changes.review) {
    throw Object.assign(Error('验收中，请先处理当前申请再修改事项'),{status:409});
  }
  if (issue.reviewRequired && changes.status === '已关闭' && changes.status !== issue.status && !event.acceptance) {
    throw Object.assign(Error('请通过验收申请完成结案'),{status:409});
  }
  if (changes.status !== undefined && changes.status !== issue.status && !issueStatuses.has(changes.status)) {
    throw Object.assign(new Error('请选择有效的问题状态'), { status:400 });
  }
  const patch = { ...changes };
  if (patch.owner !== undefined && patch.owner !== issue.owner && patch.ownerMemberId === undefined) {
    patch.ownerMemberId = null;
  }
  if ((patch.workshop !== undefined && patch.workshop !== issue.workshop && patch.workshopWarning === undefined) ||
      ((patch.status === '已关闭' || patch.severity === 'C') && issue.workshopWarning)) {
    patch.workshopWarning = false;
    patch.warningMessage = '';
  }
  const at = new Date().toISOString();
  if (patch.status && patch.status !== issue.status) {
    const transitions = Array.isArray(issue.statusTransitions) ? [...issue.statusTransitions] : [];
    if (!transitions.length && issue.closedAt) {
      if (closedStatus.test(issue.status || '')) transitions.push({ from:'整改中', to:issue.status, at:issue.closedAt });
      else {
        const reopened = legacyReopening(issue,Date.parse(issue.closedAt));
        if (reopened) transitions.push({ from:'整改中', to:'已关闭', at:issue.closedAt }, { from:'已关闭', to:issue.status, at:reopened });
      }
    }
    transitions.push({ from:issue.status, to:patch.status, at });
    patch.statusTransitions = transitions;
    patch.closedAt = closedStatus.test(patch.status) ? at : null;
  }
  if (!Object.keys(patch).length && !note) return issue;
  patch.history = [...(issue.history || []), {
    ts:at, user, action:event.action || '更新问题', ...(event.signature ? {signature:event.signature} : {}), note:note || (patch.status && patch.status !== issue.status
      ? [issue.status || '未登记状态', patch.status].join(' → ') : '更新 ' + Object.keys(changes).join('、')),
  }];
  return store.col('issues').update(issue.id, patch);
}

module.exports = { deadlineTime, isOpen, projectTiming, changeIssue };
