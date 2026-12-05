'use strict';

const normalize = (text) => String(text ?? '').normalize('NFKC').replace(/\s+/g,'');
const singleLine = (text) => String(text ?? '').trim().replace(/[\r\n]+/g,'；').replace(/[。；;]+$/,'');
const qualityTerms = /(?:合格率|不良率|及时率|满意度|通过率|PPM|达成率|交付率|质量损失)/i;
const attachmentTitle = /^\s*附件\s*([一二三四五六七八九十百\d]+)\s*(?:[、：:．.)）\-]\s*|\s+)(.+?)\s*$/;
const processRelation = /(?:过程.{0,12}(?:顺序|相互|分类关系|关联)|过程关系|流程(?:顺序|关系))/;
const dateOnly = /^\s*[\d\s]*年\s*[\d\s]*月\s*[\d\s]*日\s*$/;
const filledDate = /^\d{4}年\d{1,2}月\d{1,2}日$/;
const processLabel = /^\s*[CMS]\d+\s*[^；。]{1,25}过程\s*$/;
const processList = /^\s*[CMS]\d+\s*[^。；]*过程(?:[；;]\s*[CMS]\d+\s*[^。；]*过程)+[。；;\s]*$/;
const c2Design = /\bC2\s*(?:产品)?设计(?:与|和|及)?开发(?:管理|控制)?过程/g;
const designLabel = /^\s*(?:产品)?设计(?:与|和|及)?开发(?:管理|控制)?过程\s*$/;
const processName = '制造过程设计';

function hasProcessKey(unit) {
  if (unit.kind !== '表格') return false;
  const text = normalize(unit.text);
  if (/^[CMS]\d+$/i.test(text)) return true;
  const cells = (unit.context || '').split('|').map(normalize);
  return /^\d+$/.test(text) && text === cells[0] && /^[CMS]\d+$/i.test(cells[1] || '');
}

function hasProcessName(unit) {
  return processLabel.test(unit.text) || processList.test(unit.text) ||
    unit.kind === '表格' && /(?:^|\|)\s*C2\s*\|/.test(unit.context || '') && designLabel.test(unit.text);
}

function profileText(facts) {
  const summary = [
    facts.company,
    facts.addr && '公司地址为' + singleLine(facts.addr),
    !facts.addr && facts.geo && singleLine(facts.geo),
    facts.products && '质量管理体系覆盖' + singleLine(facts.products),
    facts.area && '占地面积' + singleLine(facts.area) + '平方米',
    facts.building && '建筑面积' + singleLine(facts.building) + '平方米',
  ].filter(Boolean);
  const capability = [
    facts.staff && '现有正式员工' + singleLine(facts.staff) + '人',
    facts.techStaff && (facts.staff ? '其中' : '') + '管理技术人员' + singleLine(facts.techStaff) + '人',
    facts.equipment && '主要生产和检验设备包括' + singleLine(facts.equipment),
  ].filter(Boolean);
  return [summary,capability].filter(row => row.length).map(row => row.join('，') + '。').join('');
}

function goalItems(input) {
  return String(input || '').split(/[\r\n；;。]+/).flatMap(section => section.split(
    /[，,、](?=\s*(?!(?:由|按|每|统计|责任|周期|适用))(?:(?:管理评审|内部审核)|[^，,、]{0,21}(?:合格率|不良率|及时率|通过率|满意度|PPM|达成率|交付率|质量损失)\s*(?:[≥≤<>＝=]|\d)))/i,
  )).map(text => text.trim()).filter(Boolean);
}

function qualifyTarget(text) {
  const meta = [];
  const cadence = /每(?:批|日|周|月|季|半?年)|(?:日|周|月|季|年度|半年)(?:度|统计|汇总|考核|评审)|按(?:批次|日|周|月|季|半年|年)|(?:年内|年度|季度|月度)\s*[一二三四五六七八九十\d]+\s*次/;
  const ownership = /由[^，。；]{1,40}(?:负责|统计|汇总|复核|跟踪|考核|组织|记录|执行)|(?:责任部门|责任人|负责部门|统计部门|统计人)\s*[:：]?\s*\S|(?:部|科|组|班|中心|车间)(?:每(?:批|日|周|月|季|半?年))?(?:统计|汇总|复核|考核)/;
  if (/管理评审|内部审核/.test(text) && !qualityTerms.test(text)) {
    if (!cadence.test(text)) meta.push('执行周期');
    if (!ownership.test(text)) meta.push('责任部门');
  } else if (qualityTerms.test(text)) {
    const unclear = /^(?:\d+[、.．)）]\s*)?(?:一次(?:合格率|通过率|通过合格率|交验合格率)|通过合格率)/.test(text);
    if (unclear && !/(?:适用|工序|对象|产品|范围|环节)/.test(text)) meta.push('适用工序或统计对象');
    if (!cadence.test(text)) meta.push('统计周期');
    if (!ownership.test(text)) meta.push('责任部门');
  }
  return meta.length ? text + '（' + meta.join('、') + '待确认）' : text;
}

