'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const office = require('../src/lib/office');
const editor = require('../src/lib/qms-template-editor');
const { compile, companyPrefix } = require('../src/lib/qms-compile');
const { adapt, documentDate } = require('../src/lib/qms-word');
const { collectReferences } = require('../src/lib/qms-jobs');

test('family-specific active manuals outrank newer generic manuals',async()=>{
  const {Readable} = require('node:stream');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qip-qms-specialized-'));
  const library = require('../src/lib/company-library').open(dir);
  try {
    const upload = (name,text,options)=>library.upload('quality-manuals',name,Readable.from([office.docxWrite([{type:'p',text}])]),options);
    const specific = await upload('AAA-IATF16949质量手册.docx','IATF 专用手册',{createdAt:'2026-11-15T00:00:00.000Z'});
    await upload('通用管理手册.docx','通用模板');
    const templates = require('../src/lib/qms-templates').createTemplateLibrary(path.join(dir,'templates'),()=>library);
    const selection = templates.select('manual',{certs:['IATF 16949']},'AAA');
    assert.equal(selection.plan[0].id,specific.document.id);
  } finally { library.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});

test('dispersion excursions affect SPC status, retain their values and map to the subgroup',()=>{
  const spc = require('../src/lib/spc');
  const rows = spc.syntheticRows(null,Array.from({length:10},(_,i)=>i===9 ? [10,-10] : [1,-1]));
  const result = spc.chartFor(rows,'Xbar-R');
  const data = require('../src/tools/data');
  assert.equal(result.status,'失控');
  assert.deepEqual(result.hits.filter(hit=>hit.series==='dispersion').map(hit=>hit.indexes),[[9]]);
  const rule = data.ruleView({id:'test'},7,result).判异结果.find(hit=>hit.图别==='R 极差图');
  assert.deepEqual(rule.涉及值,[20]);
  const chart=data.chartView({id:'test'},7,rows,result);
  assert.equal(chart.波动图.点位明细.at(-1).超限,true);
  assert.equal(chart.点位明细.at(-1).判异,false);
});

test('risk scan identifies each chart when rule 1 hits both I and MR', () => {
  const store = require('../src/lib/store');
  const { registry } = require('../src/agent');
  const previous = store.db;
  const charId = 'SPC-TEST';
  try {
    store.db = {
      ...previous,
      spcChars: [{ id: charId, name: '测试特性', controlMethod: 'I-MR', workshop: '测试车间', model: '测试产品' }],
      measurements: Array.from({ length: 9 }, (_, i) => ({
        id: String(i),
        charId,
        ts: new Date(Date.UTC(2026, 10, 29, 12, 0, i)).toISOString(),
        value: i === 4 ? 12 : 10 + (i % 3) * 0.01,
      })),
      defects: [],
      projects: [],
      issues: [],
    };
    const result = registry.get('aqi_risk_scan').run({ days: 7, asOf: '2026-11-30T12:00:00.000Z' });
    assert.equal(result.风险总数, 1);
    assert.equal(result.A级风险, 1);
    assert.equal(result.风险清单[0].描述, '命中 2 项判异：I 图准则 1、MR 图准则 1');
  } finally {
    store.db = previous;
  }
});

function packageOf(files) {
  return office.zipWrite(Object.entries(files).map(([name,data]) => ({name,data})));
}
function response(edits, finishReason = 'stop') {
  return { text:JSON.stringify({edits}), model:'验收模型', finishReason };
}
const run = (text) => '<w:r><w:t>'+text+'</w:t></w:r>';
const para = (text) => '<w:p>'+run(text)+'</w:p>';
const xml = (parts,name) => parts[name].toString('utf8');

test('procedure review protects section headings, pagenums, and unverified operating facts', async () => {
  const source=office.docxWrite([
    {type:'p',text:'总 页 次：5'},
    {type:'p',text:'5.4.15按作业指导书执行。'},
    {type:'p',text:'5.5.16对所有过程进行确认。'},
    {type:'p',text:'5.5 过程检验'},
    {type:'p',text:'六、相关文件：'},
    {type:'p',text:'B. 需核对各项过程记录；'},
  ]);
  const parts=office.zipRead(source);
  const template=editor.wordTemplate(parts);
  const llm={async complete({user}) {
    const {locations}=JSON.parse(user);
    return response(locations.flatMap(unit=>{
      if (unit.text==='六、相关文件：') return [{id:unit.id,new_text:'5.6.1重写上一条。'}];
      if (unit.text.startsWith('B. ')) return [{id:unit.id,new_text:'B. 部分记录如量具校准台账与过程能力记录尚待补充完善；'}];
      return [];
    }));
  }};
  const facts={documents:'试行后补充量具校准台账与过程能力记录。'};
  const planned=await compile(llm,facts,{title:'风险和机遇的应对控制程序',kind:'procedure',format:'docx'},template.units,new AbortController().signal);
  const output=office.zipRead(editor.applyEdits(parts,template,planned.edits,{procedure:true}));
  const content=editor.wordTemplate(output).units.map(u=>u.text).join('\n');
  assert.match(content,/六、相关文件/);
  assert.match(content,/5\.4\.16对所有过程/);
  assert.doesNotMatch(content,/重写上一条|尚待补充完善/);
  assert.match(content,/调研计划在试行后补充相关记录.*完整性待企业确认/);
  assert.match(xml(output,'word/document.xml'),/w:fldSimple w:instr=" NUMPAGES "/);
  assert(planned.unresolved.some(item=>item.includes('台账')));
});

test('program package records generated, available, and missing references separately', () => {
  const procedure={title:'AAA-生产过程控制程序',referenceTitles:['内部审核控制程序','控制计划管理办法','成品检验记录表'],
    review:[],reviewItems:[],content:''};
  const audit={title:'AAA-内部审核控制程序'};
  const attachments=collectReferences([procedure,audit],{findSupporting(titles) {
    assert.deepEqual(titles,['控制计划管理办法','成品检验记录表']);
    return new Map([['控制计划管理办法',{id:'test-id',name:'控制计划管理办法.pdf',revision:'B',path:'体系文件 / 三层次文件',bytes:Buffer.from('test fixture')}]]);
  }},{},'AAA');
  assert.equal(attachments.size,1);
  assert.deepEqual(procedure.references.map(ref=>ref.state),['generated','included','unavailable']);
  assert.equal(procedure.references[1].revision,'B');
  assert.match(procedure.reviewItems.join('\n'),/成品检验记录表/);
  assert.doesNotMatch(procedure.reviewItems.join('\n'),/控制计划管理办法/);
});

test('manual and procedure keep template headings and reject appended chapters and replaced titles', async () => {
  const body='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+
    '<w:p><w:pPr><w:pStyle w:val="cnTitle"/></w:pPr>'+run('现场组织')+'</w:p>'+
    para('二、范围：适用于模板产品。')+para('根据实际情况统计。')+para('六、相关文件：')+'</w:body></w:document>';
  const styles='<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="cnTitle"><w:name w:val="heading 1"/></w:style></w:styles>';
  const parts=office.zipRead(packageOf({'word/document.xml':body,'word/styles.xml':styles}));
  const template=editor.wordTemplate(parts);
  const config={title:'质量文件',format:'docx'};
  const llm={async complete({user}) {
    const {locations}=JSON.parse(user);
    return response(locations.map(row=>({id:row.id,new_text:
      row.text==='现场组织'?'改写标题':row.text.startsWith('二、范围')?'二、范围：适用于轴套。':
        row.text.startsWith('根据')?'第八章 补充说明':'覆盖相关文件'})));
  }};
  for (const kind of ['manual','procedure']) {
    const plan=await compile(llm,{}, {...config,kind},template.units,new AbortController().signal);
    const output=editor.applyEdits(parts,template,plan.edits);
    editor.validateSectionStructure(template,output);
    assert.match(xml(office.zipRead(output),'word/document.xml'),/二、范围：适用于轴套。/);
    assert.doesNotMatch(xml(office.zipRead(output),'word/document.xml'),/改写标题|覆盖相关文件|第八章/);
  }
  const overwritten=editor.applyEdits(parts,template,new Map([[template.units[0].id,'标题被覆盖。']]));
  assert.throws(()=>editor.validateSectionStructure(template,overwritten),/章节结构或标题发生变化/);
  const appended=packageOf({'word/document.xml':body.replace('</w:body>',para('第八章 补充说明')+'</w:body>'),'word/styles.xml':styles});
  assert.throws(()=>editor.validateSectionStructure(template,appended),/正文段落和表格顺序/);
});

test('model chooses original body, table, textbox and header positions with no layout rebuild', async () => {
  const cover = '文件编号：AAA-XZ-1-00';
  const oldProcess = '8.5 粗车后焊接，模板企业直接放行。';
  const body = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    para(cover) + para('2.1 公司概况') + '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr></w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>8.5 粗车后焊接，</w:t></w:r>'+run('模板企业直接放行。')+'</w:p>' +
    '<w:tbl><w:tr><w:tc>'+para('审 核')+'</w:tc><w:tc>'+para('质量方针')+'</w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>原审批人</w:t></w:r></w:p></w:tc><w:tc>'+para('模板质量方针')+'</w:tc></w:tr></w:tbl>' +
    '<w:p><w:r><w:drawing><w:txbxContent>'+para('旧制造部')+'</w:txbxContent></w:drawing></w:r></w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>'+run('目录原条目')+'</w:p>'+
    para('标准 IATF16949:2016')+'<w:sectPr><w:pgSz w:w="11906"/></w:sectPr></w:body></w:document>';
  const header = '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'+para('AAA 企业质量手册')+'<w:p><w:fldSimple w:instr="PAGE">'+run('1')+'</w:fldSimple></w:p></w:hdr>';
  const original = office.zipRead(packageOf({'word/document.xml':body,'word/header1.xml':header,'word/media/image1.png':Buffer.from('media bytes')}));
  const template = editor.wordTemplate(original);
  assert(!template.units.some(unit => unit.text==='目录原条目'));
  assert(!template.units.some(unit => unit.text==='1'));
  const captured=[];
  const facts = {company:'澄光精密有限公司',products:'制动轴套',processFlow:'粗车 → 精磨 → 终检',
    policy:'尺寸受控，批次可追溯',mgmtRep:'测试审核'};
  const llm = { async complete({user}) {
    const request = JSON.parse(user);
    captured.push(request);
    return response(request.locations.flatMap((unit) => {
      const values = {
        [oldProcess]:'8.5 粗车后送精磨，终检合格后由检验员签字放行。',
        '原审批人':'测试审核', '模板质量方针':'尺寸受控，批次可追溯', '旧制造部':'精工制造部',
        'AAA 企业质量手册':'澄光精密有限公司质量手册',
      };
      const text = unit.text || (/公司概况/.test(unit.context) ? unit.context : '');
      const new_text = values[text] || (!unit.text && /公司概况/.test(unit.context) ? '澄光精密有限公司制造制动轴套。主要工序为粗车、精磨、终检。' : '');
      return new_text ? [{id:unit.id,new_text}] : [];
    }));
  }};
  const plan = await compile(llm,facts,{kind:'manual',format:'docx',prefix:'CG'},template.units,new AbortController().signal);
  assert.equal(plan.complete,true);
  assert.equal(plan.unresolved.length,0);
  assert(captured.some(request=>request.locations.some(unit=>unit.kind==='文本框')));
  const output = office.zipRead(editor.applyEdits(original,template,plan.edits));
  const revised = xml(output,'word/document.xml');
  assert.match(revised,/CG-XZ-1-00/);
  assert.match(revised,/精磨，终检合格/);
  assert.doesNotMatch(revised,/模板企业直接放行/);
  assert.match(revised,/澄光精密有限公司，质量管理体系覆盖制动轴套/);
  assert.match(revised,/测试审核/);
  assert.match(revised,/<w:txbxContent>[\s\S]*?精工制造部[\s\S]*?<\/w:txbxContent>/);
  assert.match(revised,/<w:sectPr><w:pgSz w:w="11906"\/><\/w:sectPr>/);
  assert.equal((revised.match(/<w:p(?=[ >])/g)||[]).length,(body.match(/<w:p(?=[ >])/g)||[]).length);
  assert.match(xml(output,'word/header1.xml'),/澄光精密有限公司质量手册/);
  assert.match(xml(output,'word/header1.xml'),/<w:fldSimple w:instr="PAGE">/);
  assert.deepEqual(output['word/media/image1.png'],original['word/media/image1.png']);
});

test('length cutoffs trigger recovery, and invalid edits leave earlier valid changes intact', async () => {
  const units = ['模板范围','原装箱描述','交接记录','标准 ISO 9001:2015'].map((text,id) =>
    ({ id:id+1,text,kind:'正文',label:'正文',context:'' }));
  let count=0;
  const llm = { async complete({user}) {
    count++;
    const request = JSON.parse(user);
    if(count===1) return response([], 'length');
    if(!request.review) return response([
      {id:1,new_text:'轴套适用范围'}, {id:2,new_text:''}, {id:4,new_text:'ISO 9001:1900'},
    ]);
    return response([{id:2,new_text:'轴套装箱前确认标识和防锈'},{id:4,new_text:'标准 ISO 9001:2015'}]);
  }};
  const result = await compile(llm,{}, {kind:'procedure',format:'docx'},units,new AbortController().signal);
  assert.equal(count,3);
  assert.equal(result.complete,true);
  assert.deepEqual([...result.edits.entries()],[[1,'轴套适用范围'],[2,'轴套装箱前确认标识和防锈']]);
});

test('repair preserves the implementation date, equivalent item numbers and split Word sentences', async () => {
  const entries=['本《质量手册》从    2026年6月27日起正式实施。','1 ）对产品发运的风险评估',
    '3.        5.3.4.5.1提高全体员工的质量意识；','5.3.4.5.2顾客风险；',
    '5.3.5.1.4其他特种人员取得合格证书后，方','可担任。','6.2批准后执行 ISO 9001:2015',' 2026年6月27日'];
  const body=entries.map((text,i)=>[2,3].includes(i)
    ? '<w:p><w:pPr><w:ind '+(i===2?'w:hanging="1200"':'w:firstLine="1920"')+'/></w:pPr>'+run(text)+'</w:p>'
    : para(text)).join('');
  const input={'word/document.xml':Buffer.from('<w:document><w:body>'+body+'</w:body></w:document>')};
  const template=editor.wordTemplate(input);
  let attempts=0;
  const llm={async complete({user}) {
    const {locations,review}=JSON.parse(user);
    if(review) {
      attempts++;
      if(attempts===1) {
        assert(review[0].reasons.some(reason=>reason.includes('标准')));
        return response([]);
      }
      assert(review[0].reasons.some(reason=>reason.includes('没有处理')));
      return response([{id:locations[0].id,new_text:locations[0].text}]);
    }
    return response(locations.map(({id,text},i)=>({id,new_text:({
      0:'本《质量手册》从昨天开始实施。',
      1:'（1）按实际发运过程作风险评估',
      2:'5.3.4.5.1按照岗位要求培训质量意识；',
      3:text,
      4:'5.3.5.1.4其他特种人员按有关规定参加培训并持证后，方可担任。',
      5:'可直接上岗。',
      6:'6.2批准后执行 ISO 9001:1900',
      7:'2025年12月31日',
    })[i]})));
  }};
  const result=await compile(llm,{}, {kind:'procedure',format:'docx',date:'2026年6月27日'},template.units,new AbortController().signal);
  assert.equal(result.complete,true);
  assert.equal(attempts,2);
  const parts=office.zipRead(editor.applyEdits(input,template,result.edits,{aligned:result.aligned}));
  assert.match(xml(parts,'word/document.xml'),/<w:ind w:firstLine="1920"\/>[\s\S]{0,90}>5\.3\.4\.5\.1按照岗位要求/);
  const output=editor.wordTemplate(parts).units.map(unit=>unit.text);
  assert.match(output[0],/2026年6月27日/);
  assert.match(output[1],/^1 ）按实际发运过程作风险评估$/);
  assert.match(output[2],/^5\.3\.4\.5\.1按照岗位要求培训质量意识；$/);
  assert.equal(output.filter(text=>text.includes('可担任')).length,1);
  assert(!output.some(text=>text.includes('可直接上岗')));
  assert(output.at(-2).includes('ISO 9001:2015'));
  assert.equal(output.at(-1).trim(),'2026年6月27日');
});

test('procedure model adapts body without changing flow connections, revision history or known references', async () => {
  const tableRow = (cells) => '<w:tr>'+cells.map((cell,index) => '<w:tc>'+
    (index===1 ? '<w:tcPr><w:tcW w:w="900" w:type="dxa"/></w:tcPr>' : '')+cell+'</w:tc>').join('')+'</w:tr>';
  const layout = '<w:tbl>'+tableRow(['过程流程图','权责部门','支持性文件','过程输出/输入表格'].map(para))+
    tableRow(['<w:p><w:r><w:pict><v:group><v:shape id="a"><v:textbox><w:txbxContent>'+para('首件检验')+
      '</w:txbxContent></v:textbox></v:shape><v:line id="ng"/><v:shape id="b"><v:textbox><w:txbxContent>'+para('NG')+
      '</w:txbxContent></v:textbox></v:shape></v:group></w:pict></w:r></w:p>',para('制造部'),para('不合格品控制程序'),para('首件检验记录')])+'</w:tbl>';
  const parts = {'word/document.xml':Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:body>'+
    para('版本版次：A/0')+para('制定日期：')+para('  年  月  日')+para('修改日期：')+para('  年  月  日')+
    para('二、范围：适用于本企业的制造过程。')+para('制造部根据经评审的顾客订单制定生产计划。')+
    para('6.1 参见《设备设施控制程序》。')+para('6.2 参见《顾客特殊要求管理程序》。')+
    para('八、作业流程图：')+layout+'</w:body></w:document>')};
  const date='2025年5月26日';
  const input=office.zipRead(adapt(parts,{kind:'procedure',date,departmentMap:{制造部:'精工组'}}).bytes);
  const template=editor.wordTemplate(input);
  const flowUnits=template.units.filter(unit=>unit.flowChart);
  assert(flowUnits.some(unit=>unit.text==='NG'));
  assert(flowUnits.some(unit=>unit.text==='精工组'));
  assert(flowUnits.some(unit=>unit.text==='支持性文件'));
  const reviewed=[];
  const model={async complete({user}) {
    const {locations,review}=JSON.parse(user);
    reviewed.push(...locations.filter(unit=>unit.protected));
    return response(locations.flatMap(unit=>{
      if (unit.protected) return [{id:unit.id,new_text:'发货交付'}];
      if (unit.text.startsWith('二、范围')) return [{id:unit.id,new:'二、范围：适用于精密轴套的制造和交付。'}];
      if (unit.text.startsWith('6.1')) return [{id:unit.id,new_text:review?'6.1 参见《设备设施控制程序》待确认（模板引用，本企业程序文件清单待核对）。':'6.1 按《虚构检验程序》执行。'}];
      return [];
    }));
  }};
  const draft=await compile(model,{company:'青羽审查企业',products:'精密轴套',processFlow:'粗车 → 精磨 → 终检'},
    {kind:'procedure',format:'docx',title:'AAA-生产过程控制程序',date,relatedProcedures:['AAA-设备设施控制程序']},
    template.units,new AbortController().signal);
  const output=xml(office.zipRead(editor.applyEdits(input,template,draft.edits)),'word/document.xml');
  assert(draft.complete);
  assert(reviewed.some(unit=>unit.text==='八、作业流程图：'));
  assert.match(output,/八、作业流程图：/);
  const prefilledLayout=/<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml(input,'word/document.xml'))[0];
  assert(output.includes(prefilledLayout));
  assert.match(output,/适用于精密轴套的制造和交付/);
  assert.match(output,/粗车 → 精磨 → 终检/);
  assert.match(output,/制定日期：<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t[^>]*> *2025年5月26日/);
  assert.match(output,/修改日期：<\/w:t><\/w:r><\/w:p><w:p><w:r><w:t>  年  月  日/);
  assert.match(output,/《设备设施控制程序》。/);
  assert.doesNotMatch(output,/发货交付|虚构检验程序|模板引用，本企业程序文件清单待核对/);
  assert(draft.unresolved.some(message=>message.includes('判断与回退关系')));
  assert(draft.unresolved.some(message=>message.endsWith('顾客特殊要求管理程序')));
  const fitted=office.zipRead(editor.applyEdits(input,template,draft.edits,{procedure:true}));
  assert.match(xml(fitted,'word/document.xml'),/<w:sz w:val="20"\/><\/w:rPr><w:t[^>]*>精工组/);
  assert.deepEqual(editor.wordTemplate(fitted).units.map(unit=>unit.text),
    editor.wordTemplate({'word/document.xml':Buffer.from(output)}).units.map(unit=>unit.text));
});

