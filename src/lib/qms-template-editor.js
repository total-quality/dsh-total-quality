'use strict';

const path = require('node:path').posix;
const { createHash } = require('node:crypto');
const office = require('./office');
const { parseXml, escapeXml, parseCellRef } = office._internals;

function swapXml(xml, edits) {
  const chunks = [];
  let from = 0;
  for (const { start, end, value } of edits.sort((a, b) => a.start - b.start)) {
    if (start < from) throw new Error('文件改写位置重叠');
    chunks.push(xml.slice(from, start), value);
    from = end;
  }
  return chunks.join('') + xml.slice(from);
}

function wordRuns(paragraph, text) {
  if (!paragraph.runs.length) {
    if (!text) return [];
    const prefix = paragraph.node.name.slice(0, -1);
    return [{ start: paragraph.node.close, end: paragraph.node.close,
      value: '<' + prefix + 'r><' + prefix + 't xml:space="preserve">' + escapeXml(text) + '</' + prefix + 't></' + prefix + 'r>' }];
  }
  const old = paragraph.text;
  let first = 0;
  while (first < old.length && first < text.length && old[first] === text[first]) first++;
  let last = 0;
  while (last < old.length - first && last < text.length - first &&
      old[old.length - last - 1] === text[text.length - last - 1]) last++;
  // Keep the original run styles by applying only the differing spans.
  const stop = old.length - last;
  const insert = text.slice(first, text.length - last);
  let offset = 0;
  let inserted = false;
  const changes = [];
  for (const [i, node] of paragraph.runs.entries()) {
    const end = offset + node.text.length;
    const touches = (end > first || i === paragraph.runs.length - 1) && (offset < stop || !inserted);
    if (touches) {
      const value = node.text.slice(0, Math.max(0, first - offset)) +
        (inserted ? '' : insert) + node.text.slice(Math.max(0, stop - offset));
      inserted = true;
      if (value !== node.text) {
        let open = paragraph.xml.slice(node.start, node.open);
        if (!/\bxml:space=/.test(open)) open = open.slice(0, -1) + ' xml:space="preserve">';
        changes.push({ start:node.start, end:node.end, value:open + escapeXml(value) + '</' + node.name + '>' });
      }
    }
    offset = end;
    if (offset >= stop && inserted) break;
  }
  return changes;
}

function rightAlignSignature(paragraph) {
  const properties = paragraph.node.children.find(node => node.name === 'w:pPr');
  const alignment = properties.children.find(node => node.name === 'w:jc');
  const indent = properties.children.find(node => node.name === 'w:ind');
  const insertAt = alignment?.start ?? properties.children.find(node => node.name === 'w:rPr')?.start ?? properties.close;
  return [
    {start:indent.start,end:indent.end,value:''},
    {start:insertAt,end:alignment?.end ?? insertAt,value:'<w:jc w:val="right"/>'},
  ];
}

function alignToSibling(paragraph,sibling) {
  const current=child(child(paragraph.node,'w:pPr'),'w:ind');
  const target=child(child(sibling?.node,'w:pPr'),'w:ind');
  if (!current || !target) return [];
  return [{start:current.start,end:current.end,value:sibling.xml.slice(target.start,target.end)}];
}

const signingFields = new Map([
  ['编制','author'], ['制订','author'], ['制定','author'],
  ['审核','reviewer'], ['审查','reviewer'], ['批准','approver'], ['核准','approver'],
]);
const signingRole = (text) => signingFields.get(String(text ?? '').replace(/\s/g,''));
const signingRow = (row) => new Set(row?.cells.map(cell => signingRole(cell.head)).filter(Boolean)).size === 3;
const compact = (value) => String(value || '').replace(/\s+/g,'').replace(/[：:]$/,'');
const flowHeading = /^(?:[一二三四五六七八九十]+[、.．]|\d+[、.．])?(?:作业|过程|工作|控制)?流程图$/;
const flowColumn = /^(?:过程流程(?:图)?|作业流程(?:图)?|工作流程(?:图)?|流程图)$/;
const roleColumn = /^(?:权责部门|职责部门|责任部门|部门职责|责任人|权责|职责)$/;
function isFlowTable(table) {
  const headings = table.rows.slice(0,4).flatMap(row => row.cells.map(cell => compact(cell.head)));
  return headings.some(label => flowColumn.test(label) || flowHeading.test(label)) &&
    headings.some(label => roleColumn.test(label)) &&
    headings.some(label => /^(?:支持性文件|相关文件|过程输出|输入\/输出|记录)/.test(label));
}
const child = (node,name) => node?.children.find(part => part.name === name);

