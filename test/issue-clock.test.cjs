'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {issueStamp,issueTime}=require('../src/lib/issue-time');
const {parseDate}=require('../src/lib/data-import');

function render(rows){
  const fixture={
    API:{get:async()=>({rows,statusCounts:{},total:rows.length,open:rows.length,high:0,linked:0})},
    Date:class extends Date {static now(){return Date.parse('2026-12-22T14:16:00Z')}},
  };
  fixture.window=fixture;
  for(const js of ['ui','pages-today']){
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/js',js+'.js'),'utf8'),fixture);
  }
  return fixture;
}
test('all submission displays use Beijing time, including offset and legacy records',()=>{
  const {UI}=render([]);
  for(const [input,expected] of [
    ['2026-12-22T01:16:42.123Z','2026-12-22 09:16'],
    ['2026-12-22T01:16:42.123+00:00','2026-12-22 09:16'],
    ['2026-12-21T17:16:42-08:00','2026-12-22 09:16'],
    ['2026-12-22 09:16','2026-12-22 09:16'],
    ['2026-12-31T16:01:00Z','2027-01-01 00:01'],
    ['2026-12-22','2026-12-22'],
  ]){
    assert.equal(UI.dt(input),expected);
    assert.equal(issueStamp(input),expected);
  }
  assert.equal(issueStamp(null),'');
  assert.equal(UI.dt(''),'—');
  assert.equal(issueTime('2026-12-22 09:16'),Date.parse('2026-12-22T01:16:00Z'));
});
test('matters show the initial submission, independent of incident date and last edit',async()=>{
  const row={id:'QI-test',title:'抽检发现超差',severity:'B',status:'整改中',
    createdAt:'2026-12-22T01:16:00Z',occurredAt:parseDate('2026-12-21T17:23'),updatedAt:'2026-12-22T05:00:00Z'};
  const ctx=render([row]);
  for(const status of ['','open','整改中']){
    ctx.MatterFilter.status=status;
    const html=await ctx.Pages.matters.render();
    assert.match(html,/提交时间/);
    assert.match(html,/2026-12-22 09:16/);
    assert.match(html,/不足 1 天/);
    assert.doesNotMatch(html,/17:23|13:00/);
  }
  row.status='已关闭';
  row.createdAt='2026-12-10T01:16:00Z';
  row.closedAt='2026-12-11T01:16:01+00:00';
  assert.match(await ctx.Pages.matters.render(),/>1 天</);
  row.createdAt='';
  assert.doesNotMatch(await ctx.Pages.matters.render(),/NaN|Invalid Date|17:23|13:00/);
});