test('manual review reconciles profile, process scope, objectives, references and signature layout', async () => {
  const body = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    para('公司质量总目标') + para('顾客满意度 ≥90分') + para('交货合格率 ≥96%') + para('交货产品PPM值 ≤1000PPM') +
    '<w:p><w:pPr><w:ind w:firstLine="6960"/></w:pPr>'+run('总经理：原批准人')+'</w:p>' +
    '<w:p><w:pPr><w:jc w:val="right"/></w:pPr>'+run(' '.repeat(60)+'2026年5月31日')+'</w:p>' +
    para('企业概况') + '<w:p></w:p>' + para('管理原则') + para('位于试验区的所有办公、制造现场和部门。') +
    para('2.3覆盖的体系要求') + para('无删减') +
    para('b)确定过程顺序及相互作用（如附件七描述了质量管理体系过程顺序及相互关系）。') +
    para('C1客户管理过程；C2设计开发过程；C3生产过程；C4产品交付过程') +
    '<w:p><w:r><w:drawing><w:txbxContent>'+para('C2设计开发过程')+'</w:txbxContent></w:drawing></w:r></w:p>' +
    para('C2设计开发过程') + para('本过程定义了工艺分析、工艺设计、工艺评审和验证等过程设计开发的管理要求。') +
    para('过程所有者：模板研发部负责人') + para('C3生产过程') + para('过程所有者：制造部负责人') +
    para('附件六、质量管理体系过程分类关系图') + para('附件七、过程绩效表（统计方法）') +
    '<w:tbl><w:tr><w:tc>'+para('C2')+'</w:tc><w:tc>'+para('设计开发过程')+'</w:tc><w:tc>'+para('▲')+'</w:tc></w:tr></w:tbl>'+
    '<w:sectPr/></w:body></w:document>';
  const parts = office.zipRead(packageOf({'word/document.xml':body}));
  const template = editor.wordTemplate(parts);
  const facts = {
    company:'澄光精密制造有限公司',addr:'试验工业园 8 号',products:'制动轴套',staff:'86',equipment:'数控车床',area:'4300',building:'3000',
    scope:'试验厂区的制动轴套机加工、检验及交付', design:'无',processFlow:'粗车 → 精磨 → 终检',
    roles:'工艺组制定工艺和检验切换要求，质量部负责终检放行',
    orgs:[{duty:'工程技术',dept:'工艺组',owner:'测试工艺负责人'}],
    objective:'管理评审两次，通过合格率95%以上；一次通过合格率99%以上。',gm:'测试总经理',
  };
  const llm = {complete:async ({user}) => response(JSON.parse(user).locations.flatMap(unit => {
    if (unit.text === '▲') return [{id:unit.id,new_text:'此表由模型重排'}];
    if (unit.text.startsWith('C1客户管理过程；')) return [{id:unit.id,new_text:'C1客户管理过程；C2生产过程；C3产品交付过程'}];
    if (unit.text.startsWith('总经理：')) return [{id:unit.id,new_text:'总经理：其他姓名'}];
    return [];
  }))};
  const plan = await compile(llm,facts,{kind:'manual',format:'docx',date:'2026年5月31日'},template.units,new AbortController().signal);
  const revised = xml(office.zipRead(editor.applyEdits(parts,template,plan.edits,{manual:true})),'word/document.xml');
  assert.match(revised,/企业概况<\/w:t>[\s\S]*?澄光精密制造有限公司[^<]*制动轴套[^<]*数控车床[\s\S]*?<w:t>管理原则/);
  assert.match(revised,/占地面积4300平方米，建筑面积3000平方米/);
  assert.match(revised,/体系适用范围：试验厂区的制动轴套机加工、检验及交付/);
  assert.doesNotMatch(revised,/无删减|C2设计开发过程|模板研发部负责人|附件七描述|顾客满意度 ≥90分/);
  assert.match(revised,/不承担产品设计和开发[\s\S]*?制造过程设计、评审、验证及变更控制/);
  assert.match(revised,/C2 制造过程设计/);
  assert.match(revised,/C1客户管理过程；C2 制造过程设计；C3生产过程；C4产品交付过程/);
  assert.match(revised,/>C2<\/w:t>[\s\S]*?>制造过程设计<\/w:t>[\s\S]*?>▲<\/w:t>/);
  assert.match(revised,/过程所有者：工艺组（测试工艺负责人）/);
  assert.match(revised,/附件六《质量管理体系过程分类关系图》[^<]*粗车 → 精磨 → 终检[^<]*质量部负责终检放行/);
  assert.match(revised,/附件七、过程绩效表（统计方法）/);
  assert.match(revised,/管理评审两次（执行周期、责任部门待确认）/);
  assert.match(revised,/通过合格率95%以上（适用工序或统计对象、统计周期、责任部门待确认）/);
  assert.match(revised,/一次通过合格率99%以上（适用工序或统计对象、统计周期、责任部门待确认）/);
  assert.deepEqual(plan.unresolved,['质量目标的适用对象、统计周期或责任部门']);
  assert.match(revised,/<w:jc w:val="right"\/>[\s\S]*?<w:t[^>]*>2026年5月31日<\/w:t>/);
  assert.match(revised,/<w:pPr><w:jc w:val="right"\/><\/w:pPr><w:r><w:t[^>]*>总经理：测试总经理<\/w:t>/);
  assert.doesNotMatch(revised,/w:firstLine="6960"|C2生产过程|C3产品交付过程/);
  assert.equal((revised.match(/<w:p(?=[ >])/g)||[]).length,(body.match(/<w:p(?=[ >])/g)||[]).length);

  const completeFacts = {...facts,design:'有',objective:'一次交验合格率≥98.0%，适用轴套终检，由质量部每月统计。'};
  const complete = await compile(llm,completeFacts,{kind:'manual',format:'docx'},template.units,new AbortController().signal);
  assert.deepEqual(complete.unresolved,[]);
  assert(template.units.some(unit => unit.manualRole === 'goal' && complete.edits.get(unit.id)?.includes('由质量部每月统计')));
  assert(template.units.filter(unit => /C2设计开发过程/.test(unit.text)).every(unit => !complete.edits.has(unit.id)));
});