function fitFlowRole(paragraph, value) {
  const {cell,tablePath,kind,node} = paragraph;
  const table = tablePath.at(-1);
  if (kind !== '表格' || !cell || !value || !table.roleHeading || paragraph.row.index <= table.roleHeading.row ||
      cell.index !== table.roleHeading.column) return [];
  const properties = child(cell.node,'w:tcPr');
  const size = child(properties,'w:tcW');
  if (size?.attrs['w:type'] !== 'dxa') return [];
  const margins = child(properties,'w:tcMar') || child(child(table.node,'w:tblPr'),'w:tblCellMar');
  const left = Number((child(margins,'w:start') || child(margins,'w:left'))?.attrs['w:w'] ?? 108);
  const right = Number((child(margins,'w:end') || child(margins,'w:right'))?.attrs['w:w'] ?? 108);
  const available = (Number(size.attrs['w:w'])-left-right-72)/20;
  const width = [...value.trimEnd()].reduce((sum,char) => sum + (/^[\u0020-\u007E]$/.test(char) ? .75 : 1),0);
  if (!Number.isFinite(available) || available <= 0 || !width) return [];
  const limit = Math.max(16,Math.floor(2*available/width));
  if (limit >= 24) return [];
  const changes = [];
  for (const run of node.children.filter(part => part.name === 'w:r' && child(part,'w:t'))) {
    const style = child(run,'w:rPr');
    const font = child(style,'w:sz');
    if (Number(font?.attrs['w:val'] ?? 24) <= limit) continue;
    const xml = '<w:sz w:val="'+limit+'"/>';
    if (font) changes.push({start:font.start,end:font.end,value:xml});
    else if (style && style.close !== style.open) {
      const later = style.children.find(part => /^(?:w:szCs|w:highlight|w:u|w:effect|w:bdr|w:shd|w:vertAlign|w:lang)$/.test(part.name));
      const at = later?.start ?? style.close;
      changes.push({start:at,end:at,value:xml});
    } else changes.push({start:style?.start ?? run.open,end:style?.end ?? run.open,value:'<w:rPr>'+xml+'</w:rPr>'});
  }
  return changes;
}
const revisionLabel = /^(?:修改|修订)日期/;
const controllableDate = /^(?:制定|制订|编制|发布|审核|核准|批准|实施|生效|修改|修订)日期(?:[:：]|20\d\d|年月日|[／/]|$)/;
function controlledSlot(paragraph, prior) {
  const value = compact(paragraph.text);
  const above = compact(paragraph.row?.previous?.cells[paragraph.cell?.index]?.head);
  const previous = compact(prior?.text);
  if (controllableDate.test(value) || /^版(?:本版)?次(?:[:：]|$)/.test(value) || /^总页(?:次|数)(?:[:：]|$)/.test(value)) return true;
  const local = paragraph.cell ? prior?.cell === paragraph.cell : prior?.node.parent === paragraph.node.parent;
  return revisionLabel.test(above) || local && controllableDate.test(previous) && !/20\d\d/.test(previous) &&
    /^(?:|[／/]|年?月?日?|20\d\d(?:年|[.\/-])\d{1,2}(?:月|[.\/-])\d{1,2}日?)$/.test(value);
}

function includeBlankRows(paragraphs) {
  const labels = /^(文\s*件\s*编\s*号|实施日期|修订日期|制定日期|制订日期|编\s*制|制\s*订|审\s*核|审\s*查|批\s*准|核\s*准|公司概况|公司简介|质量方针|质量目标)$/;
  for (const [i, paragraph] of paragraphs.entries()) {
    if (paragraph.text.trim() || paragraph.locked) continue;
    const previous = paragraphs[i - 1];
    if (!previous) continue;
    const neighbors = [previous.text];
    if (paragraph.row) {
      neighbors.push(paragraph.row.previous?.cells[paragraph.cell.index]?.head || '');
      neighbors.push(paragraph.row.cells[paragraph.cell.index - 1]?.head || '');
    }
    if (neighbors.some((text) => labels.test(text.trim().replace(/^\d+(?:\.\d+)*[、.\s]*/, '').replace(/[:：]$/, '')))) {
      paragraph.context = neighbors.filter((text) => text.trim() && text.length < 100).join(' / ');
    }
  }
}

