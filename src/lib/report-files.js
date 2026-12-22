'use strict';
const {zipRead}=require('./office');
const docName=name=>typeof name==='string' && /.+\.(docx|xlsx|pptx|pdf|txt|csv|md)$/i.test(name);
function checkDocument(name,bytes){
  const fail=()=>{throw Object.assign(Error('请检查附件格式和文件名，单个文件不能超过 10 MB'),{status:400})};
  if(!docName(name)||name.length>150||/[\\/:*?"<>|\x00-\x1f\x7f]/.test(name)||!bytes?.length||bytes.length>10*1024*1024)fail();
  const ext=name.split('.').pop().toLowerCase();
  if(ext==='pdf'){
    if(!bytes.subarray(0,1024).includes('%PDF-'))fail();
  }else if(['docx','xlsx','pptx'].includes(ext)){
    try{
      const entries=zipRead(bytes,{entries:5000,bytes:12*1024*1024});
      const main={docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'}[ext];
      if(!entries[main]||Object.keys(entries).some(n=>/vbaProject\.bin$/i.test(n)))fail();
    }catch{fail()}
  }else if(bytes.includes(0)&&!['fffe','feff'].includes(bytes.subarray(0,2).toString('hex')))fail();
}
function sendDocument(res,name,bytes){
  checkDocument(name,bytes);
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,
    'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(name),
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'none'; sandbox"});
  res.end(bytes);
}
module.exports={docName,checkDocument,sendDocument};
