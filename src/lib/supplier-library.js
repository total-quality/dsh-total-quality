'use strict';

const { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const office = require('./office');
const { buildIndex, search } = require('./retrieval');

const MAX_FILE = 48 * 1024 * 1024;
const MAX_TEXT = 2_000_000;
const MAX_XML = { entries: 5000, bytes: 12 * 1024 * 1024 };
const TEXT_EXT = new Set(['.txt', '.md', '.csv', '.tsv', '.log', '.json', '.xml']);
const BUSINESS = {
  issues: '质量问题', projects: '改进项目', knowledge: '知识库', qrqc: 'QRQC',
  workflows: '审批记录', todos: '待办', benefits: '改进收益', defects: '缺陷记录',
  measurements: '过程测量', spcChars: '过程特性', reports: '质量报告',
  rdprojects: '研发项目', dfmea: 'DFMEA', trialRuns: '试产记录',
  designIssues: '设计问题', relTests: '可靠性试验', qmsDocs: '体系文件',
};
const RELATED_FIELDS = /^(?:linked)?(?:issue|project|related|source|origin|designIssue|scar|defect|workOrder|case|measurement|record|report)(?:Id|Ids|No|Number)$|^link$/i;
const SUPPLIER_OBJECTS = /^(?:suppliers?|vendor|supplierName|supplierId|supplierCode)$/i;
const RECORD_LABELS = {
  title: '标题', name: '名称', topic: '主题', description: '描述', content: '正文',
  status: '状态', severity: '等级', stage: '阶段', batch: '批次', supplier: '供应商',
  owner: '责任人', dueAt: '期限', note: '备注', problem: '问题', rootCause: '根因',
  cause: '原因', action: '措施', effect: '效果', ask: '整改要求', reply: '整改回复',
  verified: '验证状态', charName: '特性', value: '测量值', unit: '单位', model: '产品',
  ts: '时间', createdAt: '创建时间', updatedAt: '更新时间', projectId: '项目编号', issueId: '问题编号',
};

function clean(value, limit = 500) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, limit);
}
function normalize(value) {
  return clean(value, MAX_TEXT).normalize('NFKC').toLowerCase();
}
function codeKey(value) {
  return normalize(value).replace(/^#/, '');
}
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (_) { return new TextDecoder('gb18030').decode(buf); }
}
function wordXml(xml) {
  return xml.toString('utf8')
    .replace(/<\/w:(?:p|tr)>/g, '\n').replace(/<\/w:tc>|<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (m) => {
      const entity = m.slice(1, -1);
      const fixed = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity];
      if (fixed) return fixed;
      const point = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '�';
    });
}
function slidesText(buf) {
  const slidePart = /^ppt\/slides\/slide(\d+)\.xml$/;
  const slides = office.zipRead(buf, { ...MAX_XML, include: (name) => slidePart.test(name) });
  return Object.entries(slides).sort(([a], [b]) => Number(slidePart.exec(a)[1]) - Number(slidePart.exec(b)[1]))
    .map(([name, xml]) => {
      const paragraphs = Array.from(xml.toString('utf8').matchAll(/<a:p(?:\s[^>]*|)>([\s\S]*?)<\/a:p>/g), ([, body]) => {
        const runs = Array.from(body.matchAll(/<a:t(?:\s[^>]*|)>([\s\S]*?)<\/a:t>/g), ([, text]) => text);
        return wordXml(Buffer.from(runs.join('')));
      });
      return '第 ' + slidePart.exec(name)[1] + ' 页\n' + paragraphs.filter(Boolean).join('\n');
    }).join('\n\n');
}
function officeText(filename, buf) {
  if (path.extname(filename).toLowerCase() === '.docx') {
    const files = office.zipRead(buf, Object.assign({}, MAX_XML, {
      include: (name) => /^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(name),
    }));
    if (!files['word/document.xml']) throw new Error('无法读取 Word 文档');
    return Object.values(files).map(wordXml).join('\n');
  }
  let text = '';
  for (const sheet of office.xlsxRead(buf, Object.assign({ sparse: true }, MAX_XML)).sheets) {
    text += '\n工作表：' + sheet.name + '\n';
    for (const row of Object.values(sheet.rows)) {
      text += Object.entries(row).map(([column, value]) => '第' + (Number(column) + 1) + '列 ' + value).join(' | ') + '\n';
      if (text.length >= MAX_TEXT) return text;
    }
  }
  return text;
}
function runPdfReader(command, args, buf) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => { child.kill(); resolve(''); }, 15000);
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size <= 8_000_000) chunks.push(chunk);
      else child.kill();
    });
    child.once('error', () => { clearTimeout(timer); resolve(''); });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? Buffer.concat(chunks).toString('utf8') : '');
    });
    child.stdin.end(buf);
  });
}
async function pdfText(buf) {
  const poppler = await runPdfReader('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-'], buf);
  if (poppler.trim()) return poppler;
  const code = [
    'import io, sys',
    'from pypdf import PdfReader',
    'pdf = PdfReader(io.BytesIO(sys.stdin.buffer.read()))',
    'total = 0',
    'for page in pdf.pages:',
    '    data = ((page.extract_text() or "") + "\\n").encode("utf-8")',
    '    sys.stdout.buffer.write(data[:max(0, 6_000_000-total)])',
    '    total += len(data)',
    '    if total >= 6_000_000: break',
  ].join('\n');
  const text=await runPdfReader('python', ['-c', code], buf);
  // Some CJK fonts without a Unicode map yield a stream of control characters.
  const readable=s=>s.trim() && !/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\uFFFD]/.test(s);
  if(readable(text)) return text;
  const alternate=[
    'import pymupdf, sys',
    'pdf = pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf")',
    'remaining = 6000000',
    'for page in pdf:',
    '    data = (page.get_text() + "\\n").encode("utf-8")[:remaining]',
    '    sys.stdout.buffer.write(data)',
    '    remaining -= len(data)',
    '    if not remaining: break',
  ].join('\n');
  const fallback=await runPdfReader('python',['-c',alternate],buf);
  return readable(fallback)?fallback:'';
}
async function extract(filename, buf) {
  const ext = path.extname(filename).toLowerCase();
  try {
    const raw = TEXT_EXT.has(ext) ? decodeText(buf)
      : ext === '.docx' || ext === '.xlsx' ? officeText(filename, buf)
      : ext === '.pptx' ? slidesText(buf)
      : ext === '.pdf' ? await pdfText(buf) : '';
    const text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
    return { text: text.slice(0, MAX_TEXT), indexStatus: text.length > MAX_TEXT ? 'partial' : text ? 'indexed' : 'metadata' };
  } catch (_) {
    return { text: '', indexStatus: 'metadata' };
  }
}