function markManualSections(paragraphs) {
  const direct = paragraphs.filter(p => p.node.parent?.name === 'w:body' && !p.locked);
  for (const p of direct) {
    if (!/^\s*总经理\s*[:：]/.test(p.text)) continue;
    const properties = p.node.children.find(node => node.name === 'w:pPr');
    const indent = properties?.children.find(node => node.name === 'w:ind');
    if (Number(indent?.attrs['w:firstLine']) >= 5000) p.manualRole = 'managerSignature';
  }
  const heading = (text) => text.trim().replace(/^\d+(?:\.\d+)*[.、\s]*/, '').replace(/[：:\s]/g,'');
  const intro = direct.findIndex(p => /^(?:企业|公司|组织)(?:概况|简介)$/.test(heading(p.text)));
  if (intro >= 0) {
    direct[intro].manualRole = 'profileTitle';
    const slot = direct[intro + 1];
    if (slot && (!slot.text.trim() || slot.text.trim().length > 22) &&
        !/<w:(?:sectPr|drawing|pict|br)\b/.test(slot.xml.slice(slot.node.start,slot.node.end))) {
      slot.manualRole = 'profile';
    }
  }
  const goals = direct.findIndex(p => /^(?:公司|企业|体系)?质量(?:总)?目标$/.test(heading(p.text)));
  if (goals >= 0) {
    direct[goals].manualRole = 'goalsTitle';
    for (const p of direct.slice(goals+1,goals+13)) {
      const text = p.text.trim();
      if (text && !/(?:合格率|不良率|及时率|满意度|指标|目标值|管理评审|一次交验|PPM|[%％≥≤]|(?:次|分)$)/i.test(text)) break;
      if (text) p.manualRole = 'goal';
    }
  }
}

const plainSection = /^(?:适用)?(?:目的|范围与应用|范围|职责|权责|术语(?:和|与)定义|引用标准(?:、术语和定义)?|定义|作业内容|工作程序|工作流程(?:及控制要点)?|作业流程(?:图)?|相关文件|参考文件|支持性文件|相关记录|产生的相关记录|管理记录|记录|附件|企业概况|公司简介|管理原则|质量方针|质量目标|按过程方法对公司质量管理体系进行的描述)$/;
const chapterMarker = /^(?:第[一二三四五六七八九十百\d]+[章节篇部分]|[一二三四五六七八九十百]+[、.．]|附件\s*[一二三四五六七八九十百\d]+[、：:.．\s])/;
const numericSection = /^\d{1,2}(?:[.．]\d{1,2})*(?:[、.．](?!\d)\s*|\s+)(?![\d《（(])[^：:。；！？]{2,28}$/u;
const processSection = /^[CMS](\d{1,2})\s*[:：]?\s*[^。；;:：]{1,28}过程$/;

function headingRole(value, styled = false) {
  const text=String(value || '').trim();
  if (!text || /^\d{1,2}\s*[）)]|^[（(☆★①②③④⑤a-zA-Z][）)☆★、.．\s]/u.test(text)) return null;
  const label=/^([^：:。；！？]{2,42})([：:])/.exec(text);
  const hasBody=label && Boolean(text.slice(label[0].length).trim());
  const unnumbered=(label ? label[1] : text).replace(chapterMarker,'')
    .replace(/^\d{1,2}(?:[.．]\d{1,2})*[、.．\s]+/,'').replace(/[：:]$/,'').replace(/\s+/g,'');
  if (hasBody) return plainSection.test(unnumbered) || styled && chapterMarker.test(text) ? {prefix:label[0]} : null;
  if (plainSection.test(unnumbered)) return {title:true};
  const process=text.match(processSection);
  if (process) return {title:true,process:text[0]+process[1]};
  const short=text.length<=42 && !/[。；！？]/.test(text) && !/^[☆★]/.test(text);
  return short && (styled || chapterMarker.test(text) || numericSection.test(text)) ? {title:true} : null;
}

function titleStyles(parts) {
  const styles=parts['word/styles.xml'];
  if (!styles) return new Set();
  const nodes=child(parseXml(styles.toString('utf8')),'w:styles')?.children || [];
  return new Set(nodes.filter(node=>node.name==='w:style' && node.attrs['w:type']==='paragraph' &&
    /^(?:heading\s*[1-9]|标题\s*[1-9])$/i.test(child(node,'w:name')?.attrs['w:val'] || '')).map(node=>node.attrs['w:styleId']));
}

