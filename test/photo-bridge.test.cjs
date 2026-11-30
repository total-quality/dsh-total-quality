'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createBridge} = require('../llm-bridge.cjs');

test('photo calls use a declared vision model and pass an attachment block', async () => {
  const request = {data:Buffer.from([137,80,78,71,13,10,26,10]),mediaType:'image/png',name:'evidence.png'};
  let attachmentSaves = 0;
  let seen;
  const config={provider:'fixture-vision',model:'images'};
  const attachment={attachmentId:'photo',mediaType:'image/png',name:'evidence.png',width:1,height:1,bytes:8};
  const ctx={get(service) {
    if (service==='agentDefaultModel') return {currentSelection:()=>config};
    if (service==='attachments') return {async saveImage(photo) { attachmentSaves++; assert.deepEqual(photo,request); return attachment; }};
    return {async prepareCall(route) {
      const vision=route.provider==='fixture-vision';
      return {config:route,inputModalities:vision?['text','image']:['text'],async *stream(options) {
        seen={route,options};
        yield {type:'text-delta',text:'附件中可见划痕'};
        yield {type:'finish',reason:{kind:'stop'}};
      }};
    }};
  }};
  const bridge=createBridge(ctx);
  const result=await bridge.complete({system:'只观察',user:'看一下照片',photo:request});
  assert.match(result.text,/划痕/);
  assert.equal(attachmentSaves,1);
  assert.equal(seen.route.provider,config.provider);
  assert.deepEqual(seen.options.messages[0].content,[{type:'text',text:'看一下照片'},{type:'image',attachment}]);
  config.provider='text-only';
  await assert.rejects(bridge.complete({system:'只观察',user:'看一下照片',photo:request}),{status:409});
  assert.equal(attachmentSaves,1);
});
