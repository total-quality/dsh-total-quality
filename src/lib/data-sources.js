'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const dataImport = require('./data-import');

const pageSize = 200;
const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };
const label = (value,max) => typeof value==='string' ? value.trim().slice(0,max) : '';
const quoted = (name) => '"' + name.replace(/"/g,'""') + '"';

function config(input, previous, workshops, protectedDirs) {
  const name=label(input.name,100), workshop=label(input.workshop,80), target=input.target, kind=input.kind;
  if (!name || !workshops.includes(workshop) || !['http','sqlite'].includes(kind)) fail('请填写名称、车间及数据源类型');
  const fields=dataImport.fields(target);
  const cursorField=label(input.cursorField,128);
  if (!cursorField) fail('请填写单调递增的整数游标列');
  const mapping={};
  for (const {key,required} of fields) {
    const field=label(input.mapping?.[key],128);
    if (required && !field) fail('请配置必需字段 '+key+' 的映射');
    if (field) mapping[key]=field;
  }
  const minutes=Number(input.minutes);
  if (!Number.isInteger(minutes)||minutes<1||minutes>1440) fail('同步间隔须为 1 至 1,440 分钟');
  const settings={name,workshop,target,kind,mapping,cursorField,minutes,enabled:input.enabled===true};
  if (kind==='http') {
    let address;
    try { address=new URL(String(input.endpoint||'')); } catch { fail('请输入完整的 HTTP JSON 接口地址'); }
    const local=['localhost','127.0.0.1','[::1]'].includes(address.hostname);
    if (!(address.protocol==='https:' || local && address.protocol==='http:') || address.username || address.password || address.hash) {
      fail('远程接口需使用 HTTPS，鉴权请填写在独立字段');
    }
    if (/\/qip-real(?:-workbench)?\/api(?:\/|$)/.test(address.pathname)) fail('同步源须指向外部业务系统');
    settings.endpoint=address.href;
  } else {
    const filename=label(input.filename,512), table=label(input.table,128);
    if (!path.isAbsolute(filename) || !table) fail('请填写本机或服务器上的 SQLite 绝对路径及表名');
    if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) fail('找不到 SQLite 文件');
    settings.filename=fs.realpathSync(filename);
    const normalize=(value)=>process.platform==='win32'?value.toLowerCase():value;
    if (protectedDirs.some(dir=>normalize(settings.filename).startsWith(normalize(path.resolve(dir)+path.sep)))) {
      fail('请使用外部业务数据库文件');
    }
    settings.table=table;
  }
  const changes=previous && ['kind','workshop','target','cursorField','endpoint','filename','table','mapping'].some(key=>
    JSON.stringify(previous[key])!==JSON.stringify(settings[key]));
  return {...settings,cursor:changes?0:previous?.cursor || 0,revision:(previous?.revision||0)+1};
}

function readSqlite(source,limit) {
  const db=new DatabaseSync(source.filename,{readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=1500');
    const table=db.prepare("SELECT name FROM sqlite_schema WHERE name=? AND type='table' AND name NOT LIKE 'sqlite_%'").get(source.table);
    if (!table) fail('找不到配置的业务表',422);
    const known=new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(source.table).map(col=>col.name));
    const fields=[...new Set([source.cursorField,...Object.values(source.mapping)])];
    if (fields.some(field=>!known.has(field))) fail('数据库缺少配置中的列，请核对映射',422);
    const key=quoted(source.cursorField);
    return db.prepare('SELECT '+fields.map(quoted).join(',')+' FROM '+quoted(source.table)+
      ' WHERE '+key+'>? ORDER BY '+key+' ASC LIMIT ?').all(source.cursor,limit);
  } finally { db.close(); }
}

async function readHttp(source,secret,limit,signal) {
  const address=new URL(source.endpoint);
  address.searchParams.set('after',source.cursor);
  address.searchParams.set('limit',limit);
  const headers={Accept:'application/json'};
  if (secret) headers.Authorization='Bearer '+secret;
  let res;
  try { res=await fetch(address,{headers,redirect:'error',signal}); }
  catch { fail('无法连接数据源，请核对地址、TLS 和服务状态',502); }
  if (!res.ok) fail('数据源返回 HTTP '+res.status,502);
  const reader=res.body.getReader(), chunks=[];
  let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>4*1024*1024) fail('数据源响应超过 4 MB，请缩小单页内容',422);
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
  let json;
  try { json=JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail('数据源应返回 JSON 数组或包含 rows 的对象',422); }
  return Array.isArray(json) ? json : json?.rows;
}

async function read(source,secret,signal) {
  const raw=source.kind==='sqlite' ? readSqlite(source,pageSize+1) : await readHttp(source,secret,pageSize,signal);
  if (!Array.isArray(raw) || raw.length>pageSize+(source.kind==='sqlite'?1:0)) fail('检查数据源 JSON 结构与 limit 参数',422);
  let cursor=source.cursor;
  const rows=[];
  for (const sourceRow of raw) {
    if (!sourceRow || typeof sourceRow!=='object' || Array.isArray(sourceRow)) fail('数据源返回了无效行',422);
    const key=Object.hasOwn(sourceRow,source.cursorField) ? sourceRow[source.cursorField] : undefined;
    const number=typeof key==='number'||typeof key==='string' && /^\d+$/.test(key) ? Number(key) : NaN;
    if (!Number.isSafeInteger(number) || number<=cursor) fail('游标必须为严格递增且唯一的整数',422);
    cursor=number;
    const record=Object.fromEntries(Object.entries(source.mapping).map(([field,column])=>[field,
      Object.hasOwn(sourceRow,column)?sourceRow[column]:undefined]));
    if (!record.workshop) record.workshop=source.workshop;
    if (source.target==='issues' && !record.externalIssueNumber) record.externalIssueNumber=source.id+'-'+number;
    if (source.target==='measurements') Object.assign(record,{sourceSystem:source.id,sourceMeasurementId:String(number)});
    if (source.target==='defects') Object.assign(record,{sourceSystem:source.id,sourceRecordId:String(number)});
    rows.push({record,cursor:number});
  }
  const page=rows.slice(0,pageSize);
  return {records:page.map(row=>row.record),cursor:page.at(-1)?.cursor ?? source.cursor,hasMore:raw.length>=pageSize};
}

module.exports = { config,read };