function wordTemplate(parts) {
  const documents = [];
  const units = [];
  const styles=titleStyles(parts);
  const bodyOrder=[];
  for (const [name, bytes] of Object.entries(parts)) {
    if (!/^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(name)) continue;
    const xml = bytes.toString('utf8');
    const root = parseXml(xml, true);
    const location = name.includes('header') ? '页眉' : name.includes('footer') ? '页脚' : '正文';
    const partNumber = name.match(/(\d+)\.xml$/)?.[1];
    const partLabel = location + (partNumber ? ' ' + partNumber : '');
    const block = { name, xml, paragraphs:[] };
    const body=child(child(root,'w:document'),'w:body');
    const slots=new Map(body?.children.map((node,slot)=>[node,slot]) || []);
    if (body) bodyOrder.push(...body.children.map(node=>node.name));
    const isWord = (node, local) => node.name === 'w:' + local;
    let tableCount = 0;
    let fieldDepth = 0;
    const walk = (node, ctx) => {
      let { table, row, cell, paragraph, textbox, protectedContent, tablePath = [], diagramGroup } = ctx;
      if (['wpg:wgp','wpg:grpSp','v:group'].includes(node.name)) diagramGroup = true;
      if (isWord(node, 'tbl')) {
        table = { index:++tableCount, rows:[],node };
        tablePath = [...tablePath,table];
        row = cell = null;
      } else if (isWord(node, 'tr') && table) {
        row = { index:table.rows.length, previous:table.rows.at(-1), cells:[] };
        table.rows.push(row);
      } else if (isWord(node, 'tc') && row) {
        cell = { index:row.cells.length, head:'',node };
        row.cells.push(cell);
      } else if (isWord(node, 'txbxContent')) {
        textbox = true;
        protectedContent = false;
        paragraph = null;
      } else if (isWord(node, 'p')) {
        const kind = textbox ? '文本框' : cell ? '表格' : location;
        const label = cell && row ? partLabel + ' · 表' + table.index + ' 行' + (row.index+1) + ' 列' + (cell.index+1)
          : partLabel + (textbox ? ' · 文本框' : '') + ' · 段 ' + (block.paragraphs.length+1);
        paragraph = {
          node, xml, runs:[], text:'', row, cell, kind, label,tablePath,diagramGroup,
          locked:protectedContent || fieldDepth > 0 || !node.close || node.end === node.open,
        };
        block.paragraphs.push(paragraph);
      } else if (isWord(node, 'fldChar')) {
        if (node.attrs['w:fldCharType'] === 'begin') fieldDepth++;
        else if (node.attrs['w:fldCharType'] === 'end') fieldDepth = Math.max(0, fieldDepth - 1);
        if (paragraph) paragraph.locked = true;
      } else if (isWord(node, 'sdt')) {
        if (node.children[0]?.children.some((child) => /toc|catalog/i.test(Object.values(child.attrs).join(' ')))) protectedContent = true;
      } else if (paragraph && (['w:instrText','w:fldSimple','w:hyperlink'].includes(node.name) ||
         isWord(node, 'sectPr') || isWord(node, 'pStyle') && /^TOC/i.test(node.attrs['w:val'] || ''))) {
        paragraph.locked = true;
      } else if (paragraph && isWord(node, 't') && node.close > node.open) {
        paragraph.runs.push(node);
        paragraph.text += node.text;
      }
      for (const child of node.children) walk(child, {table,row,cell,paragraph,textbox,protectedContent,tablePath,diagramGroup});
      if (isWord(node, 'p') && cell) {
        cell.first ||= paragraph;
        if (!cell.head && paragraph.text.trim()) cell.head = paragraph.text;
      }
    };
    walk(root,{});
    includeBlankRows(block.paragraphs);
    if (name === 'word/document.xml') markManualSections(block.paragraphs);
    let heading = '';
    const flowTables = new Set(block.paragraphs.flatMap(paragraph => paragraph.tablePath).filter(isFlowTable));
    for (const table of flowTables) {
      const heading = table.rows.slice(0,4).find(row => row.cells.some(cell => roleColumn.test(compact(cell.head))));
      if (heading) table.roleHeading = {row:heading.index,column:heading.cells.findIndex(cell => roleColumn.test(compact(cell.head)))};
    }
    for (const [index,paragraph] of block.paragraphs.entries()) {
      const role = paragraph.cell?.first === paragraph && signingRow(paragraph.row?.previous)
        ? signingRole(paragraph.row.previous.cells[paragraph.cell.index]?.head) : undefined;
      const signatureLabel = signingRow(paragraph.row) && Boolean(signingRole(paragraph.text));
      if (paragraph.locked || (!paragraph.text.trim() && !paragraph.context && !role && !paragraph.manualRole)) continue;
      if (paragraph.kind === '正文' && /^\s*(?:\d+(?:\.\d+)*[、.\s]|第.{1,8}[章节]|附录)/.test(paragraph.text) &&
          paragraph.text.trim().length < 36 && !/[。；]/.test(paragraph.text)) heading = paragraph.text.trim();
      const id = units.length + 1;
      const rowSummary = paragraph.row?.cells.map(c => c.head).filter(t => t && t.length < 70) || [];
      const context = paragraph.context || (rowSummary.length > 1 ? rowSummary.slice(0,8).join(' | ') : '');
      const bodySlot=slots.get(paragraph.node);
      const style=child(child(paragraph.node,'w:pPr'),'w:pStyle')?.attrs['w:val'] || '';
      const section=bodySlot===undefined ? null : headingRole(paragraph.text,styles.has(style) || /^Heading[1-9]$/i.test(style));
      units.push({ id, text:paragraph.text, kind:paragraph.kind, label:paragraph.label,
        context:role ? '签批栏 · ' + paragraph.row.previous.cells[paragraph.cell.index].head
          : context || (paragraph.kind === '正文' && paragraph.text !== heading ? heading : ''),
        name, role, signatureLabel, manualRole:paragraph.manualRole, direct:paragraph.node.parent?.name === 'w:body',
        bodySlot, sectionTitle:Boolean(section?.title), sectionPrefix:section?.prefix, processSection:section?.process,
        plainBody:paragraph.node.parent?.name === 'w:body' && !/<w:(?:br|drawing|pict|numPr|fldChar|sectPr|tab)\b/.test(xml.slice(paragraph.node.start,paragraph.node.end)),
        paragraphIndex:index,
        alignToNext:() => alignToSibling(paragraph,block.paragraphs[index+1]),
        controlField: controlledSlot(paragraph,block.paragraphs[index-1]),
        flowChart: paragraph.tablePath.some(table => flowTables.has(table)) || paragraph.kind === '文本框' && !!paragraph.diagramGroup,
        flowTitle: flowHeading.test(compact(paragraph.text)),
        fit: tableNeedsFit(paragraph) ? (text) => fitFlowRole(paragraph,text) : undefined,
        change:(text,alignSignature) => [
          ...wordRuns(paragraph,text), ...(alignSignature ? rightAlignSignature(paragraph) : []),
        ] });
    }
    documents.push(block);
  }
  return { units, documents, bodyOrder };
}

