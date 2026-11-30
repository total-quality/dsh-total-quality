'use strict';

const stats = require('./stats');
const DAY = 86400000;

function windowOf(days = 7, asOf) {
  const duration = Number(days);
  const end = asOf === undefined ? Date.now() + 1 : Date.parse(asOf);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 36500 || !Number.isFinite(end)) {
    throw Object.assign(new Error('统计时间范围无效'), { status: 400 });
  }
  return { start: end - duration * DAY, end };
}
function inWindow(value, { start, end }) {
  const instant = Date.parse(value);
  return instant >= start && instant < end;
}
const valid = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const round = (n, digits = 4) => Number.isFinite(n) ? Number(n.toFixed(digits)) : null;

function samples(rows) {
  return rows.filter((row) => valid(row.value)).map((row) => ({ ...row, value: Number(row.value) }));
}
function groupRows(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (row.subgroup === null || row.subgroup === undefined || row.subgroup === '') continue;
    const key = JSON.stringify([row.source || '', row.importBatchId || '', row.batch || '', String(row.subgroup)]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return [...grouped.values()].sort((a, b) => Date.parse(a[0].ts || 0) - Date.parse(b[0].ts || 0));
}

function capability(rows, char) {
  const clean = samples(rows);
  const values = clean.map((row) => row.value);
  const u = valid(char.usl) ? Number(char.usl) : null;
  const l = valid(char.lsl) ? Number(char.lsl) : null;
  const groups = groupRows(clean).filter((group) => group.length >= 2).map((group) => group.map((row) => row.value));
  let withinSd;
  let basis;
  if (groups.length >= 2 && groups.every((g) => g.length === groups[0].length)) {
    withinSd = stats.chartXbarR(groups).sigmaWithin;
    basis = '实际等长子组 R̄/d₂';
  } else if (groups.length >= 2) {
    const dof = groups.reduce((n, group) => n + group.length - 1, 0);
    withinSd = Math.sqrt(groups.reduce((sum, group) => sum + stats.variance(group) * (group.length - 1), 0) / dof);
    basis = '实际不等长子组合并标准差';
  } else if (!groups.length && Number(char.subgroupSize || 1) <= 1 && values.length >= 2) {
    withinSd = stats.chartIMR(values).sigmaWithin;
    basis = '单值序列 MR̄/1.128';
  } else {
    withinSd = 0;
    basis = '缺少足够的实际子组';
  }
  let reason = '';
  if (values.length < 2) reason = '样本不足';
  else if (u === null && l === null) reason = '未填写规格限';
  else if (u !== null && l !== null && u <= l) reason = '上规格限必须大于下规格限';
  const result = stats.capability(values, reason ? null : u, reason ? null : l, { withinSd, target: char.nominal });
  Object.assign(result, { withinSd: basis === '缺少足够的实际子组' ? null : withinSd, sigmaBasis: basis });
  if (!(withinSd > 0)) Object.assign(result, { cp: null, cpu: null, cpl: null, cpk: null, cpm: null });
  if (reason || !(result.sd > 0)) Object.assign(result, { pp: null, ppu: null, ppl: null, ppk: null, ppmTotal: null, ppmAbove: null, ppmBelow: null, sigmaLevel: null, yieldPct: null });
  result.note = reason || (result.sd === 0 ? '测量值恒定' : withinSd === 0 ? basis === '缺少足够的实际子组' ? basis : '组内无波动' : null);
  return result;
}

function chartFor(rows, requested) {
  const clean = samples(rows);
  if (clean.length < 3) return { status: '样本不足', error: '至少需要 3 个有效测量点', points: [], hits: [] };
  const groups = groupRows(clean);
  const grouped = ['Xbar-R', 'Xbar-S'].includes(requested);
  const uniform = groups.length >= 2 && groups.every((g) => g.length === groups[0].length && g.length >= 2) &&
    groups.reduce((total, g) => total + g.length, 0) === clean.length;
  const useGroups = grouped && uniform;
  const values = clean.map((row) => row.value);
  const chart = useGroups ? (requested === 'Xbar-S' ? stats.chartXbarS : stats.chartXbarR)(groups.map((g) => g.map((row) => row.value))) :
    requested === 'EWMA' ? stats.chartEWMA(values) : stats.chartIMR(values);
  const principal = chart.xbar || chart;
  const ewma = chart.chart === 'EWMA';
  const points = principal.points.map((point, index) => {
    const members = useGroups ? groups[index] : [clean[index]];
    const first = members[0], last = members.at(-1);
    return {
      index, pointId: useGroups ? 'group:' + String(first.id) : String(first.id), subgroup: useGroups ? first.subgroup : null,
      start: first.ts, end: last.ts, ids: members.map((member) => member.id),
      shift: last.shift, value: ewma ? point.z : point.value, outOfControl: point.outOfControl,
      ucl: point.ucl, lcl: point.lcl,
    };
  });
  const sigma = (principal.ucl - principal.center) / 3;
  const limits = { center: principal.center, ucl: principal.ucl, lcl: principal.lcl, sigma };
  const breaches = points.filter((point) => point.outOfControl).map((point) => point.index);
  const hits = ewma || !(sigma > 0)
    ? breaches.length ? [{ rule: 1, name: '超出控制限', severity: 'high', desc: ewma ? '加权移动平均超出该点控制限' : '点位偏离零宽控制限', indexes: breaches }] : []
    : stats.spcRules(points.map((point) => point.value), limits);
  const dispersion = chart.r || chart.s || (chart.mr && {
    center:chart.mrCenter, ucl:chart.mrUcl, lcl:chart.mrLcl,
    points:chart.mr.map((value,i)=>({i:i+1,value,outOfControl:value>chart.mrUcl || value<chart.mrLcl})),
  });
  const secondary = dispersion && {
    name:chart.r ? 'R 极差图' : chart.s ? 'S 标准差图' : 'MR 移动极差图',
    center:dispersion.center, ucl:dispersion.ucl, lcl:dispersion.lcl,
    points:dispersion.points.map(p=>({...points[p.i],value:p.value,outOfControl:p.outOfControl,
      ids:chart.mr ? [...points[p.i-1].ids,...points[p.i].ids] : points[p.i].ids})),
  };
  const dispersionHits = secondary?.points.filter(p=>p.outOfControl) || [];
  if (dispersionHits.length) hits.push({
    rule:1,name:secondary.name+'超出控制限',severity:'high',series:'dispersion',
    desc:secondary.name+'显示组内波动超出该图控制限。',indexes:dispersionHits.map(p=>p.index),
  });
  const status = hits.length ? '失控' : sigma > 0 ? '未检出异常' : '未计算';
  return {
    chart, limits, points, secondary, hits, status,
    note: ewma ? 'EWMA 使用每点的动态控制限，只判超限。' : grouped && !useGroups ?
      '窗口内子组不完整或大小不一致，使用单值移动极差图。' : sigma <= 0 ? '波动为零，无法按八大准则评估稳定性。' : '',
  };
}

function syntheticRows(values, groups) {
  if (Array.isArray(groups) && groups.length) return groups.flatMap((group, index) =>
    Array.isArray(group) ? group.map((value, i) => ({ id: index + ':' + i, subgroup: index, value })) : []);
  return (values || []).map((value, i) => ({ id: String(i), value }));
}

module.exports = { windowOf, inWindow, valid, round, samples, groupRows, capability, chartFor, syntheticRows };
