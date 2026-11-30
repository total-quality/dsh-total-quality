'use strict';

const qualityState = require('./quality-state');
const { duePriority } = require('./quality-workflow');
const responseWindow = 30 * 60000;

function collect(issues, { employee, key, scope, acknowledgements, now }) {
  const audience = employee ? 'employee:' + key : 'management';
  const rows = [];
  function add(row, kind, title, version, urgent = false) {
    const id = [kind,row.id,version].join(':');
    const acknowledgement = acknowledgements[audience+'|'+id];
    rows.push({id,issueId:row.id,title,kind,urgent,issueTitle:row.title,workshop:row.workshop || '',
      occurredAt:version,acknowledgedAt:acknowledgement?.at || '',acknowledgedBy:acknowledgement?.by || ''});
    return acknowledgement;
  }
  for (const issue of issues) {
    const open = qualityState.isOpen(issue,now);
    const review = issue.review;
    const updatedAt = issue.updatedAt || issue.createdAt || '';
    const due = open && duePriority(issue,now);
    if (employee) {
      const rights = scope(issue);
      if (!rights) continue;
      if (rights.assigned && open) {
        add(issue,'assigned','分派给你的事项',issue.assignedAt || issue.createdAt || updatedAt,issue.severity==='A');
        if (due) add(issue,'due-'+due,due==='overdue'?'事项已超期':'事项即将到期',issue.dueAt,due==='overdue');
      }
      if ((rights.assigned || rights.submitted) && ['returned','accepted'].includes(review?.state)) {
        add(issue,review.state,review.state==='accepted'?'已验收结案':'退回补证',review.decidedAt || updatedAt,review.state==='returned');
      }
      continue;
    }
    if (!open) continue;
    if (issue.reviewRequired && !issue.ownerMemberId && !issue.assignedOnThisDevice) {
      const receivedAt = issue.createdAt || updatedAt;
      const high=issue.severity==='A';
      const escalated=high && !acknowledgements[audience+'|unassigned:'+issue.id+':'+receivedAt] && now-Date.parse(receivedAt)>=responseWindow;
      add(issue,'unassigned',escalated?'A级异常超过 30 分钟无人确认':'异常待接单',receivedAt,high);
    }
    if (review?.state==='pending') add(issue,'review','整改申请待验收',review.requestedAt || updatedAt,issue.severity==='A');
    if (due) add(issue,'due-'+due,due==='overdue'?'整改已超期':'整改即将到期',issue.dueAt,due==='overdue');
  }
  rows.sort((a,b) => Number(!!a.acknowledgedAt)-Number(!!b.acknowledgedAt) ||
    Number(b.urgent)-Number(a.urgent) || String(b.occurredAt).localeCompare(String(a.occurredAt)));
  return {unread:rows.filter((row)=>!row.acknowledgedAt).length,rows:rows.slice(0,100)};
}

module.exports = {collect};
