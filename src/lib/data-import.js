'use strict';

const { createHash } = require('node:crypto');
const office = require('./office');
const store = require('./store');

const aliases = {
    measurements: {
      charId: ['特性编号', '特性', 'charid', 'char_id', '特性代码'], charName: ['特性名称', '名称', 'charname'],
      model: ['产品', 'model', '产品'], workshop: ['车间', 'workshop'], station: ['工位', 'station', '工序'],
      ts: ['时间', '日期', '测量时间', 'ts', 'datetime', 'time'], value: ['测量值', '值', 'value', '实测值', '数据'],
      unit: ['单位', 'unit'], shift: ['班次', 'shift'], batch: ['批次', 'batch', '批号'], supplier: ['供应商', 'supplier'],
      operator: ['操作者', '操作员', 'operator', '检验员'], vin: ['VIN', 'vin', '车架号'], subgroup: ['子组', 'subgroup'],
      sourceMeasurementId: ['来源测量编号','测量记录编号','measurementid','measurement_id'],
      sourceSystem: ['来源系统','sourcesystem','source_system'],
    },
    issues: {
      title: ['问题描述', '问题', '标题', 'title'], description: ['详细描述', '描述', 'description'],
      model: ['产品', 'model'], workshop: ['车间', 'workshop'], station: ['工位', 'station'],
      source: ['来源', 'source'], severity: ['等级', 'severity', '级别'], owner: ['责任人', 'owner'],
      status: ['状态', 'status'], createdAt: ['登记时间', '提交时间', '上报时间', '时间', 'createdat'],
      batch: ['批次', '批次号', '批号', 'batch'], externalIssueNumber: ['事项编号', '问题编号', '编号', 'issueid'],
      occurredAt: ['发生日期', '发生时间', 'occurredat'],
    },
    defects: {
      type: ['缺陷类型', '类型', 'type'], workshop: ['车间', 'workshop'], station: ['工位', 'station'],
      model: ['产品', 'model'], confidence: ['置信度', 'confidence'], severity: ['等级', 'severity'],
      batch: ['批次', 'batch'], ts: ['时间', 'ts'],
      sourceRecordId: ['来源缺陷编号','sourceRecordId'], sourceSystem:['来源系统','sourceSystem'],
    },
  };

const required = { measurements: ['charId', 'ts', 'value'], issues: ['title'], defects: ['type'] };
const normalize = (name) => String(name ?? '').trim().toLowerCase();
const sourceKey = row => JSON.stringify([row.charId,normalize(row.sourceSystem),String(row.sourceMeasurementId || '').trim()]);
const measurementKey = row => JSON.stringify([row.charId,parseDate(row.ts) || row.ts,Number(row.value),
  ...['batch','subgroup','shift','operator','vin'].map(field=>normalize(row[field]))]);

function parseDate(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  const text = String(value).trim().replace(/\//g, '-');
  const parts = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text);
  if (!parts) return null;
  const [, year, month, day, h = '0', m = '00', sec = '00', ms = '', zone = '+08:00'] = parts;
  const pad = (n) => n.padStart(2, '0');
  const date = year + '-' + pad(month) + '-' + pad(day);
  const calendar = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== date ||
      Number(h) > 23 || Number(m) > 59 || Number(sec) > 59) return null;
  const instant = new Date(date + 'T' + pad(h) + ':' + m + ':' + sec + ms + zone);
  return Number.isFinite(instant.getTime()) ? instant.toISOString() : null;
}
function parseSheets(filename, bytes) {
  if (/\.xlsx$/i.test(filename)) return office.xlsxRead(bytes).sheets;
  if (/\.csv$/i.test(filename)) return [{ name: 'CSV', rows: office.csvRead(bytes) }];
  throw Object.assign(new Error('仅支持 .xlsx 与 .csv'), { status: 400 });
}