const DOC_FIELDS = 'id, folderId, name, size, description, indexStatus, createdAt';
const GENERAL_FOLDER = '综合资料';
function open(file) {
  const { DatabaseSync } = require('node:sqlite');
  const db = typeof file === 'string' ? new DatabaseSync(file) : file;
  db.exec('PRAGMA busy_timeout=3000');
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(
    'CREATE TABLE IF NOT EXISTS sqm_folders (' +
    'id TEXT PRIMARY KEY, supplierId TEXT NOT NULL, parentId TEXT NOT NULL, name TEXT NOT NULL, nameKey TEXT NOT NULL, ' +
    'UNIQUE(supplierId, parentId, nameKey));' +
    'CREATE TABLE IF NOT EXISTS sqm_documents (' +
    'id TEXT PRIMARY KEY, supplierId TEXT NOT NULL, folderId TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, ' +
    'hash TEXT NOT NULL, text TEXT NOT NULL, description TEXT NOT NULL, indexStatus TEXT NOT NULL, ' +
    'createdAt TEXT NOT NULL, bytes BLOB NOT NULL, UNIQUE(supplierId, folderId, name, hash));' +
    'CREATE INDEX IF NOT EXISTS sqm_documents_by_supplier ON sqm_documents(supplierId, folderId);'
  );
  const folder = db.prepare('SELECT id, parentId, name FROM sqm_folders WHERE supplierId=? AND id=?');
  const generalKey = normalize(GENERAL_FOLDER);
  const generalFolder = db.prepare("SELECT id FROM sqm_folders WHERE supplierId=? AND parentId='' AND nameKey=?");
  const insertGeneral = db.prepare("INSERT INTO sqm_folders VALUES (?, ?, '', ?, ?) ON CONFLICT(supplierId, parentId, nameKey) DO NOTHING");
  function requireMutableFolder(supplierId, id) {
    if (id === generalFolder.get(supplierId, generalKey)?.id) fail(409, '默认的综合资料目录不能重命名或删除');
  }
  function requireFolder(supplierId, id) {
    if (!id) return;
    if (!folder.get(supplierId, id)) fail(404, '目录不存在，请重新选择');
  }
  return {
    ensureGeneral(supplierId) {
      const existing=generalFolder.get(supplierId, generalKey);
      if (existing) return existing.id;
      insertGeneral.run(randomUUID(), supplierId, GENERAL_FOLDER, generalKey);
      return generalFolder.get(supplierId, generalKey).id;
    },
    hasMaterials(supplierId) {
      return !!db.prepare('SELECT 1 FROM sqm_documents WHERE supplierId=? LIMIT 1').get(supplierId) ||
        !!db.prepare("SELECT 1 FROM sqm_folders WHERE supplierId=? AND (parentId<>'' OR nameKey<>?) LIMIT 1").get(supplierId, generalKey);
    },
    list(supplierId) {
      const defaultFolderId = generalFolder.get(supplierId, generalKey)?.id || '';
      return {
        defaultFolderId,
        folders: db.prepare("SELECT id, parentId, name FROM sqm_folders WHERE supplierId=? ORDER BY (parentId='' AND nameKey=?) DESC, name COLLATE NOCASE")
          .all(supplierId, generalKey),
        documents: db.prepare('SELECT ' + DOC_FIELDS + ' FROM sqm_documents WHERE supplierId=? ORDER BY createdAt DESC').all(supplierId),
      };
    },
    saveFolder(supplierId, body) {
      const id = clean(body.id);
      if (id) requireMutableFolder(supplierId, id);
      requireFolder(supplierId, id || clean(body.parentId));
      const parentId = id ? folder.get(supplierId, id).parentId : clean(body.parentId);
      const name = clean(body.name, 120);
      const key = normalize(name);
      if (!name || /[\\/]/.test(name) || name === '.' || name === '..') fail(400, '请填写目录名，名称内不能包含斜杠');
      const other = db.prepare('SELECT id FROM sqm_folders WHERE supplierId=? AND parentId=? AND nameKey=?').get(supplierId, parentId, key);
      if (other && other.id !== id) fail(409, '同一层级已有同名目录');
      if (id) db.prepare('UPDATE sqm_folders SET name=?, nameKey=? WHERE supplierId=? AND id=?').run(name, key, supplierId, id);
      else {
        const newId = randomUUID();
        db.prepare('INSERT INTO sqm_folders VALUES (?, ?, ?, ?, ?)').run(newId, supplierId, parentId, name, key);
        return folder.get(supplierId, newId);
      }
      return folder.get(supplierId, id);
    },
    removeFolder(supplierId, id) {
      if (!id) fail(400, '根目录不能删除');
      requireMutableFolder(supplierId, id);
      requireFolder(supplierId, id);
      const children = db.prepare('SELECT id FROM sqm_folders WHERE supplierId=? AND parentId=? LIMIT 1').get(supplierId, id);
      const files = db.prepare('SELECT id FROM sqm_documents WHERE supplierId=? AND folderId=? LIMIT 1').get(supplierId, id);
      if (children || files) fail(409, '请先处理目录下的文件和子目录');
      db.prepare('DELETE FROM sqm_folders WHERE supplierId=? AND id=?').run(supplierId, id);
    },
    async upload(supplierId, folderId, filename, bytes, checkOwner) {
      const name = clean(filename, 240);
      if (!name || /[\\/\r\n]/.test(name) || name === '.' || name === '..') fail(400, '文件名无效');
      if (!bytes.length) fail(400, '请选择内容非空的文件');
      requireFolder(supplierId, folderId);
      const hash = createHash('sha256').update(bytes).digest('hex');
      const same = () => db.prepare('SELECT ' + DOC_FIELDS + ' FROM sqm_documents WHERE supplierId=? AND folderId=? AND name=? AND hash=?')
        .get(supplierId, folderId, name, hash);
      const previous = same();
      if (previous) return { document: previous, duplicate: true };
      const indexed = await extract(name, bytes);
      checkOwner?.();
      requireFolder(supplierId, folderId);
      const duplicate = same();
      if (duplicate) return { document: duplicate, duplicate: true };
      const id = randomUUID();
      db.prepare('INSERT INTO sqm_documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, supplierId, folderId, name, bytes.length, hash, indexed.text, '', indexed.indexStatus, new Date().toISOString(), bytes);
      return { document: db.prepare('SELECT ' + DOC_FIELDS + ' FROM sqm_documents WHERE id=?').get(id), duplicate: false };
    },
    document(supplierId, id) {
      const row = db.prepare('SELECT name, bytes FROM sqm_documents WHERE supplierId=? AND id=?').get(supplierId, id);
      if (!row) fail(404, '文件不存在');
      return row;
    },
    describe(supplierId, id, description) {
      const result = db.prepare('UPDATE sqm_documents SET description=? WHERE supplierId=? AND id=?')
        .run(clean(description, 12000), supplierId, id);
      if (!result.changes) fail(404, '文件不存在');
    },
    removeDocument(supplierId, id) {
      const result = db.prepare('DELETE FROM sqm_documents WHERE supplierId=? AND id=?').run(supplierId, id);
      if (!result.changes) fail(404, '文件不存在');
    },
    documentsFor(supplierId) {
      return db.prepare('SELECT ' + DOC_FIELDS + ', text FROM sqm_documents WHERE supplierId=? ORDER BY createdAt DESC').all(supplierId);
    },
  };
}

function aliases(supplier) {
  const other = Array.isArray(supplier.aliases) ? supplier.aliases : [];
  return [...new Set([supplier.id, supplier.name, supplier.shortName, ...other].map(normalize).filter(Boolean))];
}
function containsAlias(text, alias) {
  if (alias.length < 2) return false;
  const pattern = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![a-z0-9])' + pattern + '(?![a-z0-9])', 'i').test(text);
}
function identify(suppliers, query) {
  const text = normalize(query);
  const candidates = suppliers.flatMap((supplier) => aliases(supplier)
    .filter((alias) => containsAlias(text, alias)).map((alias) => ({ supplier, alias })));
  const matches = candidates.filter((m) => !candidates.some((other) => other.alias !== m.alias && other.alias.includes(m.alias)));
  return [...new Map(matches.map(({ supplier }) => [supplier.id, supplier])).values()];
}

