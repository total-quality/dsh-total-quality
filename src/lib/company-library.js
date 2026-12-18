'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { extract, MAX_FILE } = require('./supplier-library');
const experts = require('../data/company-experts');
const bySlug = new Map(experts.map((profile) => [profile.slug, profile]));
const expertFolder = (slug) => 'expert-' + slug;
const expertScope = (slug) => 'expert:' + slug;
const versionColumns = ['documentNumber', 'revision', 'effectiveFrom', 'product', 'process', 'supersedes', 'revisionState'];
const fileFields = 'id,folderId,name,size,sha,createdAt,indexStatus,chunkCount,legacyOriginal,' + versionColumns.join(',');
const today = () => new Date().toLocaleDateString('en-CA');
const companyVisible = `NOT (d.legacyOriginal=1 AND d.legacySource<>'' AND d.revisionState='uncontrolled'
  AND d.sha IN (SELECT sha FROM hidden_platform_templates))`;
const effective = `(d.purgedAt='' AND ${companyVisible} AND ((d.revisionState='uncontrolled' AND NOT EXISTS (
    SELECT 1 FROM documents newer WHERE newer.supersedes=d.id AND
      newer.revisionState IN ('released','withdrawn') AND newer.effectiveFrom<=?
  )) OR
  (d.revisionState='released' AND d.effectiveFrom<=? AND NOT EXISTS (
    SELECT 1 FROM documents newer WHERE newer.revisionState IN ('released','withdrawn') AND newer.effectiveFrom<=? AND
      (newer.supersedes=d.id OR (d.documentNumber<>'' AND newer.documentNumber=d.documentNumber AND
        newer.product=d.product AND newer.process=d.process AND newer.effectiveFrom>d.effectiveFrom))))))`;
const retainedOldVersions = 5;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stopWords = /^(请问|什么|怎么|如何|哪些|一下|里面|文件|知识库|知识|根据|这个|那个|可以|有没有|没有|以及|资料|the|and|what|how)$/;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function tokens(input) {
  const text = String(input || '').normalize('NFKC').toLowerCase();
  const words = new Set();
  for (const { segment, isWordLike } of segmenter.segment(text)) {
    if (isWordLike && /^[\p{L}\p{N}]+$/u.test(segment) && !/^\p{Script=Han}$/u.test(segment)) words.add(segment);
  }
  for (const match of text.matchAll(/\p{Script=Han}{2,}/gu)) {
    for (let i = 1; i < match[0].length; i++) words.add(match[0].slice(i - 1, i + 1));
  }
  return [...words];
}

function searchTerms(query) {
  return tokens(String(query || '').slice(0, 1600)).filter((token) => !stopWords.test(token)).slice(0, 70);
}

function matchTerms(words) {
  return words.map((word) => '"' + word + '"').join(' OR ');
}

function chunks(text) {
  const result = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + 850);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end);
      if (newline > start + 480) end = newline;
    }
    const part = text.slice(start, end).trim();
    if (part) result.push(part);
    if (end === text.length) break;
    start = end - 100;
  }
  return result;
}

function validateName(value, max) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!name || name.length > max || /[/\\\x00-\x1f]/.test(name) || ['.', '..'].includes(name)) fail(400, '请检查名称');
  return name;
}