test('Excel applies a targeted text cell while retaining formulas, merger, and style index', async () => {
  const workbook = '<workbook xmlns:r="rel"><sheets><sheet r:id="rId1" name="放行记录"/></sheets></workbook>';
  const rels = '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
  const sheet = '<worksheet><sheetData><row r="1"><c r="A1" s="2" t="inlineStr"><is><t>旧公司</t></is></c><c r="C1" s="4"><f>SUM(C2:C3)</f><v>9</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>';
  const original = office.zipRead(packageOf({'xl/workbook.xml':workbook,'xl/_rels/workbook.xml.rels':rels,'xl/worksheets/sheet1.xml':sheet}));
  const template = editor.xlsxTemplate(original);
  assert.deepEqual(template.units.map(({label})=>label),['放行记录!A1']);
  const next = xml(office.zipRead(editor.applyEdits(original,template,new Map([[1,'澄光精密制造有限公司']]))),'xl/worksheets/sheet1.xml');
  assert.match(next,/<c r="A1" s="2" t="inlineStr"><is><t xml:space="preserve">澄光精密制造有限公司/);
  assert.match(next,/<c r="C1" s="4"><f>SUM\(C2:C3\)<\/f><v>9<\/v><\/c>/);
  assert.match(next,/<mergeCell ref="A1:B1"\/>/);
});

