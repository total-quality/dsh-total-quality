'use strict';
/**
 * SQLite 持久层（node:sqlite 内置驱动，零第三方依赖）
 * ------------------------------------------------------------------
 * 所有业务数据写入 SQLite 数据库（权威存储）；同时由 store.js 留一份 JSON 快照便于备份/核对。
 *
 * 表结构（关系表 + JSON 文档表混用，兼顾"真数据库"与"字段灵活"）：
 *   meta(key, value)                平台元信息 / 计数器 / 设置（JSON 文本）
 *   records(collection, ordinal, id, payload, created_at, updated_at)  业务集合逐条
 *   measurements(...)               测量值展开成真列，可直接 SQL 统计
 *   audit_log(...)                  审计留痕
 *   reports(...)                    生成的报告文件登记
 *
 * 数据库路径：<DATA_DIR>/qip-real-workbench.db（默认 DSH_HOME/qip-real-workbench/data/qip-real-workbench.db，可用 QIP_WORKBENCH_DATA_DIR 覆盖）
 */
const fs = require('fs');
const path = require('path');

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (err) {
  DatabaseSync = null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  path  TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
  collection TEXT NOT NULL,
  ordinal    INTEGER NOT NULL DEFAULT 0,
  id         TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at TEXT,
  updated_at TEXT,
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS idx_records_collection ON records(collection, ordinal);
CREATE TABLE IF NOT EXISTS measurements (
  id         TEXT PRIMARY KEY,
  char_id    TEXT,
  char_name  TEXT,
  model      TEXT,
  workshop   TEXT,
  station    TEXT,
  ts         TEXT,
  value      REAL,
  usl        REAL,
  lsl        REAL,
  unit       TEXT,
  shift      TEXT,
  batch      TEXT,
  supplier   TEXT,
  operator   TEXT,
  vin        TEXT,
  source     TEXT
);
CREATE INDEX IF NOT EXISTS idx_measurements_char_ts ON measurements(char_id, ts);
CREATE TABLE IF NOT EXISTS audit_log (
  id             TEXT PRIMARY KEY,
  ts             TEXT,
  user           TEXT,
  plugin         TEXT,
  action         TEXT,
  params         TEXT,
  result_summary TEXT,
  purpose        TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);
CREATE TABLE IF NOT EXISTS reports (
  id         TEXT PRIMARY KEY,
  type       TEXT,
  title      TEXT,
  period     TEXT,
  file       TEXT,
  created_at TEXT
);
`;

const SKIP = new Set(['meta', 'counters', 'settings', 'pendingActionsUnused']);

function flatten(obj, prefix, out) {
  for (const key of Object.keys(obj || {})) {
    const value = obj[key];
    const full = prefix ? prefix + '.' + key : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) flatten(value, full, out);
    else out[full] = value;
  }
  return out;
}

function unflatten(flat) {
  const root = {};
  for (const [full, value] of Object.entries(flat || {})) {
    const parts = full.split('.');
    if (parts.some((part) => ['__proto__','constructor','prototype'].includes(part))) continue;
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
  }
  return root;
}

function open(file) {
  if (!DatabaseSync) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec(SCHEMA);

  const st = {
    metaSet: db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)'),
    metaGet: db.prepare('SELECT value FROM meta WHERE key = ?'),
    recDel: db.prepare('DELETE FROM records WHERE collection = ? AND id = ?'),
    recUpdate: db.prepare('UPDATE records SET ordinal = ?, payload = ?, created_at = ?, updated_at = ? WHERE collection = ? AND id = ?'),
    recIns: db.prepare('INSERT INTO records(collection, ordinal, id, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
    recAll: db.prepare('SELECT collection, id, ordinal, payload FROM records ORDER BY collection, ordinal'),
    setDel: db.prepare('DELETE FROM settings WHERE path=?'),
    setIns: db.prepare('INSERT OR REPLACE INTO settings(path, value) VALUES (?, ?)'),
    setAll: db.prepare('SELECT path, value FROM settings'),
    meaDel: db.prepare('DELETE FROM measurements WHERE id = ?'),
    meaIns: db.prepare(`INSERT INTO measurements
      (id, char_id, char_name, model, workshop, station, ts, value, usl, lsl, unit, shift, batch, supplier, operator, vin, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    audDel: db.prepare('DELETE FROM audit_log WHERE id = ?'),
    audIns: db.prepare(`INSERT INTO audit_log
      (id, ts, user, plugin, action, params, result_summary, purpose) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    repDel: db.prepare('DELETE FROM reports WHERE id = ?'),
    repIns: db.prepare('INSERT INTO reports(id, type, title, period, file, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
  };
  function readRecords() {
    const collections = new Map();
    for (const row of st.recAll.iterate()) {
      if (!collections.has(row.collection)) collections.set(row.collection, new Map());
      collections.get(row.collection).set(row.id, row);
    }
    return collections;
  }
  const readSettings = () => new Map(st.setAll.all().map(({ path, value }) => [path, value]));
  const databaseVersion = db.prepare('PRAGMA data_version');
  let version = databaseVersion.get().data_version;
  let recordCache = readRecords();
  let settingCache = readSettings();
  const mirrorDeletes = { measurements: st.meaDel, audit: st.audDel, reports: st.repDel };
  const supplierColumns = {
    sqm_folders: 'id,supplierId,parentId,name,nameKey',
    sqm_documents: 'id,supplierId,folderId,name,size,hash,text,description,indexStatus,createdAt,bytes',
  };
  const adapter = {
    connection: db,
    snapshotSupplier(file) {
      db.prepare('ATTACH DATABASE ? AS snapshot').run(file);
      try {
        db.exec('BEGIN');
        for (const [table, columns] of Object.entries(supplierColumns)) {
          db.exec(`CREATE TABLE snapshot.${table} AS SELECT ${columns} FROM main.${table}`);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      } finally { db.exec('DETACH DATABASE snapshot'); }
    },
    engine: 'sqlite',
    file,
    load() {
      recordCache = readRecords();
      settingCache = readSettings();
      version = databaseVersion.get().data_version;
      const n = db.prepare('SELECT COUNT(*) AS c FROM records').get();
      const hasMeta = st.metaGet.get('state');
      if ((!n || Number(n.c) === 0) && !hasMeta &&
          !db.prepare('SELECT EXISTS(SELECT 1 FROM measurements) OR EXISTS(SELECT 1 FROM settings) AS present').get().present) return null;
      const settingsEncoding = st.metaGet.get('settingsEncoding')?.value;
      const state = { meta: {}, counters: {}, settings: {} };
      const legacyStrings = /^(?:org\.(?:company|companyName|name|department|dept|code)|naming\.(?:company|department)|(?:plugins\.[^.]+|llm)\.(?:apiKey|name|mode|baseUrl|model|provider|reasonerModel|desc))$/;
      for (const row of st.setAll.all()) {
        const parts = String(row.path).split('.');
        if (parts.some((part) => ['__proto__','constructor','prototype'].includes(part))) continue;
        let cur = state.settings;
        for (let i = 0; i < parts.length - 1; i++) {
          if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
          cur = cur[parts[i]];
        }
        let value = row.value;
        if (settingsEncoding === 'json-v1' || !legacyStrings.test(row.path)) {
          try { value = JSON.parse(row.value); } catch (_) { /* 旧版普通字符串 */ }
        }
        cur[parts[parts.length - 1]] = value;
      }
      const metaRow = hasMeta ? hasMeta.value : null;
      if (metaRow) {
        try {
          const parsed = JSON.parse(metaRow);
          state.meta = parsed.meta || {};
          state.counters = parsed.counters || {};
        } catch (_) { /* 忽略 */ }
      }
      for (const row of st.recAll.all()) {
        const collection = String(row.collection);
        if (!Array.isArray(state[collection])) state[collection] = [];
        try {
          state[collection].push(JSON.parse(row.payload));
        } catch (error) { throw new Error('无法读取 SQLite 记录 ' + row.collection + '/' + row.id, { cause: error }); }
      }
      if (!state.measurements) {
        state.measurements = db.prepare('SELECT * FROM measurements ORDER BY ts, id').all().map((row) => ({
          id: row.id, charId: row.char_id, charName: row.char_name, model: row.model, workshop: row.workshop,
          station: row.station, ts: row.ts, value: row.value, unit: row.unit, shift: row.shift,
          batch: row.batch, supplier: row.supplier, operator: row.operator, vin: row.vin, source: row.source,
        }));
      }
      return state;
    },
    hasMeasurementRecords: () => recordCache.has('measurements'),
    save(state, { scanMeasurements = true, supplierBackup } = {}) {
      const now = new Date().toISOString();
      const chars = {};
      for (const ch of state.spcChars || []) chars[ch.id] = ch;
      const flatSettings = flatten(state.settings || {}, '', {});
      if (supplierBackup) db.prepare('ATTACH DATABASE ? AS restore_source').run(supplierBackup);
      try {
        db.exec('BEGIN IMMEDIATE');
        if (databaseVersion.get().data_version !== version) {
          throw Object.assign(new Error('数据库刚由另一进程更新，请重试'), { status: 409, code: 'QIP_STALE_WRITE' });
        }
        st.metaSet.run('state', JSON.stringify({ meta: state.meta || {}, counters: state.counters || {} }));
        st.metaSet.run('updatedAt', now);
        st.metaSet.run('engine', 'sqlite (' + (db.prepare('SELECT sqlite_version() AS v').get().v || '') + ')');
        st.metaSet.run('settingsEncoding', 'json-v1');
        const settings = new Map();
        for (const [key, value] of Object.entries(flatSettings)) {
          if (value === undefined) continue;
          const payload = JSON.stringify(value);
          settings.set(key, payload);
          if (settingCache.get(key) !== payload) st.setIns.run(key, payload);
        }
        for (const key of settingCache.keys()) if (!settings.has(key)) st.setDel.run(key);
        const records = new Map(recordCache);
        const collections = new Set([...Object.keys(state), ...recordCache.keys()]);
        const mirrorChanged = { measurements: [], audit: [], reports: [] };
        let characteristicsChanged = false;
        for (const collection of collections) {
          if (SKIP.has(collection) || (collection === 'measurements' && !scanMeasurements)) continue;
          const rows = Array.isArray(state[collection]) ? state[collection] : [];
          const prior = recordCache.get(collection) || new Map();
          const written = new Map();
          for (let ordinal = 0; ordinal < rows.length; ordinal++) {
            const doc = rows[ordinal];
            if (!doc || typeof doc !== 'object') continue;
            const id = String(doc.id === undefined ? collection + '-' + ordinal : doc.id);
            if (written.has(id)) throw new Error('重复的记录编号：' + collection + '/' + id);
            const payload = JSON.stringify(doc);
            const old = prior.get(id);
            written.set(id, { ordinal, payload });
            const columns = [ordinal, payload, doc.createdAt || null, doc.updatedAt || null];
            if (!old) st.recIns.run(collection, ordinal, id, payload, doc.createdAt || null, doc.updatedAt || null);
            else if (old.ordinal !== ordinal || old.payload !== payload) st.recUpdate.run(...columns, collection, id);
            if (old?.payload === payload) continue;
            if (collection === 'spcChars') characteristicsChanged = true;
            if (Object.hasOwn(mirrorChanged, collection)) mirrorChanged[collection].push(doc);
          }
          for (const id of prior.keys()) {
            if (written.has(id)) continue;
            st.recDel.run(collection, id);
            mirrorDeletes[collection]?.run(id);
            if (collection === 'spcChars') characteristicsChanged = true;
          }
          records.set(collection, written);
        }
        for (const m of characteristicsChanged ? (state.measurements || []) : mirrorChanged.measurements) {
          const ch = chars[m.charId] || {};
          st.meaDel.run(String(m.id || ''));
          st.meaIns.run(
            String(m.id || ''), m.charId || null, m.charName || ch.name || null, m.model || ch.model || null,
            m.workshop || ch.workshop || null, m.station || ch.station || null, m.ts || null,
            m.value !== null && m.value !== '' && Number.isFinite(Number(m.value)) ? Number(m.value) : null,
            ch.usl == null ? null : Number(ch.usl), ch.lsl == null ? null : Number(ch.lsl),
            m.unit || ch.unit || null, m.shift || null, m.batch || null, m.supplier || null,
            m.operator || null, m.vin || null, m.source || null,
          );
        }
        for (const a of mirrorChanged.audit) {
          st.audDel.run(String(a.id || ''));
          st.audIns.run(String(a.id || ''), a.ts || null, a.user || null, a.plugin || null, a.action || null,
            JSON.stringify(a.params === undefined ? null : a.params), a.resultSummary || null, a.purpose || null);
        }
        for (const r of mirrorChanged.reports) {
          st.repDel.run(String(r.id || ''));
          st.repIns.run(String(r.id || ''), r.type || null, r.title || null, r.period || null,
            r.file || r.path || null, r.createdAt || null);
        }
        if (supplierBackup) {
          for (const [table, columns] of Object.entries(supplierColumns)) {
            db.exec(`DELETE FROM main.${table}; INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM restore_source.${table}`);
          }
        }
        db.exec('COMMIT');
        recordCache = records;
        settingCache = settings;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
        throw err;
      } finally { if (supplierBackup) db.exec('DETACH DATABASE restore_source'); }
      return true;
    },
    info() {
      const count = (table) => {
        try { return Number(db.prepare('SELECT COUNT(*) AS c FROM ' + table).get().c); } catch (_) { return 0; }
      };
      let size = 0;
      try { size = fs.statSync(file).size; } catch (_) { /* ignore */ }
      const updatedAt = st.metaGet.get('updatedAt');
      return {
        engine: 'sqlite',
        path: file,
        sizeBytes: size,
        sqliteVersion: (db.prepare('SELECT sqlite_version() AS v').get() || {}).v || '',
        updatedAt: updatedAt ? updatedAt.value : null,
        tables: {
          records: count('records'),
          measurements: count('measurements'),
          audit_log: count('audit_log'),
          reports: count('reports'),
          settings: count('settings'),
        },
      };
    },
    /** 只读 SQL（供自检/运维核对），仅允许 SELECT */
    query(sql, params) {
      const text = String(sql || '').trim();
      if (!/^select\b/i.test(text)) throw new Error('只允许 SELECT 查询');
      return db.prepare(text).all(...(params || []));
    },
    close() { try { db.close(); } catch (_) { /* ignore */ } },
  };
  return adapter;
}

module.exports = { open, DatabaseSync };
