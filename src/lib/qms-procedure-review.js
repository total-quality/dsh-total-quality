'use strict';

function line(value) { return String(value || '').trim().replace(/[\r\n]+/g,'；').replace(/[。；;]+$/,''); }
function contains(text,value) { return text.replace(/\s+/g,'').includes(value.replace(/\s+/g,'')); }
const bareTitle = (title) => title.replace(/^(?:AAA|BBB|CCC|DDD)[-－_\s]+/i,'').trim();
function referenceKey(title) {
  return bareTitle(title).normalize('NFKC').replace(/\s+/g,'').replace(/[与及]/g,'和')
    .replace(/^产品质量先期策划控制程序$/,'产品实现策划控制程序');
}
function procedureReferences(text) {
  return [...text.matchAll(/《([^《》\r\n]{2,65}程序)》/g)].map(match => match[1]);
}

function supportingReferences(text) {
  return [...text.matchAll(/[《“]([^《》“”\r\n]{2,48}(?:程序|管理办法|实施办法|作业指导书|记录单|表))[》”]/g)]
    .map(match=>match[1]);
}

function safeguardRisk(text, facts) {
  const evidence = [facts.risks,facts.controls,facts.documents].filter(Boolean).join('\n');
  if (/量具校准台账|过程能力记录/.test(text) && /尚待补充|尚不齐全|缺少|未建立/.test(text) &&
      !/(?:当前|目前|尚未)[^。；\n]{0,25}(?:量具校准台账|过程能力记录)[^。；\n]{0,18}(?:不齐全|尚未建立|缺失)|(?:缺少|尚未建立)[^。；\n]{0,8}(?:量具校准台账|过程能力记录)/.test(evidence)) {
    const plan=/试行后[^。；\n]{0,35}(?:量具校准台账|过程能力记录)/.test(evidence)
      ? '调研计划在试行后补充相关记录，' : '';
    return text.replace(/部分记录(?:如|，如)?\s*(?:量具校准台账与过程能力记录|量具校准台账及过程能力记录)\s*(?:尚待补充完善|尚不齐全|缺少|未建立)/,
      plan+'量具校准台账与过程能力记录的完整性待企业确认');
  }
  if (/质量管理体系尚在建立与试行阶段/.test(text) && !/试行阶段|体系.{0,5}建立中/.test(evidence)) {
    return text.replace(/质量管理体系尚在建立与试行阶段[，,]管理经验有待积累/, '质量管理体系的运行阶段和运行记录待企业确认');
  }
  return text;
}

function reviewProcedure(units, edits, facts, document) {
  const {title = '', relatedProcedures = []} = document;
  const body = units.filter((unit) => unit.direct);
  const chart = units.filter((unit) => unit.flowChart);
  const pending = [];
  const text = (unit) => edits.get(unit.id) ?? unit.text;
  const set = (unit,value) => value === unit.text ? edits.delete(unit.id) : edits.set(unit.id,value);
  if (/风险和机遇|组织环境/.test(title)) {
    for (const unit of body) {
      const before=text(unit), after=safeguardRisk(before,facts);
      if (after!==before) {
        set(unit,after);
        pending.push('体系运行阶段、校准台账及过程能力记录按实际情况核实');
      }
    }
  }
  if (/产品防护|生产过程|检验和试验|产品标识|标识和可追溯|不合格品|交付与服务/.test(title) && facts.products) {
    const scope = body.find((unit) => /^\s*(?:(?:[一二三四五]+[、.]|\d+(?:\.\d+)*[.、\s]?)\s*)?(?:适用)?范围(?:\s*[:：]|[\s　]*$)/.test(unit.text));
    if (scope) {
      const paragraph = /\S.{0,10}[:：]\s*\S/.test(text(scope)) ? scope : body[body.indexOf(scope)+1];
      if (paragraph && !contains(text(paragraph),facts.products)) {
        set(paragraph,line(text(paragraph)) + '。本程序适用的企业产品包括' + line(facts.products) + '。');
      }
    } else if (!body.some((unit) => contains(text(unit),facts.products))) pending.push('适用产品请结合已保存的调研核对');
  }
  if (/产品防护|产品包装/.test(title)) {
    const controls = String(facts.processFlow || '').split(/→|->|⇒|；|\r?\n/).map(line)
      .filter((step) => /防护|防锈|封存|包装|交付|发货|运输|贮存|仓储/.test(step));
    const paragraph = body.find((unit) => /产品包装时|产品应在包装|产品贮存要做好|包装过程/.test(unit.text));
    if (controls.length && paragraph) {
      const missing = controls.filter((step) => !body.some((unit) => contains(text(unit),step)));
      if (missing.length) set(paragraph,line(text(paragraph))+'。本企业经调研确认的防护和交付工序包括：'+missing.join('、')+'。');
    }
  }
  if (/生产过程控制程序/.test(title) && facts.processFlow) {
    const steps = String(facts.processFlow).split(/→|->|⇒|；|\r?\n/).map(line).filter(Boolean);
    const chartText = chart.map(text).join(' ');
    const valid = (source) => steps.every(step => contains(source,step));
    const details = body.find(unit => /根据.{0,30}评审.{0,12}订单.{0,15}制定.{0,12}生产计划/.test(unit.text));
    if (steps.length >= 2 && !body.some(unit => valid(text(unit)))) {
      if (details) {
        const content=line(text(details));
        set(details,content+(/[：:]$/.test(content)?'':'。')+'本企业调研确认的生产顺序为：'+steps.join(' → ')+'。');
      }
      else pending.push('请核对正文所述生产步骤是否覆盖调研工序');
    }
    if (chart.length && !valid(chartText)) pending.push('流程图保留模板的判断与回退关系，请与正文的实际工序核对后发放');
  }
  if (/检验和试验/.test(title) && !/委托.{0,18}(?:产品|样品).{0,12}(?:检测|检验|试验)|外包.{0,12}(?:产品|样品).{0,12}(?:检测|检验|试验)/.test(facts.outsourced || '')) {
    const paragraph = body.find((unit) => /公司无法检[测验].{0,45}(?:委托|供方)/.test(unit.text));
    if (paragraph) {
      const prefix = /^\s*\d+(?:\.\d+)*[.、\s]*/.exec(paragraph.text)?.[0] || '';
      const none = /^(?:无|没有|不外包)$/.test(line(facts.outsourced));
      set(paragraph,prefix + (none ? '本企业当前无外包过程。新增委托前须确认委托范围、机构资质和所需报告。'
        : '企业内部无法完成的检验和试验项目，实施前须确认委托范围、机构资质和所需报告。具体委托情况待企业确认。'));
      if (!none) pending.push('外部检验或试验的委托情况待确认');
    }
  }
  if (relatedProcedures.length) {
    const known = new Set(relatedProcedures.map(referenceKey));
    const unknown = new Set();
    for (const unit of units) {
      const original = text(unit);
      if (!unit.flowChart) {
        const corrected = original.replace(/《([^《》\r\n]{2,65}程序)》\s*待确认[（(]模板引用[，,][^）)]{1,65}[）)]/g,
          (match,name) => known.has(referenceKey(name)) ? '《'+name+'》' : match);
        if (corrected!==original) set(unit,corrected);
      }
      for (const name of procedureReferences(text(unit))) if (!known.has(referenceKey(name))) unknown.add(name);
    }
    if (unknown.size) pending.push('请核对关联企业文件是否适用：'+[...unknown].join('、'));
  }
  return [...new Set(pending)];
}

module.exports = {reviewProcedure, bareTitle, procedureReferences, supportingReferences, referenceKey};
