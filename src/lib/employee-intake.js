'use strict';

const { createHash, randomBytes } = require('node:crypto');
const workbench = require('./workbench');

const tokenPath = 'employeeIntakeTokens';
const validity = 30 * 86400000;
const fileLimit = 20 * 1024 * 1024;
const acceptableFile = /\.(?:docx|pdf|xlsx|csv|txt|md|png|jpe?g)$/i;
const targets = { issues:'问题清单', measurements:'测量数据', defects:'质检缺陷' };
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const digest = (token) => createHash('sha256').update(token).digest('hex');

function employeeScope(actor, workshops) {
  const assigned = workshops.includes(actor?.workshop) ? actor.workshop : '';
  return {
    key: workbench.personKey(actor), actor, workshop: assigned,
    allowed: (target) => !actor || !!assigned || target === 'issues',
    charAllowed: (row) => workshops.includes(row.workshop) && (!assigned || row.workshop === assigned),
    row(target, record, feature, inputWorkshop) {
      if (assigned && inputWorkshop && inputWorkshop !== assigned) fail('该行车间超出您的导入范围');
      const workshop = feature?.workshop || inputWorkshop || assigned;
      if (!workshops.includes(workshop) || assigned && workshop !== assigned) fail('请填写当前工作范围内的车间');
      if (feature && inputWorkshop && inputWorkshop !== feature.workshop) fail('该行车间与特性所属车间不一致');
      if (record.severity && !['A','B','C'].includes(record.severity)) fail('等级须填写 A、B 或 C');
      if (record.confidence !== undefined && (record.confidence < 0 || record.confidence > 1)) fail('置信度须在 0 到 1 之间');
      const attribution = { workshop, reporterMemberId: this.key, reportedBy: actor?.name || '本机使用者', source:'员工导入' };
      return target === 'issues' ? { ...record, ...attribution, owner:'待指派', status:'整改中', reviewRequired:true, severity:record.severity || 'B' }
        : { ...record, ...attribution };
    },
  };
}

function tokenInfo(store, actor) {
  const row = store.getSetting(tokenPath, {})[workbench.personKey(actor)];
  return row && Date.parse(row.expiresAt) > Date.now() ? { expiresAt:row.expiresAt } : null;
}

function rotateToken(store, actor) {
  const token = 'qip_' + randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now()+validity).toISOString();
  const key = workbench.personKey(actor);
  store.transaction(() => {
    store.setSetting(tokenPath, {
      ...store.getSetting(tokenPath,{}), [key]: { digest:digest(token), expiresAt, workshop:actor?.workshop || '' },
    });
  });
  return { token, expiresAt };
}

function revokeToken(store, actor) {
  const key = workbench.personKey(actor);
  store.transaction(() => {
    const { [key]: removed, ...tokens } = store.getSetting(tokenPath,{});
    store.setSetting(tokenPath, tokens);
  });
}

function tokenActor(req, store, identity) {
  const token = /^Bearer (qip_[0-9a-f]{64})$/i.exec(req.headers.authorization || '')?.[1];
  if (!token) fail('请提供有效的员工导入令牌',401);
  if (!identity.loopback(req) && !req.socket.encrypted) fail('远程数据接入需要 HTTPS',403);
  const hash = digest(token);
  const entry = Object.entries(store.getSetting(tokenPath,{})).find(([,row]) => row.digest === hash &&
    Date.parse(row.expiresAt) > Date.now());
  if (!entry) fail('导入令牌已失效，请重新生成',401);
  const [owner, grant] = entry;
  if (owner === 'local') {
    if (identity.configured() || !identity.loopback(req)) fail('本机工作台的令牌仅在本机单人模式有效',403);
    return null;
  }
  const account = identity.directoryView().accounts.find((item) => item.memberId === owner);
  if (!account || !store.col('members').get(owner) || (account.workshop || '') !== grant.workshop) {
    fail('员工或所属车间已变更，请重新生成令牌',403);
  }
  return account;
}

function allowFile(name, size) {
  if (!acceptableFile.test(name || '')) fail('支持 PDF、Word、Excel、CSV、TXT、Markdown、PNG 和 JPG');
  if (Number(size) > fileLimit) fail('单个文件最多 20 MB',413);
}

module.exports = { employeeScope, tokenInfo, rotateToken, revokeToken, tokenActor, allowFile, fileLimit, targets };
