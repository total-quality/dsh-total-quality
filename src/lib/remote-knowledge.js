'use strict';

const { createHash,randomBytes,randomUUID } = require('node:crypto');

const protocol=1;
const mount='/qip-real-workbench';
const gateway='/api/kb-federation/v1';
const keysSetting='remoteKnowledgeKeys';
const accountsSetting='remoteKnowledgeConnections';
const serverSetting='remoteKnowledgeServerId';
const approvedSetting='remoteKnowledgeEndpoint';
const maxJson=2*1024*1024;
const tokenPattern=/^qkb_[a-f0-9]{64}$/;
const documentPattern=/^[a-f0-9-]{36}$/i;
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const hash=(value)=>createHash('sha256').update(value).digest('hex');
const localHost=(host)=>['localhost','127.0.0.1','[::1]'].includes(host);

function endpoint(input) {
  const address=typeof input==='string'?input.trim():'';
  if (!address || address.length>500 || /[\s\\]/.test(address) || address.startsWith('//')) {
    fail('请填写 B 服务器的实际域名、IP 或接入链接');
  }
  let url;
  try { url=new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(address)?address:'https://'+address); }
  catch { fail('服务器地址格式不正确，请核对域名、IP 和端口'); }
  if (/^(?:example|.+\.example)\.?$/i.test(url.hostname)) {
    fail('这是示例域名，请填写 B 服务器的实际地址');
  }
  if (!(url.protocol==='https:' || url.protocol==='http:' && localHost(url.hostname))) {
    fail('跨电脑连接需要 B 的 HTTPS 地址，本机环回测试可以使用 HTTP');
  }
  let pathname=url.pathname.replace(/\/+$/,'');
  for (const suffix of ['/health','']) {
    const interfacePath=mount+gateway+suffix;
    if (pathname.endsWith(interfacePath)) pathname=pathname.slice(0,-(gateway+suffix).length);
  }
  if (url.username || url.password || url.search || url.hash && !(url.hash==='#remoteKnowledge'&&pathname.endsWith(mount))) {
    fail('请使用 B 的服务地址或知识库接入链接');
  }
  url.hash='';
  url.pathname=pathname.endsWith(mount)?pathname:pathname+mount;
  return url.href;
}
function checkedTransport(req,identity) {
  const proxy=String(process.env.QIP_REMOTE_KB_TLS_PROXY||'').split(',').map(item=>item.trim()).filter(Boolean);
  const proxied=proxy.includes(req.socket.remoteAddress) && req.headers['x-forwarded-proto']==='https';
  if (!req.socket.encrypted && !identity.loopback(req) && !proxied) fail('远程知识库连接需要 HTTPS',403);
}
function keyRows(store) {
  return store.getSetting(keysSetting,[]);
}
function safeKey({id,accountId,memberId,name,role,label,createdAt,expiresAt}) {
  return {id,accountId,memberId,name,role,label,createdAt,expiresAt};
}
function grants(store) {
  return keyRows(store).filter(row=>Date.parse(row.expiresAt)>Date.now()).map(safeKey);
}
function issueKey(store,account,input) {
  const days=Number(input.days===undefined?30:input.days);
  const label=typeof input.label==='string'?input.label.trim().slice(0,100):'';
  if (!account || !label || !Number.isSafeInteger(days) || days<1 || days>365) fail('请选择员工，填写设备名称及 1–365 天有效期');
  const token='qkb_'+randomBytes(32).toString('hex');
  const row={id:randomUUID(),accountId:account.id,memberId:account.memberId,name:account.name,role:account.role,label,
    createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+days*86400000).toISOString(),hash:hash(token)};
  store.transaction(()=>{
    const active=keyRows(store).filter(item=>Date.parse(item.expiresAt)>Date.now());
    if (active.filter(item=>item.accountId===account.id).length>=10) fail('此员工已持有 10 个设备授权，请先撤销不用的授权',409);
    store.setSetting(keysSetting,[...active,row]);
    if (!store.getSetting(serverSetting)) store.setSetting(serverSetting,randomUUID());
    store.audit({user:input.issuer,plugin:'远程知识库',action:'发放访问授权',params:{id:row.id,memberId:row.memberId,device:label}});
  });
  return {token,grant:safeKey(row)};
}
function revokeKey(store,id,issuer) {
  const before=keyRows(store);
  if (!before.some(row=>row.id===id)) fail('授权已经失效或不存在',404);
  store.transaction(()=>{
    store.setSetting(keysSetting,before.filter(row=>row.id!==id));
    store.audit({user:issuer,plugin:'远程知识库',action:'撤销访问授权',params:{id}});
  });
}
function identify(req,store,identity) {
  checkedTransport(req,identity);
  const token=/^Bearer ([a-z0-9_]+)$/i.exec(req.headers.authorization||'')?.[1];
  if (!tokenPattern.test(token||'')) fail('请提供远程知识库访问授权',401);
  const fingerprint=hash(token);
  const grant=keyRows(store).find(row=>row.hash===fingerprint&&Date.parse(row.expiresAt)>Date.now());
  if (!grant) fail('远程知识库的访问授权已撤销或过期',401);
  const actor=identity.directoryView().accounts.find(row=>row.id===grant.accountId&&row.memberId===grant.memberId);
  if (!actor || actor.role!==grant.role || !store.col('members').get(actor.memberId)) fail('服务端员工身份已经失效',403);
  return {actor,expiresAt:grant.expiresAt,serverId:store.getSetting(serverSetting)};
}