function recordText(row) {
  return Object.entries(row).filter(([key, value]) => !['id', 'file', 'path', 'downloadUrl', 'format', 'operator', 'vin'].includes(key)
    && value !== null && value !== '').map(([key, value]) => {
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return (RECORD_LABELS[key] || key) + '：' + text;
  }).join('\n');
}
function explicitValues(value) {
  if (Array.isArray(value)) return value.flatMap(explicitValues);
  if (value && typeof value === 'object') return [value.supplierId, value.id, value.name, value.shortName, value.code].filter(Boolean);
  return value != null && value !== '' ? [value] : [];
}
function references(row) {
  const ids = new Set();
  for (const [key, value] of Object.entries(row)) {
    if (!RELATED_FIELDS.test(key)) continue;
    explicitValues(value).forEach((v) => {
      const parts = String(v).match(/#?[A-Z][A-Z\d_]*-[A-Z\d_-]+/gi);
      for (const part of parts || []) ids.add(codeKey(part));
    });
  }
  return ids;
}
function* platformRows(state) {
  for (const [collection, type] of Object.entries(BUSINESS)) {
    const rows = collection === 'qmsDocs' ? state.settings?.qmsDocs : state[collection];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      if (collection === 'qmsDocs' && ['manual', 'procedure'].includes(row.type)) continue;
      yield { collection, type, row };
    }
  }
}
function platformRecord(collection, type, row, attachment) {
  const id = clean(row.id);
  const supplier = row.supplierName || row.supplier;
  return {
    id, type, title: clean(row.title || row.name || row.topic || row.charName || row.type || id),
    supplier: typeof supplier === 'string' ? clean(supplier) : '',
    text: [recordText(row), attachment].filter(Boolean).join('\n'),
    date: clean(row.ts || row.createdAt || row.updatedAt, 50),
    file: collection === 'reports' ? clean(row.file, 240) : '',
  };
}
function collectPlatform(state, supplier, suppliers, reportText) {
  if (!supplier) {
    return Array.from(platformRows(state), ({ collection, type, row }) =>
      platformRecord(collection, type, row, collection === 'reports' ? reportText(row) : ''));
  }
  const exact = new Set(aliases(supplier));
  const distinct = aliases(supplier).filter((a) => a.length >= 2
    && !suppliers.some((other) => other.id !== supplier.id && aliases(other).some((b) => b.includes(a))));
  const hasName = (text) => {
    const normalized = normalize(text);
    return distinct.some((alias) => containsAlias(normalized, alias));
  };
  const allBatches = new Map();
  const mark = (batch, owner) => {
    const key = codeKey(batch);
    if (!key || !owner) return;
    if (!allBatches.has(key)) allBatches.set(key, new Set());
    allBatches.get(key).add(owner);
  };
  const supplierAliases = new Map();
  for (const entry of suppliers) {
    for (const alias of aliases(entry)) {
      if (!supplierAliases.has(alias)) supplierAliases.set(alias, new Set());
      supplierAliases.get(alias).add(entry.id);
    }
    for (const row of entry.incoming || []) mark(row.batch, entry.id);
  }
  for (const row of state.measurements || []) {
    const key = normalize(row.supplier || row.supplierId);
    if (!key) continue;
    const owners = supplierAliases.get(key);
    for (const owner of owners || [key]) mark(row.batch, owner);
  }

  const nodes = [];
  for (const { collection, type, row } of platformRows(state)) {
    const rawIds = explicitValues(row.supplierId);
    const explicit = rawIds.length ? rawIds
      : Object.entries(row).filter(([k]) => SUPPLIER_OBJECTS.test(k)).flatMap(([, v]) => explicitValues(v));
    const bySupplier = explicit.some((v) => {
      const key = normalize(v);
      return rawIds.length ? codeKey(key) === codeKey(supplier.id) : exact.has(key) && supplierAliases.get(key)?.size === 1;
    });
    if (explicit.length && !bySupplier) continue;
    const attachment = collection === 'reports' ? reportText(row) : '';
    const record = platformRecord(collection, type, row, attachment);
    const batch = allBatches.get(codeKey(row.batch || row.lot));
    const direct = bySupplier || (!explicit.length && hasName(record.id + '\n' + record.text));
    const isBatch = !!(batch && batch.size === 1 && batch.has(supplier.id));
    const refs = references(row);
    if (collection === 'reports' && attachment) {
      // 生成报告里包含业务编号，但不把同一份报表中的其他项目反向归到该供应商。
      for (const ref of attachment.match(/#(?:QI|QP)[-A-Z0-9]+/gi) || []) refs.add(codeKey(ref));
    }
    nodes.push({ record, id: record.id, collection, refs, matched: direct || isBatch });
  }
  const linked = new Set(nodes.filter((node) => node.matched && node.id).map((node) => codeKey(node.id)));
  // 问题、项目、研发记录可用正向编号互相定位；报表和审批单只作为被关联的证据。
  const upstream = new Set(['issues', 'projects', 'designIssues', 'trialRuns', 'relTests', 'dfmea']);
  for (;;) {
    let changed = false;
    for (const node of nodes) {
      if (!node.matched && (linked.has(codeKey(node.id)) || [...node.refs].some((id) => linked.has(id)))) {
        node.matched = true;
        changed = true;
      }
      if (node.matched && node.collection !== 'reports' && node.collection !== 'qmsDocs') {
        if (node.id && !linked.has(codeKey(node.id))) { linked.add(codeKey(node.id)); changed = true; }
        if (upstream.has(node.collection)) {
          for (const ref of node.refs) if (!linked.has(ref)) { linked.add(ref); changed = true; }
        }
      }
    }
    if (!changed) break;
  }
  return nodes.filter((node) => node.matched).map((node) => node.record);
}
function slices(text) {
  const value = clean(text, MAX_TEXT);
  if (!value) return [];
  const parts = [];
  for (let start = 0; start < value.length; start += 700) {
    parts.push(value.slice(start, start + 850));
  }
  return parts;
}
function chooseEvidence(records, question, max, { matchOnly = false } = {}) {
  if (!records.length) return [];
  const all = records.flatMap((r) => {
    const chunks = slices(r.text);
    const title = [r.title, r.folder, r.supplier, r.id].filter(Boolean).join(' ');
    return (chunks.length ? chunks : ['']).map((part) => ({ record: r, title, part }));
  });
  const index = buildIndex(all, [{ field: 'title', weight: 2 }, { field: 'part', weight: 1 }], { query: question });
  const best = search(index, question, all.length).map((item) => item.doc);
  const seen = new Set();
  const result = [];
  for (const chunk of (matchOnly ? best : best.concat(all))) {
    if (seen.has(chunk.record)) continue;
    seen.add(chunk.record);
    const { text, ...source } = chunk.record;
    result.push({ ...source, excerpt: chunk.part });
    if (result.length === max) break;
  }
  return result;
}
function reportReader(outputDir) {
  const cache = new Map();
  return (row) => {
    const name = row.file;
    if (!name || name !== path.basename(name) || path.extname(name).toLowerCase() !== '.docx') return '';
    try {
      const file = path.join(outputDir, name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > MAX_FILE) return '';
      const key = stat.mtimeMs + ':' + stat.size;
      if (cache.has(name) && cache.get(name).key === key) return cache.get(name).text;
      const text = clean(officeText(name, fs.readFileSync(file)), MAX_TEXT);
      if (cache.size >= 24) cache.delete(cache.keys().next().value);
      cache.set(name, { key, text });
      return text;
    } catch (_) { return ''; }
  };
}

module.exports = { MAX_FILE, extract, open, identify, collectPlatform, chooseEvidence, reportReader };

