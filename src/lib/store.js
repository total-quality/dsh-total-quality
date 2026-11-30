'use strict';
/**
 * 数据持久层（零依赖）
 * ------------------------------------------------------------------
 * 单文件 JSON 库，原子写入（临时文件 + rename），支持集合级操作、
 * 人类可读的业务编号自增（QI-2026-0412 / QP-0377 / 8D 等）、
 * 变更订阅（供前端 SSE 推送实时刷新）。
 *
 * 用法：
 *   const store = require('./lib/store');
 *   await store.init('./data');
 *   store.col('issues').insert({...});
 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const UUID_PREFIX = { rdprojects: 'RDP', dfmea: 'DFM', trialRuns: 'TR', designIssues: 'DR', relTests: 'RT' };

/** 业务编号规则：集合 -> {prefix, key, width}
 *  注意：质量问题/改进项目/知识条目在业务上习惯写作 #QI-2026-0412、#QP-0377、#C-0231，
 *  这里把 '#' 作为编号的一部分统一存储，避免"新建的没有 #、初始数据有 #"的不一致。 */
const ID_RULES = {
  issues: { prefix: '#QI-', year: true, width: 4, counter: 'issue' },
  projects: { prefix: '#QP-', width: 4, counter: 'project' },
  qrqc: { prefix: 'QR-', year: true, width: 4, counter: 'qrqc' },
  workflows: { prefix: 'OA-', year: true, width: 5, counter: 'workflow' },
  todos: { prefix: 'TD-', width: 5, counter: 'todo' },
  benefits: { prefix: 'BN-', year: true, width: 4, counter: 'benefit' },
  reports: { prefix: 'RP-', year: true, width: 4, counter: 'report' },
  knowledge: { prefix: '#C-', width: 4, counter: 'knowledge' },
  chats: { prefix: 'CH-', width: 5, counter: 'chat' },
  audit: { prefix: 'AU-', width: 7, counter: 'audit' },
  measurements: { prefix: 'MS-', width: 8, counter: 'measurement' },
  spcChars: { prefix: 'CT-', width: 4, counter: 'spcChar' },
  members: { prefix: 'U-', width: 3, counter: 'member' },
  defects: { prefix: 'AQ-', width: 6, counter: 'defect' },
};

const DEFAULT_DB = {
  meta: { name: '质量平台', version: '2.0', createdAt: null, updatedAt: null },
  counters: {},
  settings: {},
  issues: [],
  projects: [],
  qrqc: [],
  workflows: [],
  todos: [],
  benefits: [],
  reports: [],
  knowledge: [],
  chats: [],
  audit: [],
  auditArchive: [],
  measurements: [],
  spcChars: [],
  members: [],
  defects: [],
  pendingActions: [],
  suppliers: [], scars: [], rdprojects: [], dfmea: [], trialRuns: [], designIssues: [], relTests: [], importBatches: [], intakePackets: [], importReceipts: [],
};

class Store {
  constructor() {
    this.db = JSON.parse(JSON.stringify(DEFAULT_DB));
    this.file = null;
    this._dirty = false;
    this._timer = null;
    this._listeners = new Set();
  }

  async init(dataDir, opts) {
    fs.mkdirSync(dataDir, { recursive: true });
    const scale = (opts && opts.scale) === 'sme' ? 'sme' : 'large';
    this.scale = scale;
    const suffix = scale === 'sme' ? '-sme' : '';
    this.dir = dataDir;
    this.file = path.join(dataDir, 'qip-db' + suffix + '.json');
    // 切版式时重新装载：先回到空状态，避免上一套数据残留
    this.db = JSON.parse(JSON.stringify(DEFAULT_DB));
    const sqliteFile = path.join(dataDir, 'qip' + suffix + '.db');
    this.persist?.close();
    this.persist = require('../../db.cjs').open(sqliteFile);
    if (!this.persist && fs.existsSync(sqliteFile)) throw new Error('当前 Node 无法打开已有 SQLite 数据库');
    const persisted = this.persist?.load();
    const previous = persisted || (fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : null);
    this.needsMigration = !!previous && !previous.meta?.initialization;
    if (previous) {
      if (typeof previous !== 'object' || Array.isArray(previous)) throw new Error('无法识别历史数据库格式');
      Object.assign(this.db, previous);
      this.db.meta.initialization ||= 'initialized';
    }
    this.db.meta.createdAt ||= new Date().toISOString();
    this._measurementDirty = !persisted || !!persisted.measurements?.length && !this.persist?.hasMeasurementRecords();
    this._committed = this.rollbackState();
    return this;
  }