function localKey(req) {
  return (req.signer?.id||'local')+':'+expectedRole(req);
}
function expectedRole(req) {
  return req.employeeWorkbench?'worker':'manager';
}
function connection(store,req) {
  return store.getSetting(accountsSetting,{})[localKey(req)]||null;
}
function writeConnection(store,req,entry) {
  const key=localKey(req);
  store.transaction(()=>{
    const { [key]:previous,...others }=store.getSetting(accountsSetting,{});
    store.setSetting(accountsSetting,entry?{...others,[key]:entry}:others);
  });
}
function safeConnection(row) {
  if (!row) return null;
  const {id,endpoint,brand,name,workshop,product,process,expiresAt,checkedAt}=row;
  return {id,endpoint,brand,name,workshop,product,process,expiresAt,checkedAt};
}
function approvedEndpoint(store) {
  return store.getSetting(approvedSetting,'');
}
function setApprovedEndpoint(store,value) {
  const address=endpoint(value);
  store.transaction(()=>{
    if (approvedEndpoint(store)!==address) {
      const entries=Object.entries(store.getSetting(accountsSetting,{})).filter(([,row])=>row.endpoint===address);
      store.setSetting(accountsSetting,Object.fromEntries(entries));
      store.setSetting(approvedSetting,address);
    }
  });
  return address;
}
function remoteQuery(query){
  const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
  const integer=(value,fallback,max)=>/^\d+$/.test(String(value||''))?Math.min(max,Number(value)):fallback;
  return {q:text(query.q,200),product:text(query.product,100),process:text(query.process,100),
    limit:Math.max(1,integer(query.limit,30,100)),offset:integer(query.offset,0,100000)};
}

