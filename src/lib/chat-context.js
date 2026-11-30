'use strict';

const timeFrame = /今天|今日|昨天|昨日|昨晚|明天|明日|后天|目前|当前|现在|本周|这周|上周|本月|上月|近[一二三四五六七八九十\d两]+[天日周月]|近[期几]天|近期|最近/;
const dataRequest = /有.{0,5}(哪些|什么|多少|几[条件个起])|列[一出下]|清单|列表|最该|最值得|要盯|重点|优先|统计|汇总|排名|记录|数据|进度|情况|结果|趋势|怎么回事/;
const operationalStatus = /高风险|A级|待办|在办|逾期|超期|到期|截止|未关闭|待处理|待确认|在整改|待验收|过程异常|质量风险/;
const referenceRequest = /知识库|专家资料|专家经验|经验卡|相似案例|历史案例|相似问题|查找.{0,10}(手册|文件|标准|资料)|体系文件|供应商资料|控制程序|作业指导书|质量手册|检验规程|(?:按|根据|依据|对照|参考).{0,18}(制度|文件|标准|规范|程序|手册)|(?:标准|规范|制度|程序文件).{0,12}(要求|规定|条款|内容|原文)|(?:ISO\s?\d+|IATF\s?\d+|\bGB\/T\s?\d+)/i;
const methods = /(?:抽样|检验|巡检|校验).{0,10}(?:多少|频次|周期|间隔)|验收标准|操作规范|怎么(做|用|判|查|处理|排查)|如何(做|用|判|查询|处理|排查|制定)|方法|步骤|原理|为什么/;
const narrow = /供应商|来料|研发|试产|车间|工厂|批次|客户投诉|(?:CT|QP|QI|SCAR|RDP|QRQC)-[a-z0-9-]+|明天|明日|后天|本周|这周|下周|昨[天日晚]|(?:未来|接下来|近)[一二三四五六七八九十\d两]+[天日周]|产品[甲乙丙丁A-Z0-9]|只看|仅看|仅列|仅查|按.{0,4}(车间|部门|负责人|客户|产品|批次)|前[一二三四五六七八九十\d]+|[一二三四五六七八九十\d]+[件条项个]|分析原因|根因|为什么/i;
const priorityBrief = /(?:今天|今日|现在|当前).{0,8}(?:最该|最值得|最要|有什么要盯|最重要|重点关注)|(?:今天|今日).{0,12}(?:需要|应该|该|要).{0,6}(?:优先|关注|处理|注意|盯)/;
const catalogRequest = /知识库.{0,14}(?:有(?:哪些|什么|多少|几份)(?:.{0,6}(?:文件|文档|资料|目录)|[吗？?。]|$)|(?:文件清单|文件列表|目录)(?:[吗？?。]|$)|也不知道)|(?:列出|查看|看看|统计).{0,12}知识库.{0,10}(?:文件|文档|资料|目录)|(?:知道|能.{0,3}(?:看到|读取|查到)).{0,10}知识库.{0,10}(?:文件|目录)/;

function route(question, history = []) {
  const current = question.normalize('NFKC').trim();
  const lastQuestion = history.findLast((item) => item.role === 'user')?.content;
  const followUp = typeof lastQuestion === 'string' && current.length < 50 &&
    /^(那|这|它|再|刚才|其中|继续|上面)|^(谁负责|什么时候到期|到哪一步|哪条最急)/.test(current);
  const query = followUp ? current + '\n' + lastQuestion.slice(0, 500) : current;
  const explicitReference = referenceRequest.test(current) || (followUp && referenceRequest.test(query));
  const brief = priorityBrief.test(query);
  const lookUpData = brief || (timeFrame.test(query) && (dataRequest.test(query) || operationalStatus.test(query))) ||
    (operationalStatus.test(query) && dataRequest.test(query));
  const documents = explicitReference || (!lookUpData && methods.test(query));
  const ranking = brief || (/(高风险|A级|质量风险)/i.test(current) && /到期|逾期|超期/.test(current) && dataRequest.test(current));
  const priority = lookUpData && ranking && !documents && !narrow.test(current) && !followUp;
  const catalog = catalogRequest.test(current) && !/远程知识库|文件[^。？?]{0,12}(?:提到|包含|含有|规定了)/.test(current);
  const companyOnly = /(?:企业|公司)知识库/.test(query) && !/远程知识库|专家资料|供应商资料/.test(current);
  return { documents, liveOnly: lookUpData && !documents, priority, catalog, companyOnly, query };
}