  needsInitialization() { return !this.db.meta.initialization; }

  // ---------------- 基础读写 ----------------
  col(name) {
    if (!this.db[name]) this.db[name] = [];
    const self = this;
    return {
      all: () => self.db[name],
      get: (id) => self.resolve(name, id),
      find: (fn) => self.db[name].filter(fn),
      one: (fn) => self.db[name].find(fn) || null,
      insert: (doc) => self.insert(name, doc),
      insertMany: (docs) => docs.map((d) => self.insert(name, d, true)) && (self.touch(), docs),
      update: (id, patch) => self.update(name, id, patch),
      remove: (id) => self.remove(name, id),
      count: () => self.db[name].length,
      name,
    };
  }

  /** 宽松解析编号：'#QP-0377' 与 'QP-0377' 视为同一条，避免智能体传入的编号形式影响查找 */
  resolve(collection, id) {
    const arr = this.db[collection] || [];
    if (id === undefined || id === null) return null;
    const s = String(id).trim();
    let d = arr.find((x) => x.id === s);
    if (!d) d = arr.find((x) => x.id === s.replace(/^#/, ''));
    if (!d) d = arr.find((x) => x.id === '#' + s.replace(/^#/, ''));
    return d || null;
  }

  nextId(collection, extra) {
    if (UUID_PREFIX[collection]) return UUID_PREFIX[collection] + '-' + randomUUID();
    const rule = ID_RULES[collection];
    const now = new Date();
    const y = now.getFullYear();
    if (!rule) {
      this.db.counters['_seq_' + collection] = (this.db.counters['_seq_' + collection] || 0) + 1;
      this._dirty = true;
      return collection + '-' + this.db.counters['_seq_' + collection];
    }
    const key = rule.counter;
    this.db.counters[key] = (this.db.counters[key] || 0) + 1;
    let id = rule.prefix;
    if (rule.year) id += y + '-';
    id += String(this.db.counters[key]).padStart(rule.width, '0');
    this._dirty = true;
    if (extra && extra.forcePrefix) id = extra.forcePrefix + id.replace(/^[A-Z0-9]+-(\d{4}-)?/, '');
    return id;
  }

  insert(collection, doc, deferTouch) {
    if (!this.db[collection]) this.db[collection] = [];
    const d = Object.assign({}, doc);
    if (d.id && this.resolve(collection, d.id)) throw Object.assign(new Error('编号已存在：' + d.id), { status: 409 });
    if (!d.id) {
      do { d.id = this.nextId(collection, doc); } while (this.resolve(collection, d.id));
    }
    if (!d.createdAt) d.createdAt = new Date().toISOString();
    d.updatedAt = d.createdAt;
    this.beforeWrite(collection);
    this.db[collection].push(d);
    if (!deferTouch) this.touch();
    return d;
  }

  update(collection, id, patch) {
    const doc = this.resolve(collection, id);
    if (!doc) return null;
    this.beforeWrite(collection);
    Object.assign(doc, patch, { id: doc.id, updatedAt: new Date().toISOString() });
    this.touch();
    return doc;
  }

  patchNested(collection, id, pathStr, value) {
    const doc = this.col(collection).get(id);
    if (!doc) return null;
    this.beforeWrite(collection);
    const parts = pathStr.split('.');
    let cur = doc;
    for (let i = 0; i < parts.length - 1; i++) {
      if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
    doc.updatedAt = new Date().toISOString();
    this.touch();
    return doc;
  }

  remove(collection, id) {
    const arr = this.db[collection] || [];
    const doc = this.resolve(collection, id);
    if (!doc) return false;
    this.beforeWrite(collection);
    arr.splice(arr.indexOf(doc), 1);
    this.touch();
    return true;
  }

  getSetting(keyPath, fallback) {
    const parts = keyPath.split('.');
    let cur = this.db.settings || {};
    for (const p of parts) {
      if (cur === undefined || cur === null || typeof cur !== 'object') return fallback;
      cur = cur[p];
    }
    return cur === undefined ? fallback : cur;
  }

  setSetting(keyPath, value) {
    const parts = keyPath.split('.');
    if (!this.db.settings) this.db.settings = {};
    let cur = this.db.settings;
    for (let i = 0; i < parts.length - 1; i++) {
      if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
    this.touch();
    return value;
  }

  /** 全量替换某集合（用于导入/重置） */
  replace(collection, docs) {
    this.beforeWrite(collection);
    this.db[collection] = docs || [];
    this.touch();
    return this.db[collection].length;
  }

  // ---------------- 审计 ----------------
  audit(entry) {
    const rec = Object.assign(
      { id: this.nextId('audit'), ts: new Date().toISOString(), user: '当前用户' },
      entry
    );
    this.db.audit.push(rec);
    this.touch();
    return rec;
  }

  // ---------------- 持久化 ----------------
  touch() {
    this._dirty = true;
    if (this._transaction || this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.saveSync();
    }, 400);
    this._timer.unref?.();
  }

  archiveAudit() {
    const days = this.getSetting('auditRetentionDays', 365);
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const old = this.db.audit.filter((row) => row.ts && row.ts < cutoff);
    if (!old.length) return 0;
    this.transaction(() => {
      this.db.auditArchive = this.db.auditArchive.concat(old);
      this.db.audit = this.db.audit.filter((row) => !row.ts || row.ts >= cutoff);
    });
    return old.length;
  }

  rollbackState() {
    const { measurements, ...state } = this.db;
    return { ...structuredClone(state), measurements };
  }

  beforeWrite(collection) {
    if (collection !== 'measurements') return;
    if (this._rollback?.measurements === this.db.measurements) {
      this._rollback.measurements = structuredClone(this.db.measurements);
    }
    if (this._committed?.measurements === this.db.measurements) {
      this._committed.measurements = this._rollback?.measurements || structuredClone(this.db.measurements);
    }
    this._measurementDirty = true;
  }

  transaction(operation, { supplierBackup } = {}) {
    if (this._transaction) return operation();
    const before = this.rollbackState();
    const dirty = this._dirty;
    const measurementDirty = this._measurementDirty;
    this._rollback = before;
    this._transaction = true;
    const rollback = () => {
      this.db = before;
      this._dirty = dirty;
      this._measurementDirty = measurementDirty;
    };
    try {
      const result = operation();
      if (result && typeof result.then === 'function') throw new TypeError('数据库事务需要同步操作');
      if (result?.ok === false) rollback();
      else {
        this._transaction = false;
        this.saveSync(true, true, supplierBackup);
      }
      return result;
    } catch (error) {
      if (error.code !== 'QIP_STALE_WRITE') rollback();
      throw error;
    } finally {
      this._rollback = null;
      this._transaction = false;
    }
  }

  writeSnapshot() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  saveSync(force, propagateError = false, supplierBackup) {
    if (this._transaction || ((!this._dirty && !force) || !this.file)) return;
    const scanMeasurements = this._measurementDirty || this._committed?.measurements !== this.db.measurements;
    this.db.meta.updatedAt = new Date().toISOString();
    try {
      if (this.persist) this.persist.save(this.db, { scanMeasurements, supplierBackup });
      else this.writeSnapshot();
    } catch (error) {
      if (error.code === 'QIP_STALE_WRITE') {
        this.db = Object.assign(structuredClone(DEFAULT_DB), this.persist.load());
        this._committed = this.rollbackState();
      } else if (this._committed) {
        const { measurements, ...state } = this._committed;
        this.db = { ...structuredClone(state), measurements };
      }
      this._measurementDirty = false;
      this._dirty = false;
      console.error('[store] 数据提交失败：' + error.message);
      if (propagateError) throw error;
      return;
    }
    this._committed = this.rollbackState();
    this._measurementDirty = false;
    this._dirty = false;
    if (this.persist) this._snapshotPending = true;
    this.emit();
  }

  snapshot() {
    if (!this.persist || !this._snapshotPending || this._dirty) return;
    try {
      this.writeSnapshot();
      this._snapshotPending = false;
      this.snapshotError = null;
    } catch (error) {
      this.snapshotError = error.message;
      console.error('[store] 快照写入失败：' + error.message);
    }
  }

  // ---------------- 变更订阅 ----------------
  on(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }
  emit() { for (const fn of this._listeners) { try { fn(); } catch (_) {} } }
}

module.exports = new Store();
module.exports.Store = Store;
module.exports.ID_RULES = ID_RULES;