function remoteEndpoint(row,suffix,query={}) {
  const url=new URL(row.endpoint+gateway+suffix);
  for (const [key,value] of Object.entries(query)) if (value!==''&&value!==undefined) url.searchParams.set(key,String(value));
  return url;
}
function combinedSignal(signal,timeout) {
  const runtime=AbortSignal.timeout(timeout);
  return signal?AbortSignal.any([runtime,signal]):runtime;
}
async function request(row,suffix,query,signal,download=false) {
  let response;
  try {
    response=await fetch(remoteEndpoint(row,suffix,query),{
      headers:{...(row.token?{Authorization:'Bearer '+row.token}:{}),Accept:download?'application/octet-stream':'application/json'},
      redirect:'manual',signal:combinedSignal(signal,download?120000:10000),
    });
  } catch (error) {
    if (signal?.aborted && signal.reason?.name!=='TimeoutError') signal.throwIfAborted();
    const code=error.cause?.code||'';
    if (['ENOTFOUND','EAI_AGAIN'].includes(code)) fail('找不到 B 服务器的域名，请核对地址和内网 DNS',502);
    if (code==='ECONNREFUSED') fail('B 服务器的端口拒绝连接，请核对端口和服务状态',502);
    if (error.name==='TimeoutError' || /TIMEOUT|ETIMEDOUT/.test(code)) fail('连接 B 服务器超时，请检查内网、VPN 或防火墙',502);
    if (/SSL.*(?:WRONG_VERSION|UNKNOWN_PROTOCOL)/.test(code)) fail('B 的这个端口没有提供 HTTPS，请检查端口或反向代理配置',502);
    if (/CERT|TLS|SELF_SIGNED|VERIFY_LEAF/.test(code)) fail('B 服务器的 HTTPS 证书校验失败，请核对证书信任、域名和有效期',502);
    fail('无法到达 B 服务器，请确认本机可以访问该地址',502);
  }
  if (response.status>=300 && response.status<400) {
    await response.body?.cancel().catch(()=>{});
    fail('该地址返回了重定向，请填写 B 服务器实际提供服务的 HTTPS 地址',502);
  }
  return response;
}
async function get(row,suffix,query,signal,download=false) {
  const response=await request(row,suffix,query,signal,download);
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{});
    if (response.status===401 || response.status===403) fail('B 服务器拒绝授权，请在服务端核对授权状态',403);
    if (response.status===404) fail('B 服务器未提供该文件或远程知识库接口',404);
    fail('B 服务器返回 HTTP '+response.status,502);
  }
  return response;
}
async function jsonResponse(response, requireProtocol=true) {
  const type=response.headers.get('content-type')||'';
  if (!type.includes('application/json') || !response.body) {
    await response.body?.cancel().catch(()=>{});
    fail('此地址没有提供兼容的远程知识库接口',502);
  }
  const reader=response.body.getReader(), chunks=[];
  let bytes=0;
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>maxJson) fail('B 服务器返回的数据超过单次读取上限',502);
      chunks.push(Buffer.from(value));
    }
  } catch(error) {
    if(error.status) throw error;
    fail('B 服务器读取中断，请重试',502);
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
  let data;
  try { data=JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail('B 服务器返回了无效的知识库数据',502); }
  if (requireProtocol && data?.protocol!==protocol) fail('B 服务器的知识库协议版本不兼容',502);
  return data;
}
async function probe(address,signal) {
  const row={endpoint:address};
  const time=combinedSignal(signal,12000);
  const health=await request(row,'/health',{},time);
  if (health.ok) {
    const data=await jsonResponse(health);
    if (data.service!=='qip-remote-knowledge' || typeof data.acceptingKeys!=='boolean') {
      fail('该地址未提供全质开源平台的远程知识库接口',502);
    }
    return {endpoint:address,healthUrl:remoteEndpoint(row,'/health').href,acceptingKeys:data.acceptingKeys};
  }
  await health.body?.cancel().catch(()=>{});
  if (health.status===404) {
    // The original protocol reported its presence through the unauthenticated metadata response.
    const meta=await request(row,'/meta',{},time);
    if (meta.status===401) {
      const data=await jsonResponse(meta,false);
      if (data?.error==='请提供远程知识库访问授权') {
        return {endpoint:address,healthUrl:remoteEndpoint(row,'/meta').href,acceptingKeys:null};
      }
    } else await meta.body?.cancel().catch(()=>{});
    fail('该地址可访问，但没有找到全质开源平台的远程知识库接口，请核对 B 的部署地址',502);
  }
  if ([401,403].includes(health.status)) {
    fail('该地址的服务器或网关拒绝了接口访问，请让 B 的管理员核对 HTTPS 和访问规则',502);
  }
  fail('B 服务器的接口返回 HTTP '+health.status,502);
}

