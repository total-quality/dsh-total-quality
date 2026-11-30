(function (global) {
  'use strict';

  const { API, UI, Pages } = global;
  const { act, card, esc, dt, table, modal, closeModal, toast } = UI;
  const base = '/qip-real-workbench/api';
  const acceptedFiles = '.pdf,.docx,.xlsx,.csv,.txt,.md,.png,.jpg,.jpeg';
  let current;

  function download(id, name) {
    return '<a class="btn btn-sm" href="' + base + '/workbench/files/' + encodeURIComponent(id) + '" download>' +
      esc(name || '下载原件') + '</a>';
  }

  function renderFiles(files) {
    return table(['文件', '关联事项', '索引', '提交时间', ''], files.map((row) => [
      esc(row.name), row.issueId ? act(esc(row.issueId),'issueDetail',{id:row.issueId},'btn btn-sm') : '—',
      row.chunkCount ? esc(row.chunkCount + ' 段正文') : '原件已保存', esc(dt(row.createdAt)), download(row.id),
    ]), {empty:'暂无上传记录'});
  }

  function fieldsMarkup(item) {
    return '<details><summary>字段说明</summary><p>' + item.fields.map(({label,required}) =>
      esc(label) + (required ? ' *' : '')).join('、') + '</p></details>';
  }

  function renderSources(value) {
    return '<div class="wb-intake-grid">' + value.targets.map((item) =>
      '<section class="wb-intake-item"><h3>' + esc(item.label) + '</h3><p>' + esc({
        issues:'登记现场异常，导入的事项由管理端指派。',
        measurements:'按已建特性编号录入测量值，用于 SPC。',
        defects:'提交缺陷类型、批次和检验结果。',
      }[item.target]) + '</p><div class="qip-business-actions">' +
      (item.enabled ? act('导入 Excel / CSV','importFile',{target:item.target},'btn btn-sm btn-primary')
        : '<span class="wb-profile-context">请管理端分配车间后导入</span>') +
      '<a class="btn btn-sm" href="' + base + '/workbench/template?target=' + item.target + '" download>下载模板</a></div>' +
      fieldsMarkup(item) + '</section>').join('') + '</div>';
  }

  Pages.employeeData = {
    title:'数据接入',
    sub:'表格、附件和业务系统写入同一份质量台账',
    async render() {
      const [data, upload, packets, destination, queued] = await Promise.all([
        API.get(base+'/workbench/data'),API.get(base+'/workbench/files'),API.get(base+'/workbench/submissions'),
        API.get(base+'/workbench/destination'),global.EmployeeOutbox.hasFiles().catch(()=>false),
      ]);
      current = data;
      const importHistory = table(['原件','数据类型','方式','导入行数','时间'], data.batches.map(row=>[
        download(row.documentId,row.filename),esc(data.targets.find(item=>item.target===row.target)?.label || row.target),
        row.sourceMode === 'api' ? '接口' : '表格',row.count,esc(dt(row.createdAt)),
      ]), {empty:'暂无已完成的导入'});
      const options = '<div class="qip-business-actions">' + act('查看接口与令牌','employeeApi',{},'btn') +
        act('查看可用特性','employeeFeatures',{},'btn') + '</div>';
      return '<div class="ch-head"><div class="ch-head-main"><h1>数据接入</h1><p>' +
        esc('写入 '+destination.label+(data.workshop?' · '+data.workshop:'')) +
        '</p></div><div class="ch-head-act">' + (queued ? act('补传上次资料','employeeResumeUpload',{},'btn btn-primary') :
        act('＋ 上传资料','employeeUpload',{},'btn btn-primary')) + '</div></div>' +
        card('导入业务表格','先预检，再确认写入',renderSources(data)) +
        card('数据库 / 系统接口',data.token ? '个人令牌已启用' : '',
          '<p>用 MES、ERP 或数据库同步脚本推送记录。浏览器上传与接口提交使用同一套字段校验和去重规则。</p>'+options) +
        card('同步状态','本车间已接入的数据源',global.QualityWorkflow.sourceTable(data.sources)) +
        card('导入记录','最近 30 批',importHistory) +
        card('待修正回执','下载问题行，改好后从同一回执上传',receiptTable(data.receipts)) +
        card('业务资料处理进度','报告和照片可一次提交','<div id="wbPacketStatus">'+global.QualityWorkflow.packetTable(packets.rows)+'</div>') +
        card('我上传的资料','原件可在此下载，事项证据也会显示在对应详情',renderFiles(upload.files));
    },
    mount() {
      const list=document.getElementById('wbPacketStatus');
      const timer=setInterval(async()=>{
        if (!list?.isConnected) return clearInterval(timer);
        if (document.querySelector('.dm-panel')) return;
        try {
          const {rows}=await API.get(base+'/workbench/submissions');
          if (list.isConnected) list.innerHTML=global.QualityWorkflow.packetTable(rows);
        } catch (_) { /* The current list stays visible when reconnecting. */ }
      },10000);
    },
  };

  function receiptTable(rows) {
    const states={needs_fix:'待修正',resolved:'已补正',retried:'已重新提交'};
    return table(['文件','状态','待核对行','问题摘要','操作'],rows.map(row=>[
      esc(row.filename),esc(states[row.status]||row.status),row.failed,
      row.issues.slice(0,5).map(({line,reason})=>'第 '+line+' 行 · '+esc(reason)).join('<br>'),
      '<a class="btn btn-sm" href="'+base+'/workbench/receipts/'+encodeURIComponent(row.id)+'" download>下载问题行</a>' +
        (row.status==='needs_fix' ? act('修正后上传','importFile',{target:row.target,receiptId:row.id},'btn btn-sm btn-primary') : ''),
    ]),{empty:'没有待修正的记录'});
  }

  async function finishUpload(result) {
    if (!result) return;
    toast('已写入'+result.destination+' · '+result.count+' 份资料','ok',6000);
    if (result.issueId && document.querySelector('[data-wb-issue="'+CSS.escape(result.issueId)+'"]')) {
      await global.Actions.issueDetail({id:result.issueId});
    } else if (global.State.page === 'employeeData') await global.AppRefresh();
  }

  async function resumeUpload() {
    if (!await global.EmployeeOutbox.beforeIssue()) return;
    closeModal();
    try { await finishUpload(await global.EmployeeOutbox.resumeFiles()); }
    catch (error) { toast(error.message+'。资料仍在本机待补传。','err',9000); }
  }

  async function upload({issueId}) {
    if (!await global.EmployeeOutbox.beforeIssue()) return;
    if (await global.EmployeeOutbox.hasFiles()) {
      return modal({width:'narrow',title:'有资料待补传',body:'<p>上次提交保存在此设备，请先继续补传，再选择新文件。</p>',
        footer:act('继续补传','employeeResumeUpload',{},'btn btn-primary')});
    }
    const input=document.createElement('input');
    input.type='file';
    input.accept=acceptedFiles;
    input.multiple=true;
    input.addEventListener('change',async()=>{
      if (!input.files.length) return;
      try { await finishUpload(await global.EmployeeOutbox.startFiles(input.files,issueId,current?.workshop)); }
      catch (error) {
        toast(error.message+(await global.EmployeeOutbox.hasFiles().catch(()=>false)?'。已保留，可继续补传。':''),'err',9000);
        if (global.State.page === 'employeeData') await global.AppRefresh();
      }
    });
    input.click();
  }

  function issueFiles(issue, files) {
    const links = files.length ? '<ul>' + files.map(({id,name,uploader})=>'<li>' + download(id,name) +
      (uploader ? ' <small>' + esc(uploader) + '</small>' : '') + '</li>').join('') + '</ul>' : '<p class="wb-profile-context">暂无附件</p>';
    return '<section data-wb-issue="' + esc(issue.id) + '"><h4>证据附件</h4>' + links +
      (issue.canAddNote ? act('上传照片或文件','employeeUpload',{issueId:issue.id},'btn btn-sm btn-primary') : '') + '</section>';
  }

  function example(target) {
    const workshop = current.workshop || global.State.bootstrap?.naming?.workshops?.[0] || '一车间';
    const feature = current.features[0]?.id || '填写现有特性编号';
    const ts = new Date().toISOString().slice(0,10)+' 08:30';
    return JSON.stringify({target,rows:[{
      issues:{title:'轴套内径超差',workshop,description:'抽检 20 件，有 2 件超出上限',externalIssueNumber:'MES-2026-0001'},
      measurements:{charId:feature,ts,value:12.03,sourceSystem:'MES',sourceMeasurementId:'测量-001'},
      defects:{type:'内径超差',workshop,ts,batch:'B-001',severity:'B'},
    }[target]]},null,2);
  }

  function showApi(grant) {
    const url = location.origin + base + '/intake/records';
    const tokenStatus = grant?.token ? '<p>复制本次令牌。有效期至 ' + esc(dt(grant.expiresAt)) +
      '。</p><input class="inp" aria-label="导入令牌" readonly value="' + esc(grant.token) + '">' :
      '<p>' + (current.token ? '令牌有效至 '+esc(dt(current.token.expiresAt)) : '可生成个人导入令牌，有效期 30 天。') + '</p>';
    const docs = current.targets.filter(row=>row.enabled).map(({target,label}) =>
      '<details><summary>' + esc(label) + '请求示例</summary><pre>' + esc(example(target)) + '</pre></details>').join('');
    modal({width:'wide',title:'数据库 / 系统接口',
      body:'<div class="wb-intake-example"><p>请求方法 <b>POST</b></p><p><code>'+esc(url) +
        '</code></p><p><code>Authorization: Bearer &lt;导入令牌&gt;</code></p><p><code>Content-Type: application/json</code></p>' +
        '<p>每批最多 1,000 行，远程接入使用 HTTPS。传入 <code>"preview": true</code> 可先校验。可在「导入记录」下载原件。</p>'+docs+tokenStatus+'</div>',
      footer:act(current.token ? '重新生成令牌' : '生成令牌','employeeApiRotate',{},'btn btn-primary') +
        (current.token ? act('撤销令牌','employeeApiRevoke',{},'btn') : ''),
    });
  }

  global.EmployeeData = { upload, resumeUpload, issueFiles,
    showApi: () => showApi(),
    async rotate() {
      if (current.token && !global.confirm('重新生成会使之前的导入令牌立即失效，继续？')) return;
      const grant = await API.post(base+'/workbench/intake-token');
      current.token = {expiresAt:grant.expiresAt};
      showApi(grant);
    },
    async revoke() {
      if (!global.confirm('马上停用当前导入令牌？')) return;
      await API.del(base+'/workbench/intake-token');
      current.token=null;
      showApi();
    },
    showFeatures() {
      modal({title:'可用测量特性',body:table(['编号','名称','车间'],current.features.map(({id,name,workshop})=>[esc(id),esc(name),esc(workshop)]),{empty:'请管理端维护特性，并确认特性所属车间。'} )});
    },
  };
})(window);