function reviewManual(units, edits, facts, {date, certification}) {
  const unresolved = [];
  const textOf = (unit) => edits.get(unit.id) ?? unit.text;
  const set = (unit, value) => {
    if (value === unit.text) edits.delete(unit.id);
    else edits.set(unit.id,value);
  };
  const body = units.filter(unit => unit.direct || (unit.kind === '正文' && unit.direct === undefined));
  const has = (text,value) => Boolean(value) && normalize(text).includes(normalize(value));

  const profile = body.find(unit => unit.manualRole === 'profile');
  const profileTitle = body.find(unit => unit.manualRole === 'profileTitle');
  if (profileTitle) set(profileTitle,profileTitle.text);
  if (profile) {
    const summary = profileText(facts);
    if (summary) set(profile,summary);
  }
  if (profileTitle && (!profile || !textOf(profile).trim())) unresolved.push('企业概况未写入原章节');

  const goals = body.filter(unit => unit.manualRole === 'goal');
  const goalsTitle = body.find(unit => unit.manualRole === 'goalsTitle');
  if (goalsTitle) set(goalsTitle,goalsTitle.text);
  if (goals.length) {
    const targets = goalItems(facts.objective).map(qualifyTarget);
    if (!targets.length) {
      targets.push('质量目标、统计口径和责任部门待企业确认。');
      unresolved.push('质量目标未填写');
    }
    goals.forEach((unit,index) => set(unit,index === goals.length-1 ? targets.slice(index).join('；') : (targets[index] || '')));
    if (targets.some(text => text.endsWith('待确认）'))) unresolved.push('质量目标的适用对象、统计周期或责任部门');
  }
  if (goalsTitle && facts.objective && !goals.length) unresolved.push('质量目标尚需核对模板中的填写位置');

  const quality = !/ISO\s*(?:14001|45001)/i.test(certification || '');
  const excludesProduct = quality && /^(?:无|不承担|不适用|否)$/.test(String(facts.design || '').trim());
  const designDetails = '本公司不承担产品设计和开发，相关产品设计要求不适用。制造过程设计、评审、验证及变更控制仍纳入本体系。';
  const applicability = body.find(unit => /^\s*(?:无删减|无排除|本标准的所有条款均适用|全部条款适用)[。\s]*$/.test(unit.text) ||
    /^(?:\d+(?:\.\d+)*\s*)?(?:适用性(?:说明)?|覆盖的体系要求)[：:]/.test(unit.text.trim()));
  if (excludesProduct && applicability) {
    const label = /^\s*((?:\d+(?:\.\d+)*\s*)?(?:适用性(?:说明)?|覆盖的体系要求)[：:])/.exec(applicability.text);
    set(applicability,(label?.[1] || '') + designDetails);
  }
  if (quality && !facts.design && applicability) unresolved.push('产品设计责任及体系条款适用性');
  if (excludesProduct) {
    for (const unit of units) {
      const splitLabel = unit.kind === '表格' && /(?:^|\|)\s*C2\s*\|/.test(unit.context || '') &&
        designLabel.test(unit.text);
      const text = hasProcessName(unit) ? unit.text : textOf(unit);
      const next = splitLabel ? processName : text.replace(c2Design,'C2 ' + processName);
      if (next !== textOf(unit)) set(unit,next);
    }
    const start = body.findIndex(unit => /^\s*C2\s*(?:产品)?设计(?:与|和|及)?开发(?:管理|控制)?过程\s*$/.test(unit.text));
    const next = start < 0 ? -1 : body.findIndex((unit,index) => index > start && /^\s*[CMS]\d+\s*[^；;]{1,26}过程\s*$/.test(unit.text));
    const process = start < 0 ? [] : body.slice(start+1,next < 0 ? start+75 : next);
    const description = process.find(unit => /过程定义了.{0,55}(?:工艺设计|过程设计开发).{0,45}管理要求/.test(unit.text));
    if (description) {
      set(description,designDetails + '本过程覆盖工艺分析、工艺设计、评审、验证及适用的工装设计。');
    }
    const owner = process.find(unit => /^\s*过程所有者\s*[:：]/.test(unit.text));
    if (owner) {
      const department = (facts.orgs || []).find(row => row.dept && /工艺|工程|技术|研发/.test(row.duty || row.dept));
      const current = textOf(owner);
      if (department) {
        const duty = department.owner ? department.dept + '（' + department.owner + '）' : department.dept + '负责人';
        if (!has(current,department.dept)) set(owner,'过程所有者：' + duty);
      } else if (!(facts.orgs || []).some(row => has(current,row.dept) && has(facts.roles,row.dept))) {
        set(owner,'过程所有者：待确认制造过程设计的责任部门');
        unresolved.push('制造过程设计的责任部门');
      }
    }
    if (!applicability && !description) unresolved.push('产品设计不适用的说明未定位到原章节');
  }

  const scope = body.find(unit => /^\s*位于.{0,160}的所有(?:办公|制造现场|生产)/.test(unit.text) ||
    /^\s*(?:体系适用范围|体系覆盖范围)[：:]/.test(unit.text));
  if (scope && facts.scope && !has(textOf(scope),facts.scope)) set(scope,'体系适用范围：' + singleLine(facts.scope) + '。');

  for (const [field,label,pattern] of [
    ['externalSupport','外部支持职能',/^\s*(?:无外部支持职能|外部支持职能\s*[:：])/],
    ['externalSites','外部生产场所',/^\s*(?:无外部生产场所|外部生产场所\s*[:：])/],
    ['outsourced','外包过程',/^\s*(?:2\.4\s*)?(?:本公司|公司的?)?外包过程(?:为)?\s*[:：]/],
  ]) {
    const slot = body.find((unit) => pattern.test(unit.text));
    if (!slot) continue;
    const section = /^\s*(\d+(?:\.\d+)*\s*)/.exec(slot.text)?.[1] || '';
    const fact = singleLine(facts[field]);
    set(slot,section + (section && !/\s$/.test(section) ? ' ' : '') + label + '：' + (fact || '待企业确认') + '。');
    if (!fact) unresolved.push(label + '待确认');
  }

  const attachments = body.flatMap(unit => {
    const match = attachmentTitle.exec(unit.text);
    return match ? [{number:match[1],title:match[2].trim(),unit}] : [];
  });
  for (const item of attachments) set(item.unit,item.unit.text);
  const relationAttachment = attachments.find(item => processRelation.test(item.title));
  const relation = body.find(unit => !attachmentTitle.test(unit.text) &&
    /确定过程顺序及相互作用|过程顺序及相互关系|过程顺序及其相互作用/.test(unit.text));
  if (relation) {
    const original = textOf(relation).trim();
    const listPrefix = /^(?:[a-zA-Z][)）.、]|[①②③④⑤]|\d+(?:\.\d+)*[、.)）])\s*/.exec(original)?.[0] || '';
    const references = [...original.matchAll(/附件\s*([一二三四五六七八九十百\d]+)/g)].map(match => match[1]);
    const title = relationAttachment ? '附件' + relationAttachment.number + '《' + relationAttachment.title.replace(/^《|》$/g,'') + '》' : '';
    const correct = title && normalize(original).includes(normalize(title)) && references.every(number => number === relationAttachment.number);
    let value = correct ? original : listPrefix + '确定质量管理体系各过程的顺序及相互作用' +
      (title ? '，过程分类及相互关系见' + title : '') + '。';
    if (facts.processFlow && !has(value,facts.processFlow)) value = singleLine(value) + '。主要过程：' + singleLine(facts.processFlow) + '。';
    const roles = facts.roles || (facts.orgs || []).filter(row => row.dept && row.duty).map(row => row.dept + '（' + row.duty + '）').join('、');
    if (roles && !has(value,roles)) value = singleLine(value) + '。相关职责与交接：' + singleLine(roles) + '。';
    set(relation,value);
    if (references.length && !relationAttachment) unresolved.push('原模板中的过程关系附件未找到对应标题');
  }

  for (const unit of body) {
    if (unit.manualRole === 'managerSignature') {
      const original = textOf(unit).trim();
      edits.set(unit.id,facts.gm ? '总经理：' + singleLine(facts.gm) : original);
    }
    if (!dateOnly.test(unit.text)) continue;
    const target = (date || textOf(unit)).replace(/\s+/g,'');
    if (filledDate.test(target)) set(unit,target);
  }
  return unresolved;
}

module.exports = { reviewManual, hasProcessName, hasProcessKey };