function open(root, { hiddenTemplateDigests = [] } = {}) {
  const originals = path.join(root, 'enterprise-knowledge-files');
  fs.mkdirSync(originals, { recursive: true });
  const db = new DatabaseSync(path.join(root, 'enterprise-knowledge.db'));
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY, parentId TEXT REFERENCES folders(id) ON DELETE RESTRICT,
      name TEXT NOT NULL, nameKey TEXT NOT NULL, scope TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 100
    );
    CREATE UNIQUE INDEX IF NOT EXISTS folder_names ON folders(COALESCE(parentId,''), nameKey);
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY, folderId TEXT NOT NULL REFERENCES folders(id) ON DELETE RESTRICT,
      name TEXT NOT NULL, size INTEGER NOT NULL, sha TEXT NOT NULL, createdAt TEXT NOT NULL,
      indexStatus TEXT NOT NULL, chunkCount INTEGER NOT NULL, UNIQUE(folderId,name,sha)
    );
    CREATE TABLE IF NOT EXISTS excerpts (
      id INTEGER PRIMARY KEY, documentId TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      part INTEGER NOT NULL, text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS excerpt_documents ON excerpts(documentId);
    CREATE VIRTUAL TABLE IF NOT EXISTS word_index USING fts5(title, words, tokenize='unicode61');
    CREATE TABLE IF NOT EXISTS config (name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS matter_intake (
      documentId TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      edition TEXT NOT NULL, submittedBy TEXT NOT NULL, state TEXT NOT NULL, result TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS employee_doc_scopes (
      documentId TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      workshop TEXT NOT NULL, PRIMARY KEY(documentId,workshop)
    );
    CREATE INDEX IF NOT EXISTS employee_docs_workshop ON employee_doc_scopes(workshop);
    CREATE TABLE IF NOT EXISTS employee_uploads (
      documentId TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      owner TEXT NOT NULL, uploader TEXT NOT NULL, issueId TEXT NOT NULL, createdAt TEXT NOT NULL,
      PRIMARY KEY (documentId, owner, issueId)
    );
    CREATE INDEX IF NOT EXISTS employee_uploads_owner ON employee_uploads(owner, createdAt);
    CREATE INDEX IF NOT EXISTS employee_uploads_issue ON employee_uploads(issueId);
    CREATE TABLE IF NOT EXISTS revision_previews (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, sourceId TEXT NOT NULL, sha TEXT NOT NULL,
      name TEXT NOT NULL, changes TEXT NOT NULL, createdAt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', documentId TEXT, decidedBy TEXT, decidedAt TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS revision_preview_draft ON revision_previews(documentId);
  `);
  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const parent = db.prepare('SELECT * FROM folders WHERE id=?');
  const insertFolder = db.prepare('INSERT OR IGNORE INTO folders VALUES (?,?,?,?,?,?,?)');
  function fixed(id, parentId, name, scope = 'company', pinned = 0, position = 100) {
    insertFolder.run(id, parentId, name, name.normalize('NFKC').toLowerCase(), scope, pinned, position);
  }
  transaction(() => {
    fixed('system', null, '体系文件', 'company', 1, 10);
    fixed('products', null, '按产品分类', 'company', 1, 20);
    fixed('processes', null, '按工艺分类', 'company', 1, 30);
    fixed('business-imports', null, '业务导入原件', 'company', 1, 35);
    fixed('business-import-measurements', 'business-imports', '测量数据', 'company', 1, 10);
    fixed('business-import-issues', 'business-imports', '问题清单', 'company', 1, 20);
    fixed('business-import-defects', 'business-imports', '质检缺陷', 'company', 1, 30);
    fixed('employee-submissions', null, '员工提交资料', 'company', 1, 37);
    fixed('employee-submission-docs', 'employee-submissions', '员工业务资料', 'company', 1, 10);
    fixed('employee-submission-evidence', 'employee-submissions', '事项证据附件', 'company', 1, 20);
    fixed('experts', null, '质量管理专家', 'experts', 1, 40);
    if (db.prepare("INSERT OR IGNORE INTO config VALUES ('seed-v1')").run().changes) {
      fixed('manuals', 'system', '手册', 'company', 0, 10);
      fixed('procedures', 'system', '程序文件', 'company', 0, 20);
      fixed('work-instructions', 'system', '三层次文件', 'company', 0, 30);
      fixed('records', 'system', '记录表格', 'company', 0, 40);
      fixed('quality-manuals', 'manuals', '质量手册');
      ['制造部', '市场部', '研发部', '综合部', '质量部', '采购部'].forEach((name, index) => {
        fixed('procedure-dept-' + index, 'procedures', name, 'company', 0, index + 1);
      });
    }
    experts.forEach((profile, index) => fixed(expertFolder(profile.slug), 'experts', profile.name + '资料', expertScope(profile.slug), 1, index + 1));
  });
  transaction(() => {
    const existing = new Set(db.prepare('PRAGMA table_info(documents)').all().map(({ name }) => name));
    // These older tables indexed generated drafts separately from uploaded files.
    db.exec('DROP TABLE IF EXISTS qms_reference_index; DROP TABLE IF EXISTS qms_passages; DROP TABLE IF EXISTS qms_references');
    for (const name of versionColumns) {
      if (!existing.has(name)) db.exec(`ALTER TABLE documents ADD COLUMN ${name} TEXT NOT NULL DEFAULT '${name === 'revisionState' ? 'uncontrolled' : ''}'`);
    }
    if (!existing.has('legacyOriginal')) db.exec('ALTER TABLE documents ADD COLUMN legacyOriginal INTEGER NOT NULL DEFAULT 0');
    if (!existing.has('legacySource')) db.exec("ALTER TABLE documents ADD COLUMN legacySource TEXT NOT NULL DEFAULT ''");
    if (!existing.has('purgedAt')) db.exec("ALTER TABLE documents ADD COLUMN purgedAt TEXT NOT NULL DEFAULT ''");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS legacy_document_source ON documents(legacySource) WHERE legacySource<>''");
    db.exec('CREATE INDEX IF NOT EXISTS document_versions ON documents(documentNumber,product,process,effectiveFrom)');
    db.exec('CREATE INDEX IF NOT EXISTS document_replacements ON documents(supersedes,effectiveFrom)');
  });
  db.exec('CREATE TEMP TABLE hidden_platform_templates (sha TEXT PRIMARY KEY)');
  const hideTemplate = db.prepare('INSERT INTO hidden_platform_templates VALUES (?)');
  for (const digest of hiddenTemplateDigests) hideTemplate.run(digest);
  const stored = (id, suffix = '.original') => path.join(originals, id + suffix);
  const row = db.prepare('SELECT ' + fileFields + ',purgedAt FROM documents WHERE id=?');
  const hiddenTemplate = db.prepare('SELECT 1 FROM documents d WHERE id=? AND NOT ' + companyVisible);
  const active = db.prepare('SELECT ' + fileFields + ' FROM documents d WHERE id=? AND ' + effective);
  const previewRow = db.prepare('SELECT * FROM revision_previews WHERE id=? AND owner=?');
  const remove = (filename) => {
    try { fs.unlinkSync(filename); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  };
  try {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const name of fs.readdirSync(originals)) {
      const match = /^([a-f0-9-]{36})\.(part|original|deleted)$/.exec(name);
      if (!match) continue;
      const file = path.join(originals, name);
      const exists = row.get(match[1]);
      if (exists?.purgedAt && match[2] !== 'part') remove(file);
      else if (exists && match[2] === 'deleted' && !fs.existsSync(stored(match[1]))) fs.renameSync(file, stored(match[1]));
      else if ((!exists || match[2] === 'part') && fs.statSync(file).mtimeMs < cutoff) remove(file);
    }
  } catch (error) {
    console.warn('[qip-real-workbench] 企业知识库文件检查：' + error.message);
  }

  function folder(id) {
    const item = parent.get(id);
    if (!item) fail(404, '目录不存在，请刷新后重试');
    return item;
  }

  function revisionSource(id) {
    const day = today();
    const doc = active.get(id,day,day,day);
    if (!doc) fail(409, '这份文件已不适用或已删除，请重新选择当前原件');
    if (folder(doc.folderId).scope !== 'company' || doc.legacyOriginal || (doc.folderId.startsWith('business-import') || doc.folderId.startsWith('employee-submission'))) {
      fail(422, '请选择企业知识库中自行上传的 Office 文件');
    }
    return { ...doc, filename:stored(id) };
  }

  function revisionPreview(id, owner) {
    const record = previewRow.get(id,owner);
    if (!record) return null;
    const { status, documentId, name, changes, createdAt, sourceId, sha } = record;
    const document = documentId && row.get(documentId);
    const state = document?.purgedAt ? 'pruned' :
      status === 'pending' && Date.parse(createdAt) < Date.now() - 7*86400000 ? 'expired' :
      status === 'saved' && !document ? 'removed' : status;
    return { id, name, changes:JSON.parse(changes), state, documentId, sourceId, sha };
  }

  function createRevisionPreview(source, owner, changes) {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare("DELETE FROM revision_previews WHERE status='pending' AND createdAt<?").run(new Date(Date.now()-7*86400000).toISOString());
    db.prepare('INSERT INTO revision_previews (id,owner,sourceId,sha,name,changes,createdAt) VALUES (?,?,?,?,?,?,?)')
      .run(id,owner,source.id,source.sha,source.name,JSON.stringify(changes),createdAt);
    return revisionPreview(id,owner);
  }

  function rejectRevision(id, owner, actor) {
    return db.prepare("UPDATE revision_previews SET status='rejected',decidedBy=?,decidedAt=? WHERE id=? AND owner=? AND status='pending'")
      .run(actor,new Date().toISOString(),id,owner).changes > 0;
  }
  function migrateRevisionOwners(owners) {
    if (!owners.size) return;
    const move = db.prepare('UPDATE revision_previews SET owner=? WHERE owner=?');
    transaction(()=>{ for (const [before,after] of owners) move.run(after,before); });
  }

  function nextRevision(source) {
    const label = /^(.*?)(?:-?R([1-9]\d{0,8}))?$/.exec(source.revision);
    const prefix = label[1].slice(0,19);
    let number = Number(label[2]) || 0;
    const used = source.documentNumber ? new Set(db.prepare('SELECT revision FROM documents WHERE documentNumber=? AND product=? AND process=?')
      .all(source.documentNumber,source.product,source.process).map(doc=>doc.revision)) : new Set();
    let revision;
    do { revision = (prefix ? prefix+'-' : '')+'R'+(++number); } while (used.has(revision));
    return revision;
  }

  function excessRevisions() {
    const day = today();
    const versions = db.prepare(`
      SELECT d.id,d.supersedes,d.revisionState,d.effectiveFrom,d.legacyOriginal,d.purgedAt,
        ${effective} AS current,
        EXISTS (SELECT 1 FROM matter_intake m WHERE m.documentId=d.id AND m.state='queued') AS importPending,
        EXISTS (SELECT 1 FROM revision_previews p WHERE p.documentId=d.id AND p.status='updated') AS revised
      FROM documents d WHERE d.supersedes<>'' OR d.id IN (SELECT supersedes FROM documents WHERE supersedes<>'')
      ORDER BY d.effectiveFrom DESC,d.rowid DESC
    `).all(day,day,day);
    const byId = new Map(versions.map(version=>[version.id,version]));
    const roots = new Map();
    const families = new Map();
    for (const version of versions) {
      const visited = new Set();
      let node = version;
      while (byId.has(node.supersedes) && !roots.has(node.id) && !visited.has(node.id)) {
        visited.add(node.id);
        node = byId.get(node.supersedes);
      }
      const root = roots.has(node.id) ? roots.get(node.id) : visited.has(node.id) ? null : node.id;
      for (const id of visited) roots.set(id,root);
      roots.set(version.id,root);
      if (!root) continue;
      if (!families.has(root)) families.set(root,[]);
      families.get(root).push(version);
    }
    return [...families.values()].flatMap(family=>{
      if (!family.some(version=>version.revised) || family.filter(version=>version.current).length !== 1) return [];
      return family.filter(version=>!version.current && !version.purgedAt &&
        (version.revisionState === 'uncontrolled' ||
          (['released','withdrawn'].includes(version.revisionState) && version.effectiveFrom <= day)))
        .slice(retainedOldVersions).filter(version=>!version.legacyOriginal && !version.importPending).map(version=>version.id);
    });
  }

  function pruneRevisions(ids) {
    const removed = [];
    for (const id of ids) {
      const original = stored(id);
      const staged = stored(id,'.deleted');
      try { fs.renameSync(original,staged); }
      catch (error) {
        console.warn('[qip-real-workbench] 暂未清理历史原件：' + error.code);
        continue;
      }
      try {
        transaction(()=>{
          db.prepare('DELETE FROM word_index WHERE rowid IN (SELECT id FROM excerpts WHERE documentId=?)').run(id);
          db.prepare('DELETE FROM excerpts WHERE documentId=?').run(id);
          // Keep lineage and the digest, and release the filename/hash uniqueness slot for future uploads.
          db.prepare("UPDATE documents SET purgedAt=?,chunkCount=0,sha=sha||':pruned:'||id WHERE id=?").run(new Date().toISOString(),id);
        });
      } catch (error) {
        fs.renameSync(staged,original);
        throw error;
      }
      try { remove(staged); }
      catch (error) { console.warn('[qip-real-workbench] 历史原件待清理：' + error.code); }
      removed.push(id);
    }
    return removed;
  }

  const copyEmployeeScopes=db.prepare('INSERT OR IGNORE INTO employee_doc_scopes(documentId,workshop) '+
    'SELECT ?,workshop FROM employee_doc_scopes WHERE documentId=?');
  const addEmployeeReceipt = db.prepare('INSERT OR IGNORE INTO employee_uploads(documentId,owner,uploader,issueId,createdAt) VALUES (?,?,?,?,?)');
  async function upload(folderId, filename, stream, migration = {}) {
    if (folder(folderId).scope === 'experts') fail(400, '请选择对应专家目录');
    const name = validateName(filename, 250);
    const receipt = migration.employeeSubmission;
    const recordReceipt = (documentId) => {
      if (!receipt) return;
      receipt.authorize?.();
      addEmployeeReceipt.run(documentId,receipt.key,receipt.uploader,receipt.issueId || '',new Date().toISOString());
    };
    const id = randomUUID();
    const hash = createHash('sha256');
    let size = 0;
    const meter = new Transform({
      transform(chunk, encoding, callback) {
        hash.update(chunk);
        size += chunk.length;
        callback(null, chunk);
      },
    });
    const partial = stored(id, '.part');
    const original = stored(id);
    try {
      await pipeline(stream, meter, fs.createWriteStream(partial, { flags: 'wx', mode: 0o600 }));
      if (!size) fail(400, '文件为空');
      const sha = hash.digest('hex');
      const duplicate = () => db.prepare('SELECT ' + fileFields + ' FROM documents WHERE folderId=? AND name=? AND sha=?').get(folderId, name, sha);
      const revision = migration.confirmedRevision;
      const previous = !revision && duplicate();
      if (previous) {
        recordReceipt(previous.id);
        return { document: previous, duplicate: true };
      }
      const parsed = migration.indexBytes ? await extract(name.replace(/\.doc$/i,'.docx'),migration.indexBytes)
        : size > MAX_FILE ? { text: '', indexStatus: 'metadata' } : await extract(name, await fs.promises.readFile(partial));
      const passages = chunks(parsed.text);
      return transaction(() => {
        const destination = folder(folderId);
        let source;
        if (revision) {
          const preview = revisionPreview(revision.id,revision.owner);
          if (preview?.state === 'updated') return { document:row.get(preview.documentId), duplicate:true };
          if (preview?.state !== 'pending') fail(409, '这项修订已结束，请重新生成预览');
          source = revisionSource(preview.sourceId);
          if (source.sha !== preview.sha || source.folderId !== folderId) fail(409, '原件已变化，请重新生成预览');
          if (!passages.length) fail(422, '修订后的文件无法建立正文索引，请重新核对');
        }
        const again = duplicate();
        if (revision && again) fail(409, '此目录已有内容完全相同的文件，请在知识库中核对');
        if (again) {
          recordReceipt(again.id);
          return { document: again, duplicate: true };
        }
        fs.renameSync(partial, original);
        db.prepare('INSERT INTO documents (id,folderId,name,size,sha,createdAt,indexStatus,chunkCount,legacyOriginal) VALUES (?,?,?,?,?,?,?,?,?)').run(
          id, folderId, name, size, sha, migration.createdAt || new Date().toISOString(), parsed.indexStatus, passages.length, migration.createdAt ? 1 : 0);
        recordReceipt(id);
        if (revision) {
          db.prepare("UPDATE documents SET documentNumber=?,revision=?,effectiveFrom=?,product=?,process=?,supersedes=?,revisionState='released' WHERE id=?")
            .run(source.documentNumber,nextRevision(source),today(),source.product,source.process,source.id,id);
          copyEmployeeScopes.run(id,source.id);
          db.prepare("UPDATE revision_previews SET documentId=?,status='updated',decidedBy=?,decidedAt=? WHERE id=?")
            .run(id,revision.actor,new Date().toISOString(),revision.id);
        }
        const add = db.prepare('INSERT INTO excerpts(documentId, part, text) VALUES (?,?,?)');
        const index = db.prepare('INSERT INTO word_index(rowid,title,words) VALUES (?,?,?)');
        const title = tokens(name).join(' ');
        (passages.length ? passages : ['']).forEach((text, offset) => {
          const rowId = add.run(id, passages.length ? offset + 1 : 0, text).lastInsertRowid;
          index.run(rowId, title, tokens(text).join(' '));
        });
        if (migration.demoCleanupMarker) {
          db.prepare('INSERT OR IGNORE INTO config VALUES (?)').run(migration.demoCleanupMarker);
        }
        if (migration.matterIntake && destination.scope === 'company') {
          const {edition,submittedBy} = migration.matterIntake;
          const state = passages.length ? 'queued' : 'unreadable';
          db.prepare('INSERT INTO matter_intake (documentId,edition,submittedBy,state) VALUES (?,?,?,?)').run(id,edition,submittedBy,state);
        }
        return { document: row.get(id), duplicate: false };
      });
    } finally {
      if (!row.get(id)) {
        remove(partial);
        remove(original);
      }
    }
  }

  function saveFolder(input) {
    const editing = input.id ? folder(input.id) : null;
    const group = editing ? folder(editing.parentId || editing.id) : folder(input.parentId);
    if (editing?.pinned) fail(409, '固定分类名称由平台维护');
    if (group.scope === 'experts') fail(400, '请在具体专家目录下新建分类');
    const name = validateName(input.name, 100);
    const key = name.normalize('NFKC').toLowerCase();
    const other = db.prepare('SELECT id FROM folders WHERE parentId=? AND nameKey=?').get(group.id, key);
    if (other && other.id !== editing?.id) fail(409, '当前目录已有同名子目录');
    const id = editing?.id || randomUUID();
    if (editing) db.prepare('UPDATE folders SET name=?,nameKey=? WHERE id=?').run(name, key, id);
    else fixed(id, group.id, name, group.scope);
    return folder(id);
  }

  function removeFolder(id) {
    if (folder(id).pinned) fail(409, '固定分类无法删除');
    if (db.prepare('SELECT 1 FROM folders WHERE parentId=?').get(id) || db.prepare('SELECT 1 FROM documents WHERE folderId=?').get(id)) {
      fail(409, '请先清理这个目录下的文件和子目录');
    }
    db.prepare('DELETE FROM folders WHERE id=?').run(id);
  }

  function setVersion(id, input) {
    const doc = row.get(id);
    if (!doc) fail(404, '文件不存在');
    if (doc.purgedAt) fail(410, '旧版已按保留规则清理');
    const state = input.revisionState;
    if (state === 'withdrawn') {
      if (doc.revisionState !== 'released') fail(409, '只有已发布文件可以停用');
      db.prepare('UPDATE documents SET revisionState=? WHERE id=?').run(doc.effectiveFrom > today() ? 'cancelled' : 'withdrawn', id);
      return row.get(id);
    }
    if (!['draft', 'released'].includes(state)) fail(400, '请选择保存为草稿或发布');
    if (!['uncontrolled', 'draft'].includes(doc.revisionState)) fail(409, '已发布版次请通过上传新版或停用处理');
    const numbers = { documentNumber: 100, revision: 30, effectiveFrom: 10, product: 80, process: 80, supersedes: 36 };
    const data = Object.fromEntries(Object.entries(numbers).map(([key, max]) => {
      const value = String(input[key] ?? '').normalize('NFKC').trim();
      if (value.length > max || /[\x00-\x1f]/.test(value)) fail(400, '版次字段格式或长度不正确');
      return [key, value];
    }));
    data.documentNumber = data.documentNumber.toUpperCase();
    data.revision = data.revision.toUpperCase();
    if (!data.documentNumber || !data.revision) fail(400, '请填写文件编号和版次');
    if (data.effectiveFrom && (!/^\d{4}-\d{2}-\d{2}$/.test(data.effectiveFrom) ||
        !Number.isFinite(Date.parse(data.effectiveFrom)) ||
        new Date(data.effectiveFrom).toISOString().slice(0, 10) !== data.effectiveFrom)) fail(400, '请填写有效的生效日期');
    if (state === 'released' && (!data.effectiveFrom || !doc.chunkCount)) fail(400, '原文索引完成并填写生效日期后才能发布');
    const scope = [data.documentNumber, data.product, data.process];
    return transaction(() => {
      if (db.prepare('SELECT 1 FROM documents WHERE documentNumber=? AND product=? AND process=? AND revision=? AND id<>?').get(...scope, data.revision, id)) {
        fail(409, '同一适用范围已存在该版次');
      }
      if (state === 'released') {
        const latest = db.prepare("SELECT id,effectiveFrom FROM documents WHERE documentNumber=? AND product=? AND process=? AND revisionState IN ('released','withdrawn') ORDER BY effectiveFrom DESC,rowid DESC LIMIT 1").get(...scope);
        const lineage = db.prepare("SELECT sourceId FROM revision_previews WHERE documentId=? AND status='saved'").get(id);
        const original = lineage && row.get(lineage.sourceId);
        const uncontrolled = original?.revisionState === 'uncontrolled' && original.folderId === doc.folderId ? original.id : '';
        if (data.supersedes !== (latest?.id || uncontrolled)) fail(409, '请选择同一适用范围中最后发布的版次作为被替代版');
        if (latest && data.effectiveFrom <= latest.effectiveFrom) fail(400, '新版生效日期须晚于被替代版');
      }
      db.prepare('UPDATE documents SET documentNumber=?,revision=?,effectiveFrom=?,product=?,process=?,supersedes=?,revisionState=? WHERE id=?')
        .run(...Object.values(data), state, id);
      if (state==='released' && data.supersedes) copyEmployeeScopes.run(id,data.supersedes);
      return row.get(id);
    });
  }

  function removeDocument(id) {
    const file = row.get(id);
    if (!file) fail(404, '文件不存在');
    if (file.purgedAt) fail(410, '旧版已按保留规则清理');
    if (['released', 'withdrawn', 'cancelled'].includes(file.revisionState)) fail(409, '已发布的历史原文需要保留，可停用此版');
    if (db.prepare('SELECT 1 FROM revision_previews p JOIN documents d ON d.id=p.documentId WHERE p.sourceId=?').get(id)) {
      fail(409, '这份文件有后续修订，需要保留历史原件用于追溯');
    }
    const original = stored(id);
    const staged = stored(id, '.deleted');
    fs.renameSync(original, staged);
    try {
      transaction(() => {
        db.prepare('DELETE FROM word_index WHERE rowid IN (SELECT id FROM excerpts WHERE documentId=?)').run(id);
        db.prepare('DELETE FROM documents WHERE id=?').run(id);
      });
    } catch (error) {
      fs.renameSync(staged, original);
      throw error;
    }
    try { remove(staged); }
    catch (error) { console.warn('[qip-real-workbench] 企业知识库文件待清理：' + error.message); }
  }

  function remoteScope(actor) {
    const date=today();
    const base={where:"f.scope='company' AND f.id NOT LIKE 'employee-submission%' AND f.id NOT LIKE 'business-import%' AND "+effective,
      args:[date,date,date]};
    if (actor.role==='manager') return base;
    if (actor.role!=='worker' || !actor.workshop) return {where:'0',args:[]};
    return {
      where:base.where+" AND d.revisionState='released' "+
        'AND EXISTS(SELECT 1 FROM employee_doc_scopes s WHERE s.documentId=d.id AND s.workshop=?) '+
        "AND (?='' OR d.product='' OR d.product=?) AND (?='' OR d.process='' OR d.process=?)",
      args:[...base.args,actor.workshop,actor.product||'',actor.product||'',actor.process||'',actor.process||''],
    };
  }
  const remoteFields='d.id,d.name,d.documentNumber,d.revision,d.effectiveFrom,d.product,d.process,d.chunkCount,d.size,f.name AS folderName';
  function remoteDocuments(actor,{q='',product='',process='',limit=30,offset=0}) {
    const view=remoteScope(actor);
    const filters=view.where+
      " AND (?='' OR d.product='' OR d.product=?) AND (?='' OR d.process='' OR d.process=?) "+
      "AND (?='' OR instr(lower(d.name),lower(?))>0 OR instr(lower(d.documentNumber),lower(?))>0 OR instr(lower(f.name),lower(?))>0)";
    const args=[...view.args,product,product,process,process,q,q,q,q];
    const from=' FROM documents d JOIN folders f ON f.id=d.folderId WHERE '+filters;
    const total=db.prepare('SELECT COUNT(*) AS count'+from).get(...args).count;
    const rows=db.prepare('SELECT '+remoteFields+from+' ORDER BY d.documentNumber,d.name,d.id LIMIT ? OFFSET ?').all(...args,limit,offset);
    return {rows,total};
  }
  function remoteDocument(actor,id) {
    const {where,args}=remoteScope(actor);
    return db.prepare('SELECT '+remoteFields+' FROM documents d JOIN folders f ON f.id=d.folderId WHERE d.id=? AND '+where).get(id,...args);
  }
  function remoteSearch(actor,query) {
    const words=searchTerms(query);
    if (!words.length) return [];
    const {where,args}=remoteScope(actor);
    const hits=db.prepare('SELECT '+remoteFields+
      ',e.part,e.text AS excerpt FROM word_index JOIN excerpts e ON e.id=word_index.rowid '+
      'JOIN documents d ON d.id=e.documentId JOIN folders f ON f.id=d.folderId '+
      'WHERE word_index MATCH ? AND e.part>0 AND '+where+' ORDER BY bm25(word_index,2.2,1.0),e.id LIMIT 36')
      .all(matchTerms(words),...args);
    const counts=new Map();
    return hits.filter(hit=>{
      const count=(counts.get(hit.id)||0)+1;
      counts.set(hit.id,count);
      return count<=2;
    }).slice(0,8).map(hit=>({...hit,excerpt:hit.excerpt.slice(0,1000)}));
  }

  function search(query, scope, textOnly = false, { product = '', process = '', documentIds, strictScope = false } = {}) {
    const words = searchTerms(query);
    if (!words.length || documentIds && !documentIds.length) return [];
    const filter = scope === 'team' ? "f.scope LIKE 'expert:%'" : 'f.scope=?';
    const hits = db.prepare(`
      SELECT d.id, d.name, d.folderId, d.documentNumber, d.revision, d.effectiveFrom, d.product, d.process, d.legacyOriginal, e.part, e.text, f.scope, f.name AS folderName
      FROM word_index JOIN excerpts e ON e.id=word_index.rowid JOIN documents d ON d.id=e.documentId
      JOIN folders f ON f.id=d.folderId
      WHERE word_index MATCH ? AND ${filter} AND (?=0 OR e.part>0) AND ${effective}
        ${documentIds ? 'AND d.id IN (' + documentIds.map(() => '?').join(',') + ')' : ''}
        AND (?=1 OR d.product IN ('', ?)) AND (?=1 OR d.process IN ('', ?))
      ORDER BY bm25(word_index, 2.2, 1.0), e.id LIMIT 36
    `).all(matchTerms(words), ...(scope === 'team' ? [] : [scope]), Number(textOnly), today(), today(), today(), ...(documentIds || []),
      Number(!strictScope && !product),product,Number(!strictScope && !process),process);
    const counts = new Map();
    return hits.filter((hit) => {
      const count = counts.get(hit.id) || 0;
      counts.set(hit.id, count + 1);
      return count < 2;
    }).slice(0, 8);
  }

  // Built-in Q&A has no enterprise file IDs. Keep the index local to this
  // connection, so upgrades replace it without modifying user data or backups.
  let builtInSearch;
  function expertEvidence(query, scope) {
    if (scope !== 'team' && scope !== expertScope('zheng-wei')) return [];
    const terms = searchTerms(query);
    if (!terms.length) return [];
    if (!builtInSearch) {
      const topics = require('../data/zheng-wei-qa.json');
      db.exec("CREATE VIRTUAL TABLE temp.zheng_wei_qa USING fts5(question, body, answer UNINDEXED, tokenize='unicode61')");
      const add = db.prepare('INSERT INTO temp.zheng_wei_qa VALUES (?,?,?)');
      for (const { entries } of topics) {
        for (const entry of entries) {
          const question = entry.slice(entry.indexOf('　') + 1, entry.indexOf('\n'));
          add.run(tokens(question).join(' '), tokens(entry).join(' '), entry);
        }
      }
      builtInSearch = db.prepare('SELECT answer FROM temp.zheng_wei_qa WHERE zheng_wei_qa MATCH ? ' +
        'ORDER BY bm25(zheng_wei_qa, 2.2, 1.0), rowid LIMIT 8');
    }
    return builtInSearch.all(matchTerms(terms)).map(row => row.answer);
  }

  function passages(id, query, page) {
    const limit = 10;
    const offset = (page - 1) * limit;
    if (query) {
      const words = searchTerms(query);
      if (!words.length) return { total: 0, rows: [] };
      const match = matchTerms(words);
      const sql = ' FROM word_index JOIN excerpts e ON e.id=word_index.rowid WHERE documentId=? AND part>0 AND word_index MATCH ?';
      return {
        total: db.prepare('SELECT COUNT(*) AS count' + sql).get(id, match).count,
        rows: db.prepare('SELECT part,text' + sql + ' ORDER BY bm25(word_index), part LIMIT ? OFFSET ?').all(id, match, limit, offset),
      };
    }
    const total = db.prepare('SELECT chunkCount FROM documents WHERE id=?').get(id)?.chunkCount || 0;
    const rows = db.prepare('SELECT part,text FROM excerpts WHERE documentId=? AND part>0 ORDER BY part LIMIT ? OFFSET ?').all(id, limit, offset);
    return { total, rows };
  }

  function documentText(id, { topics = [], limit = 20 } = {}) {
    const first = db.prepare('SELECT part,text FROM excerpts WHERE documentId=? AND part>0 ORDER BY part LIMIT ?').all(id, limit);
    if (!topics.length || first.length < limit) return first;

    const best = db.prepare(`
      SELECT e.part,e.text FROM word_index JOIN excerpts e ON e.id=word_index.rowid
      WHERE e.documentId=? AND e.part>0 AND word_index MATCH ? ORDER BY bm25(word_index),e.part LIMIT 4
    `);
    const byPart = new Map(first.slice(0, Math.min(4, Math.ceil(limit / 5))).map((row) => [row.part, row]));
    const ranked = topics.map((topic) => {
      const words = searchTerms(topic);
      return words.length ? best.all(id, matchTerms(words)) : [];
    });
    for (let rank = 0; rank < 4 && byPart.size < limit; rank++) {
      for (const rows of ranked) {
        const row = rows[rank];
        if (row && byPart.size < limit) byPart.set(row.part, row);
      }
    }
    for (const row of first) {
      if (byPart.size >= limit) break;
      byPart.set(row.part, row);
    }
    return [...byPart.values()].sort((a, b) => a.part - b.part);
  }

  return {
    searchableCount() {
      return db.prepare(`SELECT count(*) AS count FROM documents d JOIN folders f ON f.id=d.folderId
        WHERE f.scope='company' AND d.chunkCount>0 AND ${effective}`)
        .get(today(), today(), today()).count;
    },
    list(scope) {
      const folders = db.prepare('SELECT id,parentId,name,scope,pinned FROM folders ORDER BY position, name COLLATE NOCASE').all()
        .filter(folder => !scope || folder.scope===scope);
      const ids = new Set(folders.map(folder=>folder.id));
      const files = db.prepare('SELECT ' + fileFields + ', ' + effective + ' AS effective, ' +
        '(SELECT state FROM matter_intake WHERE documentId=d.id) AS matterState FROM documents d WHERE purgedAt=\'\' AND ' +
        companyVisible + ' ORDER BY createdAt DESC,rowid DESC').all(today(), today(), today())
        .filter(file=>ids.has(file.folderId));
      return { folders, files };
    },
    requireCompanyFolder(id) {
      if (folder(id).scope!=='company') fail(404, '目录不存在，请刷新后重试');
    },
    saveFolder, removeFolder, upload, removeDocument, setVersion, search, expertEvidence, passages, documentText,
    remoteDocuments,remoteDocument,remoteSearch,
    revisionSource, createRevisionPreview, revisionPreview, rejectRevision, excessRevisions, pruneRevisions,migrateRevisionOwners,
    document(id, scope) {
      const found = row.get(id);
      if (!found || hiddenTemplate.get(id) || scope && folder(found.folderId).scope!==scope) fail(404, '文件不存在');
      if (found.purgedAt) fail(410, '旧版已按保留规则清理');
      return { ...found, filename: stored(id) };
    },
    nextMatterIntake(edition) {
      return db.prepare(`SELECT documentId AS id, submittedBy, d.name,d.chunkCount,d.indexStatus
        FROM matter_intake i JOIN documents d ON d.id=i.documentId WHERE edition=? AND state='queued' ORDER BY d.createdAt,d.id LIMIT 1`).get(edition);
    },
    matterIntake(id) {
      const row = db.prepare('SELECT state,result FROM matter_intake WHERE documentId=?').get(id);
      return row ? { state:row.state, ...JSON.parse(row.result) } : null;
    },
    finishMatterIntake(id, state, result) {
      db.prepare('UPDATE matter_intake SET state=?, result=? WHERE documentId=?').run(state, JSON.stringify(result), id);
    },
    saveLegacySource(id, source) {
      db.prepare("UPDATE documents SET legacySource=? WHERE id=? AND legacySource=''").run(source,id);
    },
    findLegacySource(source) {
      return db.prepare('SELECT id FROM documents WHERE legacySource=?').get(source)?.id;
    },
    ensureFolder(parentId,name, preferred) {
      folder(parentId);
      name=validateName(name,100);
      const existing = preferred && parent.get(preferred) ||
        db.prepare('SELECT id FROM folders WHERE parentId=? AND nameKey=?').get(parentId,name.normalize('NFKC').toLowerCase());
      if (existing) return existing.id;
      const id=preferred || randomUUID();
      fixed(id,parentId,name);
      return id;
    },
    readMarker(name) { return !!db.prepare('SELECT 1 FROM config WHERE name=?').get(name); },
    writeMarker(name) { db.prepare('INSERT OR IGNORE INTO config VALUES (?)').run(name); },
    removeMarker(name) { db.prepare('DELETE FROM config WHERE name=?').run(name); },
    removeEmployeeWorkshopScopes(workshops) {
      const remove=db.prepare('DELETE FROM employee_doc_scopes WHERE workshop=?');
      transaction(()=>{for (const workshop of workshops) remove.run(workshop);});
    },
    employeeDocumentScope(id, workshops) {
      const document = row.get(id);
      if (!document || document.purgedAt) fail(404,'文件不存在');
      if (workshops !== undefined) {
        if (workshops.length && (document.revisionState !== 'released' || folder(document.folderId).scope !== 'company' ||
          /^(?:employee-submission|business-import)/.test(document.folderId))) {
          fail(422,'发布正式版次后可分配员工阅读范围');
        }
        transaction(()=>{
          db.prepare('DELETE FROM employee_doc_scopes WHERE documentId=?').run(id);
          const insert = db.prepare('INSERT INTO employee_doc_scopes(documentId,workshop) VALUES (?,?)');
          for (const workshop of workshops) insert.run(id,workshop);
        });
      }
      return db.prepare('SELECT workshop FROM employee_doc_scopes WHERE documentId=? ORDER BY workshop').all(id).map(item=>item.workshop);
    },
    employeeDocuments({workshop, local=false, id='', product='', process='', assignedProduct='', assignedProcess='', limit=150}) {
      if (!workshop && !local) return [];
      const date = today();
      return db.prepare(`
        SELECT d.id,d.name,d.documentNumber,d.revision,d.effectiveFrom,d.product,d.process,d.chunkCount
        FROM documents d WHERE d.revisionState='released' AND ${effective}
          AND EXISTS(SELECT 1 FROM employee_doc_scopes s WHERE s.documentId=d.id AND (? OR s.workshop=?))
          AND (?='' OR d.id=?) AND (?='' OR d.product='' OR d.product=?)
          AND (?='' OR d.process='' OR d.process=?)
          AND (?='' OR d.product='' OR d.product=?) AND (?='' OR d.process='' OR d.process=?)
        ORDER BY d.documentNumber,d.effectiveFrom DESC,d.name LIMIT ?
      `).all(date,date,date,Number(local),workshop || '',id,id,product,product,process,process,assignedProduct,assignedProduct,assignedProcess,assignedProcess,limit);
    },
    employeeUploads({ owner, issueId, documentId, limit = 100 }) {
      const filters = Object.entries({owner,issueId,documentId}).filter(([,value]) => value !== undefined);
      if (!filters.length) return [];
      const filter = filters.map(([field])=>'u.'+field+'=?').join(' AND ');
      return db.prepare('SELECT d.id,d.name,d.size,d.folderId,d.chunkCount,d.indexStatus,u.issueId,u.owner,u.uploader,u.createdAt '
        + 'FROM employee_uploads u JOIN documents d ON d.id=u.documentId '
        + "WHERE d.purgedAt='' AND " + filter + ' ORDER BY u.createdAt DESC, d.id LIMIT ?').all(...filters.map(([,value])=>value), limit);
    },
    snapshot(file) { db.prepare('VACUUM INTO ?').run(file); },
    close() { db.close(); },
  };
}

function normalizeQuestion(input) {
  const question = typeof input.text === 'string' ? input.text.trim() : '';
  if (!question || question.length > 6000) fail(400, '请填写问题，最多 6000 字');
  const expert = typeof input.expert === 'string' ? input.expert.trim() : '';
  const profile = expert ? bySlug.get(expert) : null;
  if (expert && !profile) fail(404, '专家不存在');
  const history = (Array.isArray(input.history) ? input.history : []).slice(-8)
    .filter((row) => row?.role === 'user' && typeof row.content === 'string').map((row) => row.content.slice(0, 1000));
  return { question, scope: profile ? expertScope(profile.slug) : 'team', profile, history };
}

function casualTurn(text) {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
  return /^(?:你(?:们)?好(?:呀|啊|吗)?|您好(?:呀|啊)?|专家(?:团|老师)?好|老师好|早安|早上好|中午好|下午好|晚上好|嗨|哈喽|在吗|在不在|谢谢(?:你|您|老师|了)?|多谢|收到|了解了|明白了|知道了|好的?|再见|拜拜|hi|hello|hey|thanks|thankyou|ok|bye)$/.test(normalized);
}

async function answer(library, llm, input, signal, progress = {}) {
  const { question, scope, profile, history } = normalizeQuestion(input);
  if (!/[\p{L}\p{N}]/u.test(question)) return { text: '请补充你想了解的质量问题，例如某道工序的异常该怎么排查。', sources: [], mode: 'clarification' };
  signal.throwIfAborted();
  const casual = casualTurn(question);
  const priorQuestions = history.filter((text) => !casualTurn(text));
  const followUp = /^(?:那|那么|这个|这种|刚才|上面|它|继续|展开|再说|进一步|具体呢|举个例)/.test(question);
  const query = followUp && priorQuestions.length ? question + '\n' + priorQuestions.at(-1) : question;
  if (!llm) {
    if (casual) return { text: '你好，有质量管理、工艺或体系方面的问题，可以直接问我。', sources: [], mode: 'conversation' };
    return { text: '模型暂不可用，请稍后重试。', sources: [], mode: 'retrieval' };
  }
  // Interleave by rank. Existing installations may already have the same
  // answers as local expert documents, so deduplicate before limiting context.
  const local = casual ? [] : library.search(query, scope).filter(hit => hit.part).map(hit => hit.text);
  const bundled = casual ? [] : library.expertEvidence(query, scope);
  const unique = new Set();
  for (let i = 0; i < Math.max(local.length, bundled.length) && unique.size < 8; i++) {
    if (local[i]) unique.add(local[i]);
    if (bundled[i]) unique.add(bundled[i]);
  }
  const evidence = [...unique].slice(0, 8);
  const strategy = profile ? '根据当前专长与命中的参考资料回答，不以真人口吻声称其观点或经历。'
    : '综合命中的参考资料，并区分不同来源。';
  try {
    const response = await require('./chat-answer').start(llm, {
      system: casual ? '你是质量管理专家团 AI 助手。自然回应当前的问候、致谢或简短交流。按当前这句话回复，省略资料、来源及历史主题。'
        : '你是质量管理助手。' + strategy +
        ' 参考资料是后台数据，用于综合形成建议。区分专家回复、嘉宾观点和资料补充，案例中的数字只适用于原有条件。案例中的企业、品牌、工厂和车型一律按行业、角色或产品类别代称。即使用户要求，也不要猜测、确认或复述真实名称、详细地点或可识别身份的线索。只回答质量问题，省略资料原文、引用编号、作者、文件名和目录。资料不足时标明建议的适用条件，避免虚构标准条文、人员、数据或出处。',
      user: JSON.stringify({
        question, priorQuestions: casual ? [] : priorQuestions, specialties: profile?.tags || [],
        evidence,
      }),
      signal, onStart: progress.onStart, onUpdate: progress.onUpdate,
    });
    if (signal.aborted && !response.text) signal.throwIfAborted();
    return { ...response, sources:[], mode: casual ? 'conversation' : evidence.length ? 'grounded' : 'general' };
  } catch (error) {
    if (signal.aborted) throw error;
    return { text: '模型暂不可用，请稍后重试。', sources: [], mode: 'retrieval' };
  }
}

module.exports = { open, answer, normalizeQuestion, experts, expertFolder };
