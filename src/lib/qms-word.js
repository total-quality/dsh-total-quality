'use strict';

const office = require('./office');
const { isCalendarDay, localToday } = require('../../public/js/survey-dates.js');
const { escapeXml } = office._internals;
const maxTemplateBytes = 10 * 1024 * 1024;
const supportedFields = {
  公司名称: 'company', 覆盖产品: 'products', 组织地址: 'addr', 主要工序: 'processFlow',
  最高管理者: 'gm', 管理者代表: 'mgmtRep', 公司宗旨: 'mission', 质量方针: 'policy', 质量目标: 'objective',
  认证依据: 'certification', 文件编号: 'code', 草稿版本: 'version', 归口部门: 'department', 部门负责人: 'owner',
  发布日期: 'date', 实施日期: 'effectiveDate', 生效日期: 'effectiveDate', 拟生效日期: 'effectiveDate',
  编制日期: 'date', 审核日期: 'date', 批准日期: 'date',
  计划取证日期: 'certDate', 一阶段审核日期: 'phase1Date', 正式审核日期: 'auditDate',
  编制人: 'documentAuthor', 审核人: 'documentReviewer', 批准人: 'documentApprover',
};
const labelFields = {
  公司名称: 'company', 企业名称: 'company', 适用单位: 'company', 覆盖产品: 'products', 体系覆盖产品: 'products',
  公司地址: 'addr', 组织地址: 'addr', 主要工序: 'processFlow', 质量方针: 'policy', 质量目标: 'objective',
  最高管理者: 'gm', 管理者代表: 'mgmtRep', 归口部门: 'department', 部门负责人: 'owner',
};
const labelledParagraph = new RegExp('^\\s*(' + Object.keys(labelFields).join('|') + ')\\s*[：:]\\s*(.+?)\\s*$', 's');
const paragraphPattern = /<w:p(?=[\s>])[^>]*>(?:(?!<w:p(?=[\s>]))[\s\S])*?<\/w:p>/g;
const paragraphText = (paragraph) => [...paragraph.matchAll(/<w:t(?=[\s>])[^>]*>([^<]*)<\/w:t>/g)].map((node) => decode(node[1])).join('');
const coverageHeadings = {
  manual: [
    ['发布与授权', /发布令|颁布令|批准发布/], ['范围与适用性', /适用范围|体系范围|不适用/],
    ['组织环境和相关方', /组织环境|相关方|内外部因素/], ['职责、方针和目标', /质量方针|质量目标|职责与权限/],
    ['风险与变更策划', /风险与机遇|变更策划|风险评估/], ['资源与成文信息', /成文信息|测量资源|组织知识/],
    ['运行与交付', /生产与服务|生产和服务|检验与放行|产品放行/],
    ['审核、评审与绩效', /绩效评价|内部审核|管理评审/], ['不合格及改进', /纠正措施|持续改进|不合格/],
    ['过程及受控文件清单', /过程关系|过程清单|文件清单/],
  ],
  procedure: [
    ['目的', /(?:^|\s)目的/], ['适用范围', /适用范围/], ['职责和归口', /职责|归口/], ['工作步骤与接口', /工作流程|程序要求|工作程序|工作步骤/],
    ['记录与追溯', /相关记录|质量记录|归档/], ['异常处理与验证', /异常|不合格|验证/], ['关联文件', /相关文件|引用文件/],
  ],
};

function coverage(type, samples) {
  const text = samples.join('\n');
  return coverageHeadings[type].filter(([, pattern]) => !pattern.test(text)).map(([label]) => label);
}

function tableCells(line) {
  return line.trim().slice(1, -1).split('|').map((s) => s.trim());
}