function validateSectionStructure(template, output) {
  const updated=wordTemplate(office.zipRead(output));
  const reject=label=>{ throw Object.assign(new Error('原件章节结构或标题发生变化：'+label),{status:422}); };
  if (template.bodyOrder.join('|')!==updated.bodyOrder.join('|')) reject('正文段落和表格顺序');
  const slots=new Map(updated.units.filter(unit=>unit.bodySlot!==undefined).map(unit=>[unit.bodySlot,unit]));
  const originals=new Map(template.units.filter(unit=>unit.bodySlot!==undefined).map(unit=>[unit.bodySlot,unit]));
  for (const unit of template.units) {
    if (!unit.sectionTitle && !unit.sectionPrefix) continue;
    const after=slots.get(unit.bodySlot);
    if (unit.sectionPrefix && !after?.text.trimStart().startsWith(unit.sectionPrefix)) reject(unit.text.slice(0,80));
    const revisedC2=unit.processSection==='C2' && /^\s*C2\s*[:：]?\s*制造过程设计\s*$/.test(after?.text || '');
    if (unit.sectionTitle && after?.text.trim()!==unit.text.trim() && !revisedC2) reject(unit.text.slice(0,80));
  }
  for (const after of slots.values()) {
    if (!after.sectionTitle) continue;
    const before=originals.get(after.bodySlot);
    if (!before?.sectionTitle && !before?.sectionPrefix) reject('新增标题 '+after.text.slice(0,80));
  }
}

