'use strict';

const {createCipheriv,createDecipheriv,randomBytes,scryptSync} = require('node:crypto');
const context = Buffer.from('qip-workbench/signing-migration/v1');
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const limit = 8 * 1024 * 1024;
function fail(message) { throw Object.assign(new Error(message),{status:400}); }
function key(passphrase,salt) {
  if (typeof passphrase!=='string' || passphrase.length<16 || passphrase.length>160) fail('迁移口令须为 16～160 个字符');
  return scryptSync(passphrase,salt,32,{N:32768,maxmem:64*1024*1024});
}
function seal(directory,passphrase) {
  const bytes = Buffer.from(JSON.stringify(directory));
  if (bytes.length>limit) fail('人员目录超过迁移包大小限制');
  const salt=randomBytes(16);
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key(passphrase,salt),iv);
  cipher.setAAD(context);
  const content=Buffer.concat([cipher.update(bytes),cipher.final()]);
  return Buffer.concat([Buffer.from([1]),salt,iv,cipher.getAuthTag(),content]);
}
function unseal(bytes,passphrase,members) {
  if (bytes.length<46 || bytes.length>limit+45 || bytes[0]!==1) fail('迁移包中的人员目录无效');
  const secret=key(passphrase,bytes.subarray(1,17));
  let data;
  try {
    const decipher=createDecipheriv('aes-256-gcm',secret,bytes.subarray(17,29));
    decipher.setAAD(context);
    decipher.setAuthTag(bytes.subarray(29,45));
    data=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(45)),decipher.final()]));
  } catch { fail('迁移口令不正确，或人员目录文件已损坏'); }
  if (!Array.isArray(data?.accounts) || !Array.isArray(data.delegations)) fail('人员目录结构不完整');
  const byId=new Map(members.map(({id,name})=>[id,name]));
  const people=new Map();
  const usernames=new Set();
  const memberIds=new Set();
  for (const account of data.accounts) {
    if (!uuid.test(account?.id) || people.has(account.id) || !['manager','worker'].includes(account.role) ||
        !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(account.username) || usernames.has(account.username) ||
        memberIds.has(account.memberId) || byId.get(account.memberId)!==account.name ||
        !/^[a-f\d]{32}$/i.test(account.salt) || !/^[a-f\d]{128}$/i.test(account.passwordHash)) fail('人员目录与备份中的业务成员不一致');
    people.set(account.id,account);
    usernames.add(account.username);
    memberIds.add(account.memberId);
  }
  const grants=new Set();
  if (!data.accounts.some((account)=>account.role==='manager')) fail('人员目录须包含一位有效主管');
  for (const grant of data.delegations) {
    const principal=people.get(grant?.principalId);
    if (!uuid.test(grant?.id) || grants.has(grant.id) || !principal ||
        people.get(grant.deputyId)?.role!==principal.role || grant.principalId===grant.deputyId ||
        !Number.isFinite(Date.parse(grant.until))) fail('人员代理关系无效');
    grants.add(grant.id);
  }
  return data;
}
module.exports={seal,unseal};
