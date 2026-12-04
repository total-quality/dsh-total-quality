'use strict';

const { knowledgeMigrationMarker } = require('./qms-templates');

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const migration = require('./backup-identity');
const identityAsset = 'signing-directory.v1.enc';
const BLOCK = 1024 * 1024;
const identity = 'qip-real-business-backup';
const automaticLimit = 5;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

function rebasePlatformLinks(value) {
  if (typeof value === 'string') return value.replace(/(?<![\w./:-])\/qip-real\/api\//g, '/qip-real-workbench/api/');
  if (Array.isArray(value)) return value.map(rebasePlatformLinks);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rebasePlatformLinks(item)]));
  }
  return value;
}

function createBackups({ store, library, closeLibrary, supplierLibrary }) {
  const parent = () => path.join(store.dir, 'backups');
  const fileNames = ['enterprise-knowledge.db', 'enterprise-knowledge-files', 'reports', 'qms-runs', 'qms-templates'];
  const directories = new Set(fileNames.slice(1));
  const removeWorkDir = (dir) => {
    const resolved = path.resolve(dir);
    if (path.dirname(resolved) !== path.resolve(parent()) || !/^(restore|build)-[a-f0-9-]{36}$/.test(path.basename(resolved))) {
      throw Error('无效的备份工作目录');
    }
    fs.rmSync(resolved, { force:true, recursive:true });
  };
  const idPattern = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;
  const archives = new Map();
  let receiving = 0;
  const staging = new Map();
  function cleanExpired() {
    for (const [id, draft] of staging) if (draft.expires <= Date.now()) {
      removeWorkDir(draft.dir);
      staging.delete(id);
    }
  }
  function assetFiles(dir, prefix) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes:true }).flatMap((entry) => {
      const file = path.join(dir, entry.name);
      const key = prefix + entry.name;
      if (entry.isDirectory()) return assetFiles(file, key + '/');
      return entry.isFile() && safeKey(key) ? [{ key, file }] : [];
    });
  }
  function safeKey(key) {
    if (['business.json', 'enterprise-knowledge.db', 'supplier.db', identityAsset].includes(key)) return true;
    const [root, ...parts] = key.split('/');
    if (!directories.has(root) || !parts.length) return false;
    if (root === 'enterprise-knowledge-files') return parts.length === 1 &&
      parts[0].endsWith('.original') && idPattern.test(parts[0].slice(0,-9));
    return parts.every((part) => part && part !== '.' && part !== '..' && !/[\\:*?"<>|\x00-\x1f]/.test(part) &&
      !/[. ]$/.test(part) && !/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part) && !part.endsWith('.tmp'));
  }
  function businessState() {
    const { llm,plugins,employeeIntakeTokens,qualitySourceKeys,remoteKnowledgeKeys,remoteKnowledgeConnections,remoteKnowledgeEndpoint,remoteKnowledgeServerId,...settings }=store.db.settings;
    const vendors = Object.fromEntries(Object.entries(plugins || {}).map(([key, { apiKey, ...config }]) => [key, config]));
    return { ...store.db, settings: { ...settings, plugins:vendors } };
  }
  function build(kind = 'manual', encryptedDirectory) {
    fs.mkdirSync(parent(), { recursive:true });
    const id = randomUUID();
    const file = path.join(parent(), id + '.qipbackup');
    const temp = file + '.tmp';
    const scratchDir = path.join(parent(), 'build-' + id);
    fs.mkdirSync(scratchDir);
    let out;
    try {
      store.saveSync(false, true);
      const database = path.join(scratchDir, 'enterprise-knowledge.db');
      library().snapshot(database);
      const supplier = path.join(scratchDir, 'supplier.db');
      supplierLibrary();
      store.persist.snapshotSupplier(supplier);
      const assetDirectories = [...directories].filter((name) => name !== 'qms-templates' || !library().readMarker(knowledgeMigrationMarker));
      const assets = [{ key:'business.json', bytes:Buffer.from(JSON.stringify(businessState())) },
        { key:'enterprise-knowledge.db', file:database }, { key:'supplier.db', file:supplier },
        ...assetDirectories.flatMap((name) => assetFiles(path.join(store.dir,name), name+'/'))];
      if (encryptedDirectory) assets.push({key:identityAsset,bytes:encryptedDirectory});
      out = new DatabaseSync(temp);
      out.exec(`
        CREATE TABLE manifest (format TEXT, version INTEGER, scale TEXT, createdAt TEXT, kind TEXT);
        CREATE TABLE files (name TEXT PRIMARY KEY, size INTEGER NOT NULL, sha TEXT NOT NULL);
        CREATE TABLE blocks (name TEXT, seq INTEGER, data BLOB, PRIMARY KEY(name,seq)) WITHOUT ROWID;
        BEGIN IMMEDIATE;
      `);
      out.prepare('INSERT INTO manifest VALUES (?,?,?,?,?)').run(identity, 1, store.scale, new Date().toISOString(),kind);
      const row = out.prepare('INSERT INTO files VALUES (?,?,?)');
      const block = out.prepare('INSERT INTO blocks VALUES (?,?,?)');
      const scratch = Buffer.allocUnsafe(BLOCK);
      for (const asset of assets) {
        const sum = createHash('sha256');
        let seq = 0, size = 0;
        const add = (bytes) => { block.run(asset.key, seq++, bytes); sum.update(bytes); size += bytes.length; };
        if (asset.bytes) {
          for (let i = 0; i < asset.bytes.length; i += BLOCK) add(asset.bytes.subarray(i,i + BLOCK));
        } else {
          const fd = fs.openSync(asset.file, 'r');
          try {
            if (!fs.fstatSync(fd).isFile()) fail('备份来源不是普通文件');
            let count;
            while ((count = fs.readSync(fd,scratch,0,scratch.length,null))) add(scratch.subarray(0,count));
          } finally { fs.closeSync(fd); }
        }
        row.run(asset.key, size, sum.digest('hex'));
      }
      out.exec('COMMIT');
      out.close();
      fs.renameSync(temp, file);
    } catch (error) {
      try { out?.close(); } catch {}
      fs.rmSync(temp, { force:true });
      throw error;
    } finally { removeWorkDir(scratchDir); }
    const createdAt = new Date().toISOString();
    const record = { id, file, filename:'全质业务备份-' + createdAt.replace(/[:.]/g,'-') + '.qipbackup',
      size:fs.statSync(file).size,kind,createdAt };
    archives.set(id, record);
    return record;
  }
  function download(id) {
    if (!idPattern.test(id)) fail('备份不存在',404);
    const file = path.join(parent(), id + '.qipbackup');
    if (!fs.existsSync(file)) fail('备份不存在',404);
    return archives.get(id) || { id, file, filename:'全质业务备份-' + id + '.qipbackup', size:fs.statSync(file).size };
  }
  function list() {
    if (!fs.existsSync(parent())) return [];
    const entries = fs.readdirSync(parent(),{withFileTypes:true});
    return entries.filter(entry=>entry.isFile() && entry.name.endsWith('.qipbackup') &&
      idPattern.test(entry.name.slice(0,-10))).map(entry=>{
      const id = entry.name.slice(0,-10);
      const file = path.join(parent(),entry.name);
      const info = fs.statSync(file);
      let { kind,createdAt } = archives.get(id) || {};
      if (!createdAt) {
        let backup;
        try {
          backup = new DatabaseSync(file,{readOnly:true});
          backup.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
          const row = backup.prepare('SELECT * FROM manifest LIMIT 1').get();
          if (row?.format===identity) ({kind,createdAt} = row);
        } catch (_) { /* Older or unreadable copies remain available for manual review. */ }
        finally { backup?.close(); }
      }
      return {id,kind:kind==='safety'?'safety':kind==='manual'?'manual':'legacy',
        createdAt:createdAt || info.mtime.toISOString(),size:info.size};
    }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
  function removeBackup(id) {
    fs.unlinkSync(download(id).file);
    archives.delete(id);
  }
  function trimAutomatic(except) {
    try {
      const safety = list().filter(row=>row.kind==='safety' && row.id!==except);
      for (const row of safety.slice(automaticLimit-1)) removeBackup(row.id);
    } catch (error) { console.warn('[backup] automatic retention:',error.code || error.name); }
  }
  function validateState(state) {
    if (!state || !state.meta || !state.settings || !state.counters || !Array.isArray(state.issues) ||
        !Array.isArray(state.measurements) || !Array.isArray(state.members)) fail('业务数据结构不完整');
    for (const key of Object.keys(state)) {
      if (['__proto__','constructor','prototype'].includes(key)) fail('备份包含无效集合');
      if (['meta','settings','counters'].includes(key)) {
        if (!state[key] || typeof state[key] !== 'object' || Array.isArray(state[key])) fail('备份属性不正确');
        continue;
      }
      if (!Array.isArray(state[key]) || state[key].some((item) => !item || typeof item !== 'object' || Array.isArray(item))) fail('备份集合结构不正确');
    }
    const pending = [state];
    while (pending.length) {
      for (const [key, value] of Object.entries(pending.pop())) {
        if (['__proto__','constructor','prototype'].includes(key)) fail('备份包含无效字段');
        if (value && typeof value === 'object') pending.push(value);
      }
    }
    return state;
  }
  function unpack(file, dir) {
    const db = new DatabaseSync(file, { readOnly:true });
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      const schema = db.prepare("SELECT name,type FROM sqlite_schema WHERE name IN ('manifest','files','blocks')").all();
      if (schema.length !== 3 || schema.some((r) => r.type !== 'table')) fail('文件不是全质业务备份');
      const m = db.prepare('SELECT format,version,scale,createdAt FROM manifest').get();
      if (m?.format !== identity || m.version !== 1) fail('备份格式或版本不受支持');
      if (m.scale !== store.scale) fail('备份所属企业版式与当前空间不一致');
      const binary = db.prepare('SELECT seq,length(data) AS size FROM blocks WHERE name=? ORDER BY seq');
      const blob = db.prepare('SELECT data FROM blocks WHERE name=? AND seq=?');
      const seen = new Map();
      for (const item of db.prepare('SELECT name,size,sha FROM files ORDER BY name').iterate()) {
        if (typeof item.name !== 'string' || !safeKey(item.name) || !Number.isSafeInteger(item.size) || item.size < 0 ||
            !/^[a-f\d]{64}$/.test(item.sha) || seen.has(item.name.toLowerCase()) ||
            item.name===identityAsset && item.size>8*1024*1024+45) fail('备份文件清单不正确');
        seen.set(item.name.toLowerCase(),item.sha);
        const dest = path.join(dir, ...item.name.split('/'));
        fs.mkdirSync(path.dirname(dest), { recursive:true });
        const hash = createHash('sha256');
        const fd = fs.openSync(dest, 'wx', 0o600);
        let size = 0, seq = 0;
        try {
          for (const range of binary.iterate(item.name)) {
            if (range.seq !== seq++ || range.size < 1 || range.size > BLOCK || range.size > item.size - size) fail('备份片段损坏');
            const bytes = blob.get(item.name, range.seq).data;
            let offset=0;
            while (offset<bytes.length) offset+=fs.writeSync(fd,bytes,offset,bytes.length-offset);
            hash.update(bytes);
            size += bytes.length;
          }
        } finally { fs.closeSync(fd); }
        if (size !== item.size || item.sha !== hash.digest('hex')) fail('备份文件校验失败');
      }
      if (!['business.json','enterprise-knowledge.db','supplier.db'].every((name) => seen.has(name))) fail('备份缺少业务数据库或知识库索引');
      const data = validateState(JSON.parse(fs.readFileSync(path.join(dir,'business.json'),'utf8')));
      for (const report of data.reports || []) {
        const file = path.basename(report.file || report.path || '');
        if (file && !seen.has(('reports/' + file).toLowerCase())) fail('备份缺少报告文件');
      }
      const vault = new DatabaseSync(path.join(dir,'enterprise-knowledge.db'), { readOnly:true });
      try {
        vault.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
        const hasRetention = vault.prepare('PRAGMA table_info(documents)').all().some(column=>column.name==='purgedAt');
        const docs = vault.prepare('SELECT id,size,sha FROM documents' + (hasRetention ? " WHERE purgedAt=''" : '')).all();
        for (const doc of docs) {
          const key = 'enterprise-knowledge-files/' + doc.id + '.original';
          if (!idPattern.test(doc.id) || seen.get(key) !== doc.sha) fail('备份缺少知识库原件或校验失败');
          if (fs.statSync(path.join(dir,key)).size !== doc.size) fail('知识库原件大小不一致');
        }
        const supplier = new DatabaseSync(path.join(dir,'supplier.db'), {readOnly:true});
        try {
          supplier.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
          const tables = supplier.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('sqm_folders','sqm_documents')").all();
          if (tables.length !== 2) fail('备份缺少供应商资料目录或原件');
          const count = supplier.prepare('SELECT count(*) AS count FROM sqm_documents').get().count;
          return { ...m, cases:data.issues.length, measurements:data.measurements.length, documents:docs.length + count,
            assets:seen.size - 3, hasIdentity:seen.has(identityAsset) };
        } finally { supplier.close(); }
      } finally { vault.close(); }
    } finally { db.close(); }
  }
  async function receive(request, requestedBy) {
    cleanExpired();
    if (staging.size + receiving >= 3) fail('已有待核对的备份，请先取消或还原',409);
    const id = randomUUID(), dir = path.join(parent(),'restore-' + id);
    fs.mkdirSync(dir,{recursive:true});
    const file = path.join(dir,'archive');
    receiving++;
    try {
      const out = await fs.promises.open(file,'wx',0o600);
      try {
        for await (const chunk of request.iterator({ destroyOnReturn:false })) await out.writeFile(chunk);
        await out.sync();
      } finally { await out.close(); }
      const info = unpack(file,dir);
      fs.unlinkSync(file);
      staging.set(id,{ dir, info, requestedBy, expires:Date.now()+30*60000 });
      return { id, ...info };
    } catch (error) {
      removeWorkDir(dir);
      if (error.status) throw error;
      if (['ENOSPC','EDQUOT'].includes(error.code)) fail('可用空间不足，无法预检备份',507);
      if (error.code === 'ERR_SQLITE_ERROR' || error instanceof SyntaxError) fail('文件格式不正确或备份已损坏');
      throw error;
    } finally { receiving--; }
  }
  function prepared(id, requestedBy) {
    cleanExpired();
    const draft = staging.get(id);
    if (!draft || draft.requestedBy !== requestedBy) fail('还原预检已过期，请重新选择备份',404);
    return draft;
  }
  function cancel(id, requestedBy) {
    const draft = prepared(id, requestedBy);
    removeWorkDir(draft.dir);
    staging.delete(id);
  }
  function restore(id, actor, accounts = [], {passphrase,previousDirectory,restoreIdentity=true} = {}) {
    const requestedBy = actor?.id || 'local';
    const draft = prepared(id, requestedBy);
    const data = validateState(JSON.parse(fs.readFileSync(path.join(draft.dir,'business.json'),'utf8')));
    for (const collection of ['chats', 'pendingActions', 'reports']) {
      if (Array.isArray(data[collection])) data[collection] = rebasePlatformLinks(data[collection]);
    }
    if (data.settings.answerContinuations) {
      data.settings.answerContinuations = rebasePlatformLinks(data.settings.answerContinuations);
    }
    if (actor && !data.members.some((m) => m.id === actor.memberId && m.name === actor.name)) {
      fail('备份中没有当前管理员对应的成员。请在独立本机空间还原后重新绑定账号',409);
    }
    const members = new Map(data.members.map(member=>[member.id,member]));
    const archivedDirectory = draft.info.hasIdentity
      ? migration.unseal(fs.readFileSync(path.join(draft.dir,identityAsset)),passphrase,data.members) : undefined;
    const restoredDirectory = restoreIdentity ? archivedDirectory : undefined;
    if (restoredDirectory && accounts.length && (!actor || !restoredDirectory.accounts.some(
      (account)=>account.id===actor.id && account.memberId===actor.memberId && account.role==='manager'))) {
      fail('人员目录属于不同的工作台。请在空白服务器本机还原',409);
    }
    if (!restoredDirectory && accounts.some(account=>members.get(account.memberId)?.name!==account.name)) {
      fail('备份中的团队成员与本机已绑定账号不一致。请在独立本机空间还原后重新绑定账号',409);
    }
    const safety = build('safety',restoredDirectory && previousDirectory?.accounts.length
      ? migration.seal(previousDirectory,passphrase) : undefined);
    closeLibrary();
    const replaced = [];
    const swap = (key, target) => {
      const source = path.join(draft.dir,key);
      const prior = source + '.previous';
      if (fs.existsSync(target)) fs.renameSync(target,prior);
      replaced.push({ source,target,prior,installed:false });
      if (fs.existsSync(source)) {
        fs.renameSync(source,target);
        replaced.at(-1).installed=true;
      }
    };
    try {
      for (const key of fileNames) swap(key, path.join(store.dir,key));
      if (restoredDirectory) {
        const directoryFile='signing-accounts.json';
        fs.writeFileSync(path.join(draft.dir,directoryFile),JSON.stringify(restoredDirectory),{mode:0o600,flush:true});
        swap(directoryFile,path.join(store.dir,directoryFile));
      }
      const reports = path.join(store.dir,'reports');
      for (const report of data.reports || []) {
        const file = path.basename(report.file || report.path || '');
        if (file && safeKey('reports/' + file)) {
          report.file = file;
          report.path = path.join(reports,file);
        }
      }
      data.meta.initialization ||= 'initialized';
      const localLlm = store.getSetting('llm',{});
      const localModelDataMode = store.getSetting('modelDataMode','local');
      const vendorKeys = store.getSetting('plugins',{});
      data.settings.plugins ||= {};
      for (const [key, config] of Object.entries(data.settings.plugins)) {
        const localKey = vendorKeys[key]?.apiKey;
        if (localKey) config.apiKey = localKey;
        else delete config.apiKey;
      }
      store.transaction(() => {
        data.settings.llm = localLlm;
        data.settings.modelDataMode = localModelDataMode;
        delete data.settings.employeeIntakeTokens;
        delete data.settings.qualitySourceKeys;
        for (const key of ['remoteKnowledgeKeys','remoteKnowledgeConnections','remoteKnowledgeEndpoint','remoteKnowledgeServerId']) delete data.settings[key];
        if (Array.isArray(data.settings.qualitySources)) data.settings.qualitySources = data.settings.qualitySources.map(row=>({...row,enabled:false}));
        for (const key of Object.keys(store.db)) if (!Object.hasOwn(data,key) && Array.isArray(store.db[key])) data[key] = [];
        store.db = data;
        store.audit({ user:actor?.name || '本机使用者', plugin:'数据管理', action:'还原业务备份',
          params:{ sourceCreatedAt:draft.info.createdAt, previousBackupId:safety.id } });
      }, { supplierBackup:path.join(draft.dir,'supplier.db') });
    } catch (error) {
      for (const { source,target,prior,installed } of replaced.reverse()) {
        if (installed && fs.existsSync(target)) fs.renameSync(target,source);
        if (fs.existsSync(prior)) fs.renameSync(prior,target);
      }
      if (restoredDirectory) fs.rmSync(path.join(draft.dir,'signing-accounts.json'),{force:true});
      throw error;
    }
    fs.mkdirSync(path.join(store.dir,'reports'),{recursive:true});
    staging.delete(id);
    try { removeWorkDir(draft.dir); }
    catch (error) { console.warn('[backup] cleanup:',error.code); }
    trimAutomatic(safety.id);
    return { ...draft.info, previousBackupId:safety.id };
  }
  return { build, download, receive, cancel, restore, list, removeBackup };
}
module.exports = { createBackups };