function xlsxTemplate(parts, { revision = false } = {}) {
  const part = (name) => parts[name]?.toString('utf8') || '';
  const wb = parseXml(part('xl/workbook.xml')).children[0];
  const rels = parseXml(part('xl/_rels/workbook.xml.rels')).children[0]?.children || [];
  const lookup = new Map(rels.filter(node => /\/worksheet$/.test(node.attrs.Type || '') && node.attrs.TargetMode !== 'External')
    .map(({attrs}) => [attrs.Id, attrs.Target.startsWith('/') ? attrs.Target.slice(1) : path.normalize(path.join('xl',attrs.Target))]));
  const gather = (node) => node.local === 't' ? node.text : node.children.filter(c => c.local !== 'rPh').map(gather).join('');
  const shared = (parseXml(part('xl/sharedStrings.xml')).children[0]?.children || []).filter(x => x.local === 'si');
  const strings = shared.map(gather);
  const units = [];
  const documents = [];
  for (const { attrs } of wb?.children.find(x => x.local === 'sheets')?.children || []) {
    const name = lookup.get(attrs['r:id']);
    if (!name || !parts[name]) continue;
    const xml = part(name);
    const sheet = parseXml(xml,true).children[0];
    const data = sheet.children.find(x => x.local === 'sheetData');
    const rows = [];
    for (const row of data?.children || []) {
      const cells = [];
      for (const cell of row.children.filter(x => x.local === 'c')) {
        const raw = cell.children.find(x => x.local === 'v')?.text;
        const inline = cell.children.find(x => x.local === 'is');
        const formula = cell.children.some(x => x.local === 'f');
        const type = cell.attrs.t;
        const text = type === 's' ? strings[Number(raw)] || '' : inline ? gather(inline) : raw || '';
        const number = revision && (!type || type === 'n') && !!raw && Number.isFinite(Number(raw));
        const editable = !formula && (number || ['s','inlineStr','str'].includes(type) || raw === undefined) &&
          !inline?.children.some(x => x.local === 'r') &&
          !(revision && type === 's' && shared[Number(raw)]?.children.some(x => x.local === 'r'));
        cells.push({ cell, text, editable, number });
      }
      rows.push(cells);
    }
    for (const [index, cells] of rows.entries()) {
      const context = cells.map(x => x.text).filter(x => x.trim() && x.length < 100).slice(0,10).join(' | ');
      for (const [offset, {cell, text, editable, number}] of cells.entries()) {
        if (!editable || !parseCellRef(cell.attrs.r)) continue;
        const prior = cells[offset - 1]?.text || '';
        const above = rows[index-1]?.find(c => c.cell.attrs.r?.replace(/\d+$/,'') === cell.attrs.r.replace(/\d+$/,''))?.text || '';
        const labels = /(?:实施日期|公司名称|文件编号|表单编号|归口部门|审\s*核|批\s*准|编\s*制)\s*[:：]?\s*$/;
        if (!text.trim() && !labels.test(prior) && !labels.test(above)) continue;
        const id = units.length + 1;
        units.push({ id, text, kind:'工作表', label:attrs.name + '!' + cell.attrs.r, number,
          context:[context, above].filter(Boolean).join(' / ').slice(0,450), name,
          change(value) {
            if (number) {
              const node = cell.children.find(x => x.local === 'v');
              return [{ start:node.open, end:node.close, value }];
            }
            const opening = xml.slice(cell.start,cell.open).replace(/\s+t\s*=\s*(?:"[^"]*"|'[^']*')/, '').replace(/\/?\s*>$/, ' t="inlineStr">');
            const prefix = cell.name.slice(0,-1);
            const other = cell.children.filter(x => !['v','is'].includes(x.local)).map(x => xml.slice(x.start,x.end)).join('');
            return [{ start:cell.start, end:cell.end, value:opening + '<'+prefix+'is><'+prefix+'t xml:space="preserve">'+escapeXml(value)+
              '</'+prefix+'t></'+prefix+'is>'+other+'</'+cell.name+'>' }];
          },
        });
      }
    }
    documents.push({ name, xml });
  }
  return { units, documents };
}

function tableNeedsFit(paragraph) {
  return paragraph.kind === '表格' && Boolean(paragraph.tablePath.at(-1)?.roleHeading);
}

function walkNodes(node, visit) {
  visit(node);
  for (const item of node.children) walkNodes(item,visit);
}

function coverPageField(xml, paragraph) {
  const runs=paragraph.children.flatMap(run=>child(run,'w:t') ? [child(run,'w:t')] : []);
  const text=runs.map(run=>run.text).join('');
  if (!/^\s*总\s*页\s*(?:次|数)\s*[:：]\s*(?:\d+|[［\[]待企业确认[］\]])?\s*$/.test(text) ||
      child(paragraph,'w:fldSimple') || paragraph.children.some(run=>child(run,'w:fldChar'))) return;
  const slot=/\d+|[［\[]待企业确认[］\]]/;
  const target=runs.findLast(run=>slot.test(run.text));
  if (!target) return {start:paragraph.close,end:paragraph.close,
    value:'<w:r><w:t xml:space="preserve"> </w:t></w:r><w:fldSimple w:instr=" NUMPAGES " w:dirty="true"><w:r><w:t>1</w:t></w:r></w:fldSimple>'};
  const value=target.text.match(slot)[0];
  const style=child(target.parent,'w:rPr');
  const properties=style ? xml.slice(style.start,style.end) : '';
  const [before,after]=target.text.split(value);
  const run=(content)=>content ? '<w:r>'+properties+'<w:t xml:space="preserve">'+escapeXml(content)+'</w:t></w:r>' : '';
  return {start:target.parent.start,end:target.parent.end,value:
    run(before)+'<w:fldSimple w:instr=" NUMPAGES " w:dirty="true">'+run(/^\d+$/.test(value)?value:'1')+'</w:fldSimple>'+run(after)};
}

function compactCover(xml, body, table, edits) {
  const rows=table.children.filter(node=>node.name==='w:tr');
  for (const [index,row] of rows.entries()) {
    const props=child(row,'w:trPr');
    const height=child(props,'w:trHeight');
    if (!child(props,'w:cantSplit')) {
      const position=height?.start ?? props?.close ?? row.open;
      const value='<w:cantSplit/>';
      if (props?.close===props?.open && props) edits.push({start:props.start,end:props.end,value:'<w:trPr>'+value+'</w:trPr>'});
      else edits.push({start:position,end:position,value:props ? value : '<w:trPr>'+value+'</w:trPr>'});
    }
    if (index!==0) continue;
    for (const cell of row.children.filter(node=>node.name==='w:tc')) {
      for (const paragraph of cell.children.filter(node=>node.name==='w:p')) {
        const properties=child(paragraph,'w:pPr');
        if (child(properties,'w:keepNext')) continue;
        const at=properties?.open ?? paragraph.open;
        if (properties?.open===properties?.end) {
          if (properties) edits.push({start:properties.start,end:properties.end,value:'<w:pPr><w:keepNext/></w:pPr>'});
          else edits.push({start:at,end:at,value:'<w:pPr><w:keepNext/></w:pPr>'});
        } else edits.push({start:at,end:at,value:'<w:keepNext/>'});
      }
    }
  }
  // Only compact empty cover paragraphs. Leave existing breaks, drawings and names in place.
  const blanks=body.children.slice(0,body.children.indexOf(table)).filter(node=>
    node.name==='w:p' && node.close>node.open && !node.children.some(part=>
      part.name!=='w:pPr' && (part.name!=='w:r' || part.children.some(run=>run.name!=='w:rPr' && (run.name!=='w:t' || run.text.trim())))) &&
      !child(child(node,'w:pPr'),'w:sectPr') && !child(child(node,'w:pPr'),'w:pageBreakBefore'));
  for (const paragraph of blanks.slice(-8)) {
    const properties=child(paragraph,'w:pPr');
    const spacing=child(properties,'w:spacing');
    const value='<w:spacing w:before="0" w:after="0" w:line="80" w:lineRule="exact"/>';
    if (spacing) edits.push({start:spacing.start,end:spacing.end,value});
    else if (properties?.close>properties?.open) edits.push({start:properties.close,end:properties.close,value});
    else if (properties) edits.push({start:properties.start,end:properties.end,value:'<w:pPr>'+value+'</w:pPr>'});
    else edits.push({start:paragraph.open,end:paragraph.open,value:'<w:pPr>'+value+'</w:pPr>'});
  }
  const after=body.children.slice(body.children.indexOf(table)+1);
  const first=after.find(node=>node.name==='w:p' && /^(?:一、|1[.、])?\s*目的[：:]/.test(paragraphValue(node).trim()));
  if (!first || after.slice(0,after.indexOf(first)).some(node=>child(child(node,'w:pPr'),'w:sectPr') ||
      xml.slice(node.start,node.end).includes('w:type="page"'))) return;
  const properties=child(first,'w:pPr');
  if (child(properties,'w:pageBreakBefore')) return;
  const value='<w:pageBreakBefore/>';
  const position=properties?.open ?? first.open;
  if (properties && properties.open===properties.end) edits.push({start:properties.start,end:properties.end,value:'<w:pPr>'+value+'</w:pPr>'});
  else edits.push({start:position,end:position,value:properties?value:'<w:pPr>'+value+'</w:pPr>'});
}

function paragraphValue(node) {
  return node.children.map(run=>child(run,'w:t')?.text || '').join('');
}

function draftMark(parts, cover, edits) {
  const relationships=parts['word/_rels/document.xml.rels'];
  if (!relationships) return;
  const ids=new Set();
  const stampSha='52bf18d6775f41d1fbdcbe681cbed8251cdd8fcb8dc7f9401db6ccbdf06f59f4';
  walkNodes(parseXml(relationships.toString('utf8')),node=>{
    if (node.local!=='Relationship' || !node.attrs.Target?.startsWith('media/')) return;
    const bytes=parts['word/'+node.attrs.Target];
    if (bytes && createHash('sha256').update(bytes).digest('hex')===stampSha) ids.add(node.attrs.Id);
  });
  if (!ids.size) return;
  for (const paragraph of cover) {
    if (paragraph.name!=='w:p') continue;
    for (const run of paragraph.children.filter(node=>node.name==='w:r')) {
      for (const media of run.children.filter(node=>['w:drawing','w:pict','mc:AlternateContent'].includes(node.name))) {
        let hasStamp=false, hasOther=false;
        walkNodes(media,node=>{
          const id=node.attrs['r:embed'] || node.attrs['r:id'];
          if (id && ids.has(id)) hasStamp=true;
          else if (id) hasOther=true;
        });
        if (hasStamp && !hasOther) edits.push({start:media.start,end:media.end,value:'<w:t>草稿 · 待审批</w:t>'});
      }
    }
  }
}

function fitLegacyFlowLabels(xml, table, edits) {
  walkNodes(table,node=>{
    if (node.name!=='mc:AlternateContent') return;
    const fallback=child(node,'mc:Fallback');
    const shape=child(child(fallback,'w:pict'),'v:rect') || child(child(fallback,'w:pict'),'v:shape') ||
      child(child(fallback,'w:pict'),'v:oval') || child(child(fallback,'w:pict'),'v:roundrect');
    const textbox=child(shape,'v:textbox');
    if (!textbox || !shape.attrs.style) return;
    let replacement=xml.slice(fallback.open,fallback.close);
    const textBoxXml=xml.slice(textbox.start,textbox.end);
    const branch=/^\s*[YN是是否否]\s*$/i.test(child(textbox,'w:txbxContent')?.children.flatMap(p=>
      p.children.map(run=>child(run,'w:t')?.text || '')).join('') || '');
    if (shape.name==='v:shape' && !branch) {
      const style=shape.attrs.style.replace(/z-index:(\d+)/,(_,z)=>'z-index:'+(Number(z)+1))
        .replace(/mso-wrap-style:[^;]+/,'mso-wrap-style:none');
      const standalone='<v:rect filled="f" stroked="f" style="'+escapeXml(style)+'">'+textBoxXml+'</v:rect>';
      replacement=replacement.replace(textBoxXml,'').replace('</w:pict>','</w:pict><w:pict>'+standalone+'</w:pict>');
    }
    edits.push({ start:node.start,end:node.end,value:replacement });
  });
}

function applyProcedureLayout(parts) {
  const name='word/document.xml';
  const xml=parts[name]?.toString('utf8');
  if (!xml) return parts;
  const body=child(child(parseXml(xml,true),'w:document'),'w:body');
  if (!body) return parts;
  const edits=[];
  const cover=body.children.slice(0,40);
  draftMark(parts,cover,edits);
  for (const paragraph of cover.filter(node=>node.name==='w:p')) {
    const field=coverPageField(xml,paragraph);
    if (field) edits.push(field);
  }
  const signature=cover.find(node=>node.name==='w:tbl' && node.children.some(row=>
    row.name==='w:tr' && new Set(row.children.filter(cell=>cell.name==='w:tc').map(cell=>{
      const text=[];
      walkNodes(cell,part=>{if (part.name==='w:t') text.push(part.text);});
      return signingRole(text.join(''));
    }).filter(Boolean)).size===3));
  if (signature && cover.slice(0,8).some(node=>node.name==='w:p' &&
      /^(?:人力资源|产品实现策划|产品质量先期策划|产品防护|合同评审|生产件批准)控制程序$/.test(compact(paragraphValue(node))))) {
    compactCover(xml,body,signature,edits);
  }
  for (const table of body.children.filter(node=>node.name==='w:tbl')) {
    const header=[];
    const row=child(table,'w:tr');
    if (row) walkNodes(row,node=>{if (node.name==='w:t') header.push(node.text);});
    if (/责任部门.*业务流程.*要点及记录/.test(compact(header.join('')))) fitLegacyFlowLabels(xml,table,edits);
  }
  if (!edits.length) return parts;
  return {...parts,[name]:Buffer.from(swapXml(xml,edits))};
}

function applyEdits(parts, template, edits, {manual = false, procedure = false, aligned = new Set(), zipComment = ''} = {}) {
  const byFile = new Map();
  for (const unit of template.units) {
    const value = edits.get(unit.id);
    const alignSignature = manual && unit.manualRole === 'managerSignature';
    const changes = value !== undefined && (value !== unit.text || alignSignature) ? unit.change(value,alignSignature) : [];
    if (procedure && unit.fit) changes.push(...unit.fit(value ?? unit.text));
    if (aligned.has(unit.id)) changes.push(...unit.alignToNext?.() || []);
    if (!changes.length) continue;
    if (!byFile.has(unit.name)) byFile.set(unit.name, []);
    byFile.get(unit.name).push(...changes);
  }
  const files = { ...parts };
  for (const {name,xml} of template.documents) {
    if (byFile.has(name)) files[name] = Buffer.from(swapXml(xml,byFile.get(name)));
  }
  return office.zipWrite(Object.entries(procedure ? applyProcedureLayout(files) : files).map(([name,data]) => ({name,data})),zipComment);
}

module.exports = { wordTemplate, xlsxTemplate, applyEdits, headingRole, validateSectionStructure };