function word(content) {
  const blocks = [];
  const lines = content.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const heading = /^(#{1,6})\s+(.+)/.exec(line);
    if (heading) {
      blocks.push({ type: ['title', 'h1', 'h2', 'h3'][Math.min(heading[1].length - 1, 3)], text: heading[2] });
    } else if (/^\|.+\|$/.test(line) && /^\|[\s:|-]+\|$/.test(lines[i + 1]?.trim() || '')) {
      const header = tableCells(line);
      const rows = [];
      i++;
      while (/^\s*\|.+\|\s*$/.test(lines[i + 1] || '')) rows.push(tableCells(lines[++i]));
      blocks.push({ type: 'table', header, rows });
    } else if (/^[-*]\s/.test(line)) {
      blocks.push({ type: 'bullet', text: line.slice(2) });
    } else {
      blocks.push({ type: 'p', text: line.replace(/^>\s*/, '').replace(/\*\*([^*]+)\*\*/g, '$1') });
    }
  }
  return office.docxWrite(blocks);
}

function readTemplate(bytes) {
  if (!bytes.length || bytes.length > maxTemplateBytes) throw new Error('Word 模板必须是 10 MB 以内的 .docx 文件');
  const parts = office.zipRead(bytes, { entries: 1500, bytes: 40 * 1024 * 1024 });
  const types = parts['[Content_Types].xml']?.toString('utf8') || '';
  const main = parts['word/document.xml']?.toString('utf8') || '';
  if (!types.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml') || !/<w:document\b/.test(main)) {
    throw new Error('请选择有效的 .docx Word 文档');
  }
  for (const [name, data] of Object.entries(parts)) {
    if (name.startsWith('/') || name.split('/').includes('..') || /(?:vbaProject|^word\/(?:embeddings|activeX)\/|^_xmlsignatures\/)/i.test(name)) {
      throw new Error('Word 模板包含嵌入对象、宏或数字签名，请另存为普通 .docx 后再上传');
    }
    if (name.endsWith('.rels')) {
      const links = data.toString('utf8').match(/<Relationship\b[^>]*\bTargetMode\s*=\s*["']External["'][^>]*>/gi) || [];
      if (links.some((link) => !/\bType=["'][^"']*\/hyperlink["']/i.test(link) || !/\bTarget=["'](?:https?:\/\/|mailto:)/i.test(link))) {
        throw new Error('Word 模板含外部引用资源，请先移除资源后再导入');
      }
    }
  }
  return parts;
}

function decode(text) {
  return text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (entity) => {
    const named = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
    if (named[entity]) return named[entity];
    const digits = entity.slice(2, -1);
    const n = digits.startsWith('x') ? Number.parseInt(digits.slice(1), 16) : Number(digits);
    return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : entity;
  });
}

function documentDate(survey, family, kind, today = localToday()) {
  const phase1 = isCalendarDay(survey.phase1Date) ? survey.phase1Date : '';
  const cert = isCalendarDay(survey.certDate) ? survey.certDate : '';
  const iatf = family === 'AAA';
  const procedure = kind === 'procedure';
  // 8009 手册接口和程序文件生成脚本的非 IATF 规则不同。
  const usePhase1 = phase1 && (iatf || procedure || !cert);
  const value = usePhase1 ? phase1 : cert;
  const explicit = kind === 'manual' && isCalendarDay(survey.manualEffectiveDate) ? survey.manualEffectiveDate : '';
  const [effectiveYear,effectiveMonth,effectiveDay] = explicit.split('-').map(Number);
  const effective = explicit ? { effectiveDate: `${effectiveYear}年${effectiveMonth}月${effectiveDay}日`,
    effectiveBasis: '体系调研的拟生效日期' } : {};
  if (!value && !procedure) return { date: '', basis: '请补充计划取证日期或一阶段审核日期。', ...effective };
  const months = iatf ? (usePhase1 ? 15 : 18) : procedure ? (usePhase1 ? 4 : 5) : 6;
  const [year, month, day] = (value || today).split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 - (value ? months : 0), 1));
  const adjusted = Math.min(day, new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate());
  const date = first.getUTCFullYear() + '年' + (first.getUTCMonth() + 1) + '月' + adjusted + '日';
  return { date, basis: value ? (usePhase1 ? '一阶段审核日期' : '计划取证日期') + '往前推 ' + months + ' 个月'
    : '两项认证计划日期均无完整日期，采用生成当天', ...effective };
}

const dateText = /(?:\d{4}\s*)?年\s*(?:\d{1,2}\s*)?月\s*(?:\d{1,2}\s*)?日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/;

function templateEdits(plain, values) {
  const result = [];
  const add = (expression, field, replace) => {
    const input = values[field];
    if (!input) return;
    for (const match of plain.matchAll(expression)) {
      const proposed = replace(input, match);
      if (proposed !== match[0]) result.push({ start: match.index, old: match[0], value: proposed, field });
    }
  };
  if (values.company) {
    add(/^\s*AAA\s*$/g, 'company', (value) => value);
    add(/\bAAA(?=(?:公司)?[（(]以下简称本公司)/g, 'company', (value) => value);
    add(/(?:[XＸxｘ×＊*]{2,}|某某|某某某)(?:有限公司|公司)/g, 'company', (value) => value);
  }
  add(/本手册覆盖的产品\s*[:：][ \u3000]*$/g, 'products', (value) => '本手册覆盖的产品：' + value);
  add(/本手册适用于公司产品/g, 'products', (value) => '本手册适用于' + (values.company ? values.company + '的' : '') + value);
  add(/任命[ \u3000]{2,}为/g, 'mgmtRep', (value) => '任命 ' + value + ' 为');
  add(/位于[ \u3000]{3,}的所有/g, 'addr', (value) => '位于' + value + '的所有');
  for (const [labels,field] of [['制定|制订|编制|公布|发布|审查|审核|批准','date'],['拟生效|生效|实施','effectiveDate']]) {
    add(new RegExp('(?<=^\\s*(?:'+labels+')日期\\s*[:：]?\\s*)(?:'+dateText.source+')(?=\\s*$)','g'), field, (value) => value);
    add(new RegExp('^\\s*(?:'+labels+')日期\\s*[:：]\\s*$','g'), field, (value,match) => match[0]+value);
  }
  const implementation = values.kind === 'manual' &&
    /^\s*(?:本《质量手册》|本手册|本质量手册)\s*(?:从|自|于).{0,55}(?:实施|生效|执行)[。.]?\s*$/.test(plain);
  add(/(?:[ \u3000]*年[ \u3000]+月[ \u3000]+日)(?=起?发布|发布实施)/g, 'date', (value) => value);
  if (implementation) add(new RegExp(dateText.source,'g'), 'effectiveDate', (value) => value);
  else add(/年[ \u3000]+月[ \u3000]+日(?=起正式实施)/g, 'date', (value) => value);
  if (values.kind !== 'procedure') add(/(?<=^[ \u3000]+)年[ \u3000]+月[ \u3000]+日(?=[ \u3000]*$)/g, 'date', (value) => value);
  add(/^编\s*制\s*[:：]\s*(?:文件编写小组)?\s*$/g, 'documentAuthor', (value) => '编制：' + value);
  add(/^审\s*核\s*[:：]\s*$/g, 'documentReviewer', (value) => '审核：' + value);
  add(/^(?:批\s*准|核\s*准)\s*[:：]\s*$/g, 'documentApprover', (value, match) => match[0].trim() + value);
  add(/^总经理\s*[:：]\s*$/g, 'gm', (value) => '总经理：' + value);
  for (const [before, after] of Object.entries(values.departmentMap || {})) {
    if (!before || !after || before === after) continue;
    for (let index = plain.indexOf(before); index !== -1; index = plain.indexOf(before, index + before.length)) {
      result.push({ start: index, old: before, value: after, field: 'department' });
    }
  }
  return result;
}

function manualSlots(paragraphs, texts, values, hasCompanyHeader) {
  const slots = new Map();
  const put = (index, field, value) => {
    if (paragraphs[index] && (value || value === '')) slots.set(paragraphs[index].index, { field, value });
  };
  const heading = (text) => text.replace(/\s+/g, '');
  const cover = texts.findIndex((text, index) => index < 12 && heading(text) === '质量手册');
  if (cover > 0 && !hasCompanyHeader && values.company && !texts[cover - 1].trim() && /<w:jc[^>]*w:val="center"/.test(paragraphs[cover - 1][0])) {
    put(cover - 1, 'company', values.company);
  }
  const title = texts.findIndex((text, index) =>
    heading(text) === '质量方针和质量目标' && heading(texts[index + 1] || '') === '质量方针');
  if (title >= 0 && values.policy && texts[title + 2]?.trim()) put(title + 2, 'policy', values.policy);
  if (values.effectiveDate) {
    const dateSlot = new RegExp('^\\s*(?:'+dateText.source+')\\s*$');
    for (let index = 1; index < Math.min(texts.length,45); index++) {
      if (/^\s*(?:拟生效|生效|实施)日期\s*[:：]?\s*$/.test(texts[index-1]) && dateSlot.test(texts[index])) {
        put(index-1, 'effectiveDate', texts[index-1]);
        put(index, 'effectiveDate', values.effectiveDate);
      }
    }
  }

  return slots;
}

function procedureSlots(paragraphs, texts, date) {
  const slots = new Map();
  if (!date) return slots;
  for (let index = 1; index < Math.min(texts.length,45); index++) {
    if (/^\s*(?:制定|制订|编制|公布|发布|生效|实施)日期\s*[:：]?\s*$/.test(texts[index-1]) &&
        /^\s*(?:年\s*月\s*日|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*$/.test(texts[index])) {
      slots.set(paragraphs[index-1].index,{field:'date',value:texts[index-1]});
      slots.set(paragraphs[index].index,{field:'date',value:texts[index].replace(/\S[\s\S]*\S/,date)});
    }
  }
  // The 8009 CCC/DDD originals put the first release date in the A/0 revision row.
  const headers = ['版次', '修订章节', '修订内容描述', '修订人', '审批人', '修订日期'];
  const layout = texts.slice(0, 50).map(text => text.trim());
  const header = layout.findIndex((_, index) => headers.every((label, column) => layout[index + column] === label));
  if (header < 0) return slots;
  const firstRow = header + headers.length;
  const dateCell = firstRow + headers.length - 1;
  if (layout[firstRow] === 'A/0' && layout[firstRow + 2] === '新版发布' && /^[／/]$/.test(layout[dateCell])) {
    slots.set(paragraphs[dateCell].index, { field: 'date', value: date });
  }
  return slots;
}

function adapt(parts, values) {
  values = {
    ...values,
    effectiveDate: values.effectiveDate || values.date,
    documentAuthor: (values.kind === 'manual' && values.manualAuthor) || values.certOffice,
    documentReviewer: (values.kind === 'manual' && values.manualReviewer) || values.mgmtRep,
    documentApprover: (values.kind === 'manual' && values.manualApprover) || values.gm,
  };
  const unresolved = new Set();
  const fields = new Set();
  let count = 0;
  const samples = [];
  const snapshot = { ...parts };
  const readText = paragraphText;
  const hasCompanyHeader = Object.entries(parts).some(([name, bytes]) => /^word\/header\d+\.xml$/.test(name) &&
    [...bytes.toString('utf8').matchAll(paragraphPattern)].some(([paragraph]) => /^(?:AAA|\{\{\s*公司名称\s*\}\})$/.test(readText(paragraph).trim())));
  for (const [name, bytes] of Object.entries(parts)) {
    if (!/^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(name)) continue;
    const xml = bytes.toString('utf8');
    const paragraphs = [...xml.matchAll(paragraphPattern)];
    let slots = new Map();
    if (name === 'word/document.xml') {
      const texts = paragraphs.map(([paragraph]) => readText(paragraph));
      if (values.kind === 'manual') slots = manualSlots(paragraphs, texts, values, hasCompanyHeader);
      if (values.kind === 'procedure') slots = procedureSlots(paragraphs, texts, values.date);
    }
    const updated = xml.replace(paragraphPattern, (paragraph, offset) => {
      // 文字可能被 Word 拆成多个带不同格式的 run。把替换文字放进占位符起始 run，其余 run 及段落结构保留。
      const nodes = [...paragraph.matchAll(/<w:t(?=[\s>])[^>]*>([^<]*)<\/w:t>/g)];
      const starts = [];
      const content = nodes.map((node) => decode(node[1]));
      const lengths = content.map((text) => text.length);
      let position = 0;
      content.forEach((text) => { starts.push(position); position += text.length; });
      const plain = content.join('');
      const slot = slots.get(offset);
      if (slot && !nodes.length && slot.value) {
        count++;
        fields.add(slot.field);
        samples.push(slot.value);
        const styled = /<w:pPr>[\s\S]*?(<w:rPr>[\s\S]*?<\/w:rPr>)[\s\S]*?<\/w:pPr>/.exec(paragraph)?.[1] || '';
        return paragraph.replace(/<\/w:p>$/, '<w:r>' + styled + '<w:t xml:space="preserve">' + escapeXml(slot.value.replace(/[\r\n]+/g, ' / ')) + '</w:t></w:r></w:p>');
      }
      const placeholders = [...plain.matchAll(/\{\{\s*([^{}\r\n]+?)\s*\}\}/g)];
      const edits = placeholders.flatMap((match) => {
        const key = match[1];
        const value = Object.prototype.hasOwnProperty.call(supportedFields, key) && values[supportedFields[key]];
        if (!value) { unresolved.add(key); return []; }
        return [{ start: match.index, old: match[0], value: String(value), field: supportedFields[key] }];
      });
      if (slot && plain.length) {
        if (slot.value !== plain) edits.splice(0, edits.length, { start: 0, old: plain, ...slot });
      } else if (!placeholders.length) {
        const label = labelledParagraph.exec(plain);
        const value = label && values[labelFields[label[1]]];
        // A labelled paragraph can be replaced only if its entire value belongs to that field.
        if (value && label[2].length <= 400 && !/[\r\n；;|]/.test(label[2]) && value !== label[2]) {
          edits.push({ start: plain.lastIndexOf(label[2]), old: label[2], value: String(value), field: labelFields[label[1]] });
        } else {
          edits.push(...templateEdits(plain, values));
        }
      }
      let nextStart = plain.length;
      for (const edit of edits.sort((a, b) => b.start - a.start || b.old.length - a.old.length)) {
        const end = edit.start + edit.old.length;
        if (end > nextStart) continue;
        const first = lengths.findIndex((length, i) => starts[i] + length > edit.start);
        const last = lengths.findIndex((length, i) => starts[i] + length >= end);
        if (first < 0 || last < first) continue;
        const from = edit.start - starts[first];
        const value = edit.value.replace(/[\r\n]+/g, ' / ');
        if (first === last) {
          content[first] = content[first].slice(0, from) + value + content[first].slice(end - starts[last]);
        } else {
          content[first] = content[first].slice(0, from) + value;
          for (let i = first + 1; i < last; i++) content[i] = '';
          content[last] = content[last].slice(end - starts[last]);
        }
        count++;
        fields.add(edit.field);
        nextStart = edit.start;
      }
      if (name === 'word/document.xml' && plain.trim()) samples.push(content.join(''));
      let index = 0;
      return paragraph.replace(/(<w:t(?=[\s>])[^>]*>)([^<]*)(<\/w:t>)/g, (whole, open, raw, close) => {
        const text = content[index++];
        if (decode(raw) === text) return whole;
        if (!/\bxml:space=/.test(open)) open = open.slice(0, -1) + ' xml:space="preserve">';
        return open + escapeXml(text) + close;
      });
    });
    snapshot[name] = Buffer.from(updated);
  }
  return {
    bytes: office.zipWrite(Object.entries(snapshot).map(([name, data]) => ({ name, data }))),
    count, unresolved: [...unresolved], samples, fields: [...fields],
  };
}

module.exports = { word, readTemplate, adapt, documentDate, coverage, maxTemplateBytes, supportedFields };