function selectColumns(header, target, mapping) {
  const used = new Set(), cols = {}, errors = [];
  for (const [field, names] of Object.entries(aliases[target])) {
    const configured = mapping?.[field];
    let matches;
    if (configured !== undefined && Number.isInteger(configured)) matches = configured >= 0 && configured < header.length ? [configured] : [];
    else {
      const candidates = Array.isArray(configured) ? configured : typeof configured === 'string' ? [configured] : names;
      const labels = new Set(candidates.map(normalize));
      matches = header.flatMap((name, index) => labels.has(normalize(name)) ? [index] : []);
    }
    if (matches.length > 1) errors.push('「' + names[0] + '」匹配到多列，请指定一列');
    if (matches.length !== 1) continue;
    if (used.has(matches[0])) errors.push('「' + header[matches[0]] + '」被同时映射到多个字段');
    else { used.add(matches[0]); cols[field] = matches[0]; }
  }
  for (const field of required[target]) {
    if (cols[field] === undefined) errors.push('缺少列「' + aliases[target][field][0] + '」');
  }
  return { cols, errors };
}

function prepare(filename, bytes, options) {
  const { target = 'measurements', mapping, sheet, bindings = {}, employee } = options;
  if (!Object.hasOwn(aliases, target)) throw Object.assign(new Error('不支持该导入数据集'), { status: 400 });
  const sheets = parseSheets(filename, bytes);
  const candidates = sheets.map((item) => selectColumns(item.rows[0] || [], target, mapping));
  const best = candidates.findIndex((candidate) => !candidate.errors.length);
  const index = sheet === undefined ? Math.max(0, best) : Number(sheet);
  if (!Number.isInteger(index) || !sheets[index]) throw Object.assign(new Error('工作表不存在'), { status: 400 });
  const chosen = sheets[index];
  const header = (chosen.rows[0] || []).map((name) => String(name ?? '').trim());
  const { cols, errors: mappingErrors } = candidates[index];
  const chars = new Map(store.col('spcChars').all().filter((ch) => !employee || employee.charAllowed(ch)).map((ch) => [ch.id, ch]));
  const source = createHash('sha256').update(bytes).digest('hex');
  const batches = new Set(store.col('importBatches').find((batch) => batch.source === source && batch.sheet === index && batch.target === target)
    .map((batch) => batch.id));
  const saved = new Set(batches.size ? store.col(target).find((row) => batches.has(row.importBatchId)).map((row) => row.importRow) : []);
  let rows = [];
  const errors = [], problems = [], unknown = new Map();
  let skipped = 0, duplicates = 0, rejected = 0, pending = 0, possibleDuplicates = 0;
  if (!mappingErrors.length) for (const [i, row] of chosen.rows.entries()) {
    if (i === 0) continue;
    const line = i + 1;
    if (row.every((value) => !String(value ?? '').trim())) { skipped++; continue; }
    if (saved.has(line)) { duplicates++; continue; }
    try {
      const record = { source: '导入' };
      for (const [field, idx] of Object.entries(cols)) {
        const raw = row[idx];
        const text = String(raw ?? '').trim();
        if (!text) continue;
        if (['value', 'confidence'].includes(field)) {
          if (!Number.isFinite(Number(text))) throw new Error('「' + aliases[target][field][0] + '」必须是有限数字');
          record[field] = Number(text);
        } else if (['ts', 'createdAt', 'occurredAt'].includes(field)) {
          const date = parseDate(raw);
          if (!date) throw new Error('「' + aliases[target][field][0] + '」日期无效');
          record[field] = date;
        } else record[field] = text;
      }
      const missing = required[target].find((field) => record[field] === undefined);
      if (missing) throw new Error('缺少「' + aliases[target][missing][0] + '」');
      const inputWorkshop = record.workshop;
      let feature;
      if (target === 'measurements') {
        const sourceId = record.charId;
        const ch = chars.get(Object.hasOwn(bindings, sourceId) ? bindings[sourceId] : sourceId);
        if (!ch) {
          unknown.set(sourceId, (unknown.get(sourceId) || 0) + 1);
          pending++;
          problems.push({line,reason:'特性编号待绑定'});
          continue;
        }
        feature = ch;
        Object.assign(record, { charId: ch.id, charName: ch.name, model: ch.model || record.model,
          workshop: ch.workshop || record.workshop, station: ch.station || record.station, unit: ch.unit || record.unit });
      }
      rows.push({ line, record: employee ? employee.row(target, record, feature, inputWorkshop) : record });
    } catch (error) {
      rejected++;
      problems.push({line,reason:error.message});
      if (errors.length < 200) errors.push('第 ' + line + ' 行 ' + error.message);
    }
  }
  if (target === 'measurements' && rows.length) {
    const ids = new Set(), previous = new Map();
    const selectedChars = new Set(rows.map(({record})=>record.charId));
    for (const row of store.col('measurements').find(row=>selectedChars.has(row.charId) && !batches.has(row.importBatchId))) {
      if (row.sourceMeasurementId) ids.add(sourceKey(row));
      const key = measurementKey(row);
      previous.set(key,(previous.get(key)||0)+1);
    }
    rows = rows.filter(({record})=>{
      if (record.sourceMeasurementId) {
        const id = sourceKey(record);
        if (ids.has(id)) { duplicates++; return false; }
        ids.add(id);
        return true;
      }
      const key = measurementKey(record), count = previous.get(key)||0;
      if (!count) return true;
      previous.set(key,count-1);
      possibleDuplicates++;
      return options.keepPossibleDuplicates === true;
    });
  }
  if (target === 'defects' && rows.some(({record})=>record.sourceRecordId)) {
    const keyOf = (row) => JSON.stringify([normalize(row.sourceSystem),row.sourceRecordId]);
    const ids = new Set(store.col('defects').find(row=>row.sourceRecordId).map(keyOf));
    rows = rows.filter(({record})=>{
      if (!record.sourceRecordId) return true;
      const key=keyOf(record);
      if (ids.has(key)) { duplicates++; return false; }
      ids.add(key);
      return true;
    });
  }
  const previewId = createHash('sha256').update(JSON.stringify([source,target,index,cols,bindings,rows,duplicates,possibleDuplicates,employee?.key,employee?.workshop])).digest('hex');
  return {
    rows, source, index, target, previewId, rawRows:chosen.rows, problems,
    summary: { target, previewId, sheet: index, header, sheets: sheets.map((item, id) => ({ id, name: item.name, rows: Math.max(0, item.rows.length - 1) })),
      detectedColumns: Object.keys(cols), mapping: cols, fields: Object.entries(aliases[target]).map(([key, names]) => ({ key, label: names[0] })),
      mappingErrors, errors, problems:problems.slice(0,200), skipped, duplicates, possibleDuplicates, rejected, pending, accepted: rows.length,
      unknown: [...unknown].map(([id, count]) => ({ id, count })), chars: [...chars.values()].map(({ id, name }) => ({ id, name })),
      preview: chosen.rows.slice(0, 6), timezone: '无时区的日期时间按 UTC+08:00 解析',
    },
  };
}