const remoteString=(value,max=100)=>typeof value==='string'?value.slice(0,max):'';
function remoteRow(row) {
  if (!documentPattern.test(row?.id||'')) return null;
  return {id:row.id,name:remoteString(row.name,250),documentNumber:remoteString(row.documentNumber),
    revision:remoteString(row.revision,50),effectiveFrom:remoteString(row.effectiveFrom,24),product:remoteString(row.product),
    process:remoteString(row.process),folderName:remoteString(row.folderName,160),size:Number.isSafeInteger(row.size)?row.size:0,
    chunkCount:Number.isSafeInteger(row.chunkCount)?row.chunkCount:0,
    ...(Number.isSafeInteger(row.part)&&row.part>0?{part:row.part,excerpt:remoteString(row.excerpt,1200)}:{})};
}
async function check(address,token,role,signal) {
  if (!tokenPattern.test(token||'')) fail('请粘贴 B 服务器发放的访问密钥，格式以 qkb_ 开头');
  const row={endpoint:address,token};
  const data=await jsonResponse(await get(row,'/meta',{},signal));
  if (data.actor?.role!==role) fail(role==='worker'?'员工端请使用 B 上的员工授权':'管理端请使用 B 上的主管授权',403);
  if (!documentPattern.test(data.serverId||'') || !documentPattern.test(data.actor.id||'')) fail('B 服务器缺少身份标识',502);
  const id=hash(JSON.stringify([address,data.serverId,data.actor.id,role])).slice(0,32);
  return {...row,id,brand:remoteString(data.brand,160),name:remoteString(data.actor.name),
    workshop:remoteString(data.actor.workshop),product:remoteString(data.actor.product),process:remoteString(data.actor.process),
    expiresAt:remoteString(data.expiresAt,35),checkedAt:new Date().toISOString()};
}
async function list(row,input,signal) {
  const options=remoteQuery(input);
  const data=await jsonResponse(await get(row,'/documents',options,signal));
  if (!Array.isArray(data.rows)||!Number.isSafeInteger(data.total)||data.total<0) fail('B 服务器返回了无效的文档目录',502);
  return {rows:data.rows.slice(0,options.limit).map(remoteRow).filter(Boolean),total:data.total,...options};
}
async function search(row,q,signal) {
  const options=remoteQuery({q});
  if (!options.q) return [];
  const data=await jsonResponse(await get(row,'/search',options,signal));
  if (!Array.isArray(data.rows)) fail('B 服务器返回了无效的检索结果',502);
  return data.rows.slice(0,8).map(remoteRow).filter(row=>row?.excerpt);
}
async function download(row,id,signal) {
  if (!documentPattern.test(id||'')) fail('文件编号无效',404);
  const res=await get(row,'/documents/'+encodeURIComponent(id),{},signal,true);
  const name=res.headers.get('x-qip-file')||'';
  let filename;
  try { filename=decodeURIComponent(name); }
  catch {}
  if (!filename || filename.length>250 || /[\/\\\x00-\x1f]/.test(filename) ||
      res.headers.get('content-type')!=='application/octet-stream' || !res.body) {
    await res.body?.cancel().catch(()=>{});
    fail('B 服务器没有返回可下载的原件',502);
  }
  const length=res.headers.get('content-length');
  return {filename,bytes:length!==null && /^\d+$/.test(length)?Number(length):null,body:res.body};
}

module.exports={protocol,endpoint,grants,issueKey,revokeKey,identify,checkedTransport,expectedRole,probe,
  connection,writeConnection,safeConnection,approvedEndpoint,setApprovedEndpoint,remoteQuery,check,list,search,download};