async function resolve(question, history, baseline, {llm,signal,mask}) {
  const current = question.normalize('NFKC').trim();
  if (!llm || !/[\p{L}\p{N}]/u.test(current) ||
      /^(?:你好|您好|在吗|谢谢|hi|hello)[\s\p{P}]*$/iu.test(current)) return baseline;
  const previous = history.findLast(row=>row.role==='user' && typeof row.content==='string')?.content || '';
  let result;
  try {
    result = await llm.complete({
      system:'只识别全质平台用户需要的查询类型，不回答正文，不执行操作。只输出 JSON {"action":"类型","terms":["检索词"]}。' +
        'catalog：想知道公司已有、存档或可查阅的文件、制度、模板、资料有哪些或多少，或询问平台对企业文件的可见性。' +
        'company：想核对本企业一份文件、标准、附件的存在、版本、规定或具体内容。' +
        'references：明确需要专家、远程知识库、供应商资料或相似案例作为依据。' +
        'platform：要查平台事项、审批、测量、供应商记录等业务数据，或要求执行平台动作。' +
        'general：一般方法、术语、闲聊或其他不需要查企业资料的问题。无需出现「知识库」等关键词；按句意和必要的上文判断。' +
        '比如「能给我看看厂里已经归档了些什么吗」是 catalog，「咱们收货随机抽几件」是 company，' +
        '「一般怎么制定抽样方案」是 general，「今早车间哪些异常还挂着」是 platform。' +
        '仅 company 或 references 写最多 4 个有区分度的中文检索词，可加入同义叫法，绝不编造编号、型号或文件名。',
      user:mask(JSON.stringify({当前问题:current.slice(0,1600),上一条问题:previous.slice(0,450)})),
      maxTokens:240, reasoning:false,
      signal:AbortSignal.any([signal,AbortSignal.timeout(10000)].filter(Boolean)),
    });
    if (result.finishReason && result.finishReason!=='stop') return baseline;
    const {action,terms} = JSON.parse(String(result.text||'').trim().replace(/^```(?:json)?\s*|\s*```$/g,''));
    if (action==='catalog') return {...baseline,catalog:true,documents:true,liveOnly:false,priority:false};
    if (action==='platform') return {...baseline,catalog:false,documents:false,liveOnly:true};
    if (action==='general') return {...baseline,catalog:false,documents:false,liveOnly:false,priority:false,general:true};
    if (action==='company' || action==='references') {
      const expansion = Array.isArray(terms) ? terms.filter(term=>typeof term==='string' && term.trim() && term.length<=36).slice(0,4) : [];
      return {...baseline,catalog:false,documents:true,liveOnly:false,priority:false,resolvedDocuments:true,
        companyOnly:action==='company' || baseline.companyOnly,query:[baseline.query,...expansion].join(' ')};
    }
  } catch {
    signal?.throwIfAborted();
  }
  return baseline;
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const generic = /^(今天|今日|昨天|目前|现在|当前|近期|最近|有哪些|哪些|什么|怎么|如何|资料|文件|知识库|专家|经验|专家经验|案例|类似|相似|找找|查找|查询|请问|根据|结合|能否|帮忙|质量|风险|高风险|质量风险|问题|报告|规定|要求|过程|管理|质量管理|业务|工作|事项|优先级|处理|分析|进行|完成|相关|需要|一下|已经|检索|标准|规范|方法|步骤|内容|具体|原文|讲讲|到期|以及|看看|查看|记录|核对|核实|参考|说明|怎样|通常|平台|已有|列出|缺项|即将|优先|值得|注意|的|the|and|what|how)$/i;

function knowledgeTerms(query) {
  const text = query.normalize('NFKC').toLowerCase();
  const tokens = [...segmenter.segment(text)].filter((part) => part.isWordLike).map((part) => part.segment);
  const ids = text.match(/\b(?:iatf|iso|gb\/t)\s*\d{3,}(?:[:.-]\d+)*|\b[a-z]{2,}-[a-z0-9]+(?:-[a-z0-9]+)*\b/gi) || [];
  return [...new Set([...ids, ...tokens])].filter((token) => token.length >= 2 && !generic.test(token));
}

function relevantSources(rows, terms, max = 6) {
  const compact = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const scored = rows.flatMap((row) => {
    const title = compact(row.title);
    const content = title + '\n' + compact(row.excerpt);
    const titleHits = terms.filter((term) => title.includes(compact(term)));
    const contentHits = terms.filter((term) => content.includes(compact(term)));
    // A title can establish a direct match. A lone short term in prose cannot
    // override the rest of a multi-topic query.
    const direct = titleHits.some((term) => term.length >= 3) || (terms.length === 1 && titleHits.length);
    const supported = terms.length > 1 ? contentHits.length >= 2 : contentHits.some((term) => term.length >= 3);
    return terms.length && (direct || supported) ? [{ row, score: titleHits.length * 4 + contentHits.length }] : [];
  }).sort((a, b) => b.score - a.score);
  const seen = new Set();
  return scored.flatMap(({ row }) => {
    const key = row.url || row.cardId || row.title;
    if (seen.has(key)) return [];
    seen.add(key);
    return [row];
  }).slice(0, max);
}

module.exports = { route, resolve, knowledgeTerms, relevantSources };