test('8009 date offsets and override for a survey-supplied file prefix', async () => {
  assert.equal(documentDate({phase1Date:'2027-08-31'},'AAA','manual').date,'2026年5月31日');
  assert.equal(documentDate({certDate:'2027-03-31'},'AAA','manual').date,'2025年9月30日');
  assert.equal(documentDate({certDate:'2027-03-31'},'BBB','manual').date,'2026年9月30日');
  assert.equal(documentDate({phase1Date:'2027-01-31'},'BBB','procedure').date,'2026年9月30日');
  assert.equal(await companyPrefix(null,{documentPrefix:'ab'},null),'AB');
});

test('bundled IATF manual preserves matrix keys and uses the survey implementation date', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const manifest = require('../resources/qms-templates/manifest.json');
  const manual = manifest.find(item => item.family === 'AAA' && item.category === 'manual');
  const { readTemplate } = require('../src/lib/qms-word');
  const original = readTemplate(fs.readFileSync(path.join(__dirname,'../resources/qms-templates',manual.id+'.docx')));
  const survey = {
    phase1Date:'2027-01-15',manualEffectiveDate:'2026-11-26',design:'无',
    objective:'成品一次交验合格率≥98%，质量部每月统计。订单准时交付率≥98%，生产部每月统计。',
  };
  const dates = documentDate(survey,'AAA','manual');
  assert.equal(dates.date,'2025年10月15日');
  assert.equal(dates.effectiveDate,'2026年11月26日');
  assert.equal(documentDate(survey,'AAA','procedure').effectiveDate,undefined);
  assert.equal(documentDate({manualEffectiveDate:'2026-02-30'},'AAA','manual').effectiveDate,undefined);
  const parts = readTemplate(adapt(original,{...survey,...dates,kind:'manual'}).bytes);
  const template = editor.wordTemplate(parts);
  const cover = template.units.find(unit => unit.text.trim().startsWith('制定日期'));
  const implementation = template.units.find(unit => unit.text.includes('起正式实施'));
  assert.match(cover.text,/2025年10月15日/);
  assert.match(implementation.text,/2026年11月26日/);
  const matrixKey = template.units.find(unit => unit.text.trim()==='C4' && unit.context.includes('IATF16949'));
  const releaseRow = template.units.filter(unit => unit.context.includes('交货合格率') && /^(?:12|S7)$/.test(unit.text.trim()));
  assert.equal(releaseRow.length,2);
  const replacements = new Map([
    [matrixKey.id,'设计开发'], [releaseRow.find(unit=>unit.text.trim()==='12').id,'13'],
    [releaseRow.find(unit=>unit.text.trim()==='S7').id,'S8'],
    [implementation.id,'本《质量手册》从2025年10月15日起正式实施。'],
  ]);
  const model = {async complete({user}) {
    const locations = JSON.parse(user).locations;
    return response(locations.filter(unit=>replacements.has(unit.id))
      .map(unit=>({id:unit.id,new_text:replacements.get(unit.id)})));
  }};
  const plan = await compile(model,survey,{...dates,kind:'manual',format:'docx',certification:'IATF 16949'},template.units,
    new AbortController().signal);
  for (const id of replacements.keys()) assert(!plan.edits.has(id));
  assert(!plan.unresolved.some(item=>item.startsWith('质量目标的适用对象')));
  const result=editor.applyEdits(parts,template,plan.edits,{manual:true});
  editor.validateSectionStructure(template,result);
  const updated=editor.wordTemplate(readTemplate(result));
  for (const unit of [matrixKey,...releaseRow,implementation]) {
    assert.equal(updated.units.find(row=>row.label===unit.label).text,unit.text);
  }
  assert(updated.units.some(unit=>unit.text.trim()==='C2 制造过程设计'));
});

