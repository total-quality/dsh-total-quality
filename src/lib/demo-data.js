'use strict';

const { createHash } = require('node:crypto');
const { Store } = require('./store');
const { seed } = require('../data/seed');
const { seedSme } = require('../data/seed-sme');

const main = ['issues', 'projects', 'measurements', 'spcChars', 'knowledge', 'defects', 'qrqc', 'workflows', 'todos', 'benefits', 'members'];
const supplier = ['suppliers', 'scars'];
const rd = ['rdprojects', 'dfmea', 'trialRuns', 'designIssues', 'relTests'];
const rdProjectExamples = new Map([
  ['RDP-001', { name: '产品甲二代·轻量化外壳', number: 1 }],
  ['RDP-002', { name: '产品乙·带防错线束总成', number: 2 }],
  ['RDP-003', { name: '产品甲·快装卡扣改型', number: 3 }],
]);
const collections = [...main, ...supplier, ...rd];
const names = {
  issues: '质量问题', projects: '改进项目', measurements: 'SPC 测量', spcChars: 'SPC 特性',
  knowledge: '站内知识卡', defects: '视觉质检缺陷', qrqc: 'QRQC 会议', workflows: '审批',
  todos: '待办', benefits: '收益记录', members: '人员', suppliers: '供应商', scars: '供应商整改单',
  rdprojects: '研发项目', dfmea: 'DFMEA', trialRuns: '试产记录', designIssues: '设计问题', relTests: '可靠性试验',
  reports: '报表登记', chats: '聊天记录', pendingActions: '待确认操作', importBatches: '导入记录',
};
const normalizedId = (id) => String(id).replace(/^#/, '').toUpperCase();
const idTokens = (text) => text.match(/[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)+/g) || [];
const keyOf = (collection, row) => collection + '/' + row.id;
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fixture(scale, date, extras) {
  const sample = new Store();
  (scale === 'sme' ? seedSme : seed)(sample, date);
  if (extras) extras(sample, date);
  return sample.db;
}

function numberRdExamples(store, projectName, reserved = []) {
  const projects = store.col('rdprojects').all();
  const used = new Set([...reserved, ...projects.map(({ name }) => name)]);
  const records = store.db.meta.demoRecords || {};
  let next = rdProjectExamples.size;
  let changed = false;
  const numbered = projects.map((row) => {
    const example = rdProjectExamples.get(row.id);
    if (!example || row.name !== example.name) return row;
    let name = projectName(example.number);
    while (used.has(name)) name = projectName(++next);
    used.add(name);
    const updated = { ...row, name };
    const key = keyOf('rdprojects', row);
    if (records[key] === hash(row)) records[key] = hash(updated);
    changed = true;
    return updated;
  });
  if (changed) store.replace('rdprojects', numbered);
}

// Old seeders never wrote provenance. Require an exact match to the original content and seed time.
function legacyMatches(db, scale, extras) {
  const date = new Date(db.meta.createdAt);
  if (!Number.isFinite(+date) || !db.issues?.length) return {};
  const seeded = fixture(scale, date);
  const legacy = {};
  function compare(group, baseline) {
    for (const collection of group) {
      const expected = new Map(baseline[collection].map((row) => [row.id, hash(row)]));
      for (const row of db[collection]) {
        const digest = expected.get(row.id);
        if (digest && digest === hash(row)) legacy[keyOf(collection, row)] = digest;
      }
    }
  }
  compare(main, seeded);
  if (!db.issues.some((row) => legacy[keyOf('issues', row)])) return {};
  // The other two seeders ran immediately after the main seeder on a fresh database.
  for (const [group, time] of [
    [supplier, Date.parse(db.suppliers.find((row) => row.id === 'SUP-0001')?.createdAt)],
    [rd, Date.parse(db.rdprojects.find((row) => row.id === 'RDP-001')?.startAt) + 70 * 86400000],
  ]) {
    if (!(time >= +date && time <= +date + 15000)) continue;
    const baseline = fixture(scale, new Date(time), extras);
    if (group === rd) {
      // Store insert supplied these timestamps independently of the relative dates in the fixture.
      for (const collection of group) {
        const existing = new Map(db[collection].map((row) => [row.id, row]));
        for (const row of baseline[collection]) {
          const current = existing.get(row.id);
          const created = Date.parse(current?.createdAt);
          if (!current || current.updatedAt !== current.createdAt || !(created >= time && created <= time + 15000)) continue;
          row.createdAt = row.updatedAt = current.createdAt;
        }
      }
    }
    compare(group, baseline);
  }
  return legacy;
}

function referencesBlockedId(value, blocked) {
  if (typeof value === 'string') return idTokens(value).some((id) => blocked.has(normalizedId(id)));
  return !!value && typeof value === 'object' && Object.values(value).some((item) => referencesBlockedId(item, blocked));
}

function load(store, scale, extras, reusable = new Map()) {
  const sample = fixture(scale, new Date(), extras);
  const blocked = new Set();
  const additions = new Map();
  for (const collection of collections) {
    const existing = new Map(store.col(collection).all().map((row) => [normalizedId(row.id), row]));
    for (const row of sample[collection]) {
      const present = existing.get(normalizedId(row.id));
      if (!present) additions.set(keyOf(collection, row), { collection, row });
      else if (!reusable.has(keyOf(collection, present))) blocked.add(normalizedId(row.id));
    }
  }
  // A real or adopted record can occupy a sample ID. Omit dependent sample rows as well.
  let skipped = 0;
  while (blocked.size) {
    const before = skipped;
    for (const [key, { row }] of additions) {
      if (!referencesBlockedId(row, blocked)) continue;
      additions.delete(key);
      blocked.add(normalizedId(row.id));
      skipped++;
    }
    if (skipped === before) break;
  }

  const grouped = Map.groupBy(additions.values(), (item) => item.collection);
  const records = store.db.meta.demoRecords ||= {};
  const seeded = {};
  for (const [collection, entries] of grouped) {
    const rows = entries.map(({ row }) => row);
    store.replace(collection, store.col(collection).all().concat(rows));
    seeded[collection] = rows.length;
    for (const row of rows) records[keyOf(collection, row)] = hash(row);
  }
  return { seeded, skipped };
}

function preview(db, hasSupplierFiles, hasMemberAccount = () => false, hasProjectFiles = () => false) {
  const records = db.meta.demoRecords || {};
  const candidates = new Map();
  const byId = new Map();
  const aliases = new Map();
  const remove = {};
  const retained = {};
  function add(map, alias, candidate) {
    if (alias) map.set(alias, (map.get(alias) || []).concat(candidate));
  }
  for (const collection of collections) {
    for (const row of db[collection]) {
      const key = keyOf(collection, row);
      if (!Object.hasOwn(records, key)) continue;
      if (hash(row) !== records[key] || (collection === 'suppliers' && hasSupplierFiles(row.id)) ||
          (collection === 'members' && hasMemberAccount(row.id)) || (collection === 'rdprojects' && hasProjectFiles(row.id))) {
        retained[collection] = (retained[collection] || 0) + 1;
        continue;
      }
      const candidate = { key, collection, row };
      candidates.set(key, candidate);
      add(byId, normalizedId(row.id), candidate);
      if (collection === 'members' || collection === 'suppliers') {
        add(aliases, row.name, candidate);
        if (row.shortName !== row.name) add(aliases, row.shortName, candidate);
      }
    }
  }
  const keep = [];
  function protect(matches) {
    for (const candidate of matches || []) {
      if (!candidates.delete(candidate.key)) continue;
      retained[candidate.collection] = (retained[candidate.collection] || 0) + 1;
      keep.push(candidate.row);
    }
  }
  function references(value) {
    if (typeof value === 'string') {
      for (const id of idTokens(value)) protect(byId.get(normalizedId(id)));
      for (const [alias, matches] of aliases) if (value.includes(alias)) protect(matches);
    } else if (Array.isArray(value)) {
      for (const item of value) references(item);
    } else if (value && typeof value === 'object') {
      for (const [name, item] of Object.entries(value)) {
        references(name);
        references(item);
      }
    }
  }
  if (candidates.size) {
    for (const [collection, rows] of Object.entries(db)) {
      // Historical chat transcripts are immutable text, not live business dependencies.
      if (!Array.isArray(rows) || ['audit', 'auditArchive', 'chats'].includes(collection)) continue;
      for (const row of rows) if (!candidates.has(keyOf(collection, row))) references(row);
    }
    // The old default contact is label text. Real contacts are still checked.
    const { org, answerContinuations, ...settings } = db.settings;
    references(settings);
    if (org && org.contact !== '周建国 · 质量主管') references(org.contact);
    for (const row of keep) references(row);
  }
  const keys = [...candidates.keys()].sort();
  for (const { collection } of candidates.values()) remove[collection] = (remove[collection] || 0) + 1;
  return { remove, retained, token: hash(keys.map((key) => [key, records[key]])), candidates };
}

function remove(store, plan) {
  for (const collection of Object.keys(plan.remove)) {
    store.replace(collection, store.col(collection).all().filter((row) => !plan.candidates.has(keyOf(collection, row))));
  }
  for (const key of plan.candidates.keys()) delete store.db.meta.demoRecords[key];
  return plan.remove;
}

function prune(db) {
  const records = db.meta.demoRecords;
  if (!records) return;
  const existing = new Set(collections.flatMap((collection) => db[collection].map((row) => keyOf(collection, row))));
  for (const key of Object.keys(records)) if (!existing.has(key)) delete records[key];
}

module.exports = { names, rdProjectExamples, numberRdExamples, legacyMatches, load, preview, remove, prune };