function fields(target) {
  if (!Object.hasOwn(aliases, target)) throw Object.assign(Error('不支持该导入数据集'),{status:400});
  return Object.entries(aliases[target]).map(([key,names])=>({key, label:names[0], required:required[target].includes(key)}));
}

function fromRecords(target, rows) {
  const columns = fields(target);
  if (!Array.isArray(rows) || !rows.length || rows.length > 1000) {
    throw Object.assign(Error('每次请提交 1–1000 条记录'),{status:400});
  }
  const allowed = new Set(columns.map(({key})=>key));
  const values = rows.map((row,index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some((key)=>!allowed.has(key))) {
      throw Object.assign(Error('第 ' + (index+1) + ' 条记录存在不支持的字段'),{status:400});
    }
    return columns.map(({key}) => {
      const value = row[key];
      if (value == null) return '';
      if (!['string','number'].includes(typeof value) || String(value).length > 4000) {
        throw Object.assign(Error('第 ' + (index+1) + ' 条记录的 ' + key + ' 字段无效'),{status:400});
      }
      return value;
    });
  });
  return office.csvWrite([columns.map(({label})=>label),...values]);
}

const measurementFields = fields('measurements').map(({label})=>label);
module.exports = { prepare, fields, fromRecords, measurementFields, parseDate };
