'use strict';

const qualityState = require('./quality-state');
const flow = require('./quality-workflow');
const LOCAL = 'local';

function personKey(actor) {
  return actor?.memberId || LOCAL;
}

function isEmployee(req) {
  return req.signer?.role === 'worker' || req.headers['x-qip-workbench'] === 'employee';
}

const employeeRoutes = [
  ['GET', /^\/api\/(?:bootstrap|workbench\/employee|matters|issues(?:\/[^/]+)?|workflows(?:\/[^/]+(?:\/history)?)?|chats(?:\/[^/]+)?)$/],
  ['POST', /^\/api\/(?:issues|workflows\/[^/]+\/(?:decision|resubmit)|actions\/oa_start_workflow|chat\/(?:stream|resume))$/],
  ['GET', /^\/api\/workbench\/(?:data|template|files(?:\/[^/]+)?|attachments|receipts\/[^/]+|documents(?:\/[^/]+)?|submissions)$/],
  ['POST', /^\/api\/(?:import|workbench\/(?:files|intake-token|submissions(?:\/[^/]+\/retry)?|cases\/[^/]+\/request-review))$/],
  ['DELETE', /^\/api\/workbench\/intake-token$/],
  ['GET', /^\/api\/workbench\/(?:destination|notices)$/],
  ['POST', /^\/api\/workbench\/notices\/ack$/],
  ['POST', /^\/api\/workbench\/photo-observation$/],
  ['GET', /^\/api\/remote-kb\/(?:status|documents(?:\/[^/]+)?|search)$/],
  ['POST', /^\/api\/remote-kb\/(?:connection|probe)$/],
  ['DELETE', /^\/api\/remote-kb\/connection$/],
  ['PUT', /^\/api\/(?:issues|todos)\/[^/]+$/],
  ['DELETE', /^\/api\/chats\/[^/]+$/],
  ['*', /^\/api\/voice(?:\/|$)/],
];

function canUseEmployeeRoute(method, pathname) {
  return employeeRoutes.some(([verb, pattern]) => (verb === method || verb === '*') && pattern.test(pathname));
}

function issueScope(row, actor) {
  if (!row) return null;
  const key = personKey(actor);
  const assigned = row.ownerMemberId === key && (!!actor || row.assignedOnThisDevice === true);
  const submitted = row.reporterMemberId === key;
  const warning = !!actor?.workshop && row.workshop === actor.workshop && row.workshopWarning === true &&
    ['A', 'B'].includes(row.severity) && qualityState.isOpen(row);
  return assigned || submitted || warning ? { assigned, submitted, warning } : null;
}

function issueView(row, actor) {
  const scope = issueScope(row, actor);
  if (!scope) return null;
  const { id, title, status, owner, model, workshop, station, source, severity, createdAt, updatedAt, closedAt, dueAt } = row;
  const own = scope.assigned || scope.submitted;
  const editable = qualityState.isOpen(row) && row.review?.state !== 'pending';
  return {
    id, title, status, owner, model, workshop, station, source, severity, createdAt, updatedAt, closedAt, dueAt,
    description: own ? row.description : row.warningMessage,
    ...(own ? {
      reporterName:flow.reporterName(row),containment:row.containment,verifyResult:row.verifyResult,history:row.history,review:row.review,reviewHistory:row.reviewHistory,
      priority:qualityState.isOpen(row) ? flow.duePriority(row) : '',
    } : {}),
    canAddNote: own && editable,
    canUpdateProgress: scope.assigned && editable,
    canRequestReview: scope.assigned && editable,
    ...scope,
  };
}

function approverMatches(person, actor) {
  return !!actor && (person.memberId ? person.memberId === actor.memberId : person.name === actor.name);
}

function pendingSigners(workflow, actor, grants = []) {
  if (workflow.status !== 'pending') return { direct: false, delegations: [] };
  const pending = (workflow.approvers || []).filter((person) => person.status === 'pending');
  if (!actor) return { direct: !!pending.length || !workflow.approvers?.length, delegations: [] };
  if (actor.role !== 'manager') return { direct: false, delegations: [] };
  const assigned = (signer) => {
    const matches = (workflow.approvers || []).filter((person) => approverMatches(person, signer));
    return matches.length === 1 && matches[0].status === 'pending';
  };
  return { direct: assigned(actor), delegations: grants.filter(assigned).map((grant) => grant.id) };
}

function submittedWorkflow(workflow, actor, grants = []) {
  const applicant = workflow.submission?.actingFor || workflow.submission;
  return actor && !!applicant && [actor, ...grants].some((person) => person.memberId === applicant.memberId);
}

function workflowVisible(workflow, actor, grants = []) {
  if (!workflow) return false;
  if (!actor) return workflow.localEmployeeSubmission === true && !workflow.submission?.verified;
  return submittedWorkflow(workflow, actor, grants) || workflow.submission?.memberId === actor.memberId ||
    (actor.role === 'manager' && (workflow.approvers || []).some((person) => [actor, ...grants].some((signer) => approverMatches(person, signer))));
}

function workflowView(workflow, actor, grants, employee) {
  const eligible = employee && !actor ? { direct:false, delegations:[] } : pendingSigners(workflow, actor, grants);
  const canResubmit = workflow.status === 'rejected' && (!actor || submittedWorkflow(workflow, actor, grants));
  const { libraryRefs, ...workflowFields } = workflow;
  return {
    ...workflowFields, ...(!employee && libraryRefs ? { libraryRefs } : {}),
    canApprove: eligible.direct || eligible.delegations.length > 0,
    approvalDelegations: eligible.delegations, approveAsSelf: eligible.direct,
    canResubmit,
  };
}

module.exports = { personKey, isEmployee, canUseEmployeeRoute, issueScope, issueView, workflowVisible, workflowView };