test('cover approval roles are filled from survey even when model skips empty cells', async () => {
  const body = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:tbl><w:tr>'+['制 订','审 核','核 准'].map(role=>'<w:tc>'+para(role)+'</w:tc>').join('')+'</w:tr>' +
    '<w:tr>'+['','',''].map(()=>'<w:tc><w:p></w:p></w:tc>').join('')+'</w:tr></w:tbl>'+
    '<w:sectPr/></w:body></w:document>';
  const parts = office.zipRead(packageOf({'word/document.xml':body}));
  const template = editor.wordTemplate(parts);
  assert.deepEqual(template.units.filter(unit=>unit.role).map(unit=>unit.role),['author','reviewer','approver']);
  const llm = {complete:async ()=>response([])};
  const facts={certOffice:'试验编制',manualReviewer:'专任审核',mgmtRep:'体系代表',gm:'批准负责人'};
  const plan=await compile(llm,facts,{kind:'manual',format:'docx'},template.units,new AbortController().signal);
  assert.deepEqual([...plan.edits.values()],['试验编制','专任审核','批准负责人']);
  const output = xml(office.zipRead(editor.applyEdits(parts,template,plan.edits)),'word/document.xml');
  assert.match(output,/<w:tr><w:tc><w:p><w:r><w:t>制 订/);
  assert.match(output,/试验编制.*专任审核.*批准负责人/);
});
