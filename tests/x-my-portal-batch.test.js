const {test}=require('node:test');
const assert=require('node:assert/strict');
const {nextBatch,validateBatchResponse,resolveSource,isHistoryRoute}=require('../scripts/x-my-portal-capture.user.js');
const posts=Array.from({length:41},(_,i)=>({postId:String(i+1),text:'本文'}));
test('packs at most 20 in order and retains final remainder',()=>{assert.deepEqual(nextBatch(posts,0),posts.slice(0,20));assert.deepEqual(nextBatch(posts,20),posts.slice(20,40));assert.deepEqual(nextBatch(posts,40),posts.slice(40));});
test('UTF-8 size guard never silently drops an oversized item',()=>{const p={postId:'1',text:'😀'.repeat(60000)};assert.equal(nextBatch([p,p],0).length,1);assert.deepEqual(nextBatch([{text:'😀'.repeat(100000)}],0),[]);});
test('receipt order and identity validated, per-item errors accepted',()=>{const batch=posts.slice(0,2),results=[{index:0,ok:true,postId:'1',duplicate:true},{index:1,ok:false,status:400,error:'bad'}];assert.deepEqual(validateBatchResponse({ok:true,results},batch),results);assert.throws(()=>validateBatchResponse({ok:true,results:[{...results[0],postId:'9'},results[1]]},batch));assert.throws(()=>validateBatchResponse({ok:true,results:results.slice(0,1)},batch));});

test('history tab navigation, direct likes reload, and ambiguous transitions',()=>{
  assert.equal(resolveSource('/i/history','bookmarks'),'bookmarks');
  assert.equal(resolveSource('/i/history/likes','likes'),'likes');
  assert.equal(resolveSource('/i/history/likes/'),'likes');
  assert.equal(resolveSource('/i/history/likes','bookmarks'),null);
  assert.equal(resolveSource('/i/history/bookmarks','likes'),null);
  assert.equal(resolveSource('/i/history/bookmarks'),'bookmarks');
  assert.equal(resolveSource('/i/history'),null);
  assert.equal(resolveSource('/i/history/unknown','likes'),null);
  assert.equal(isHistoryRoute('/i/history/unknown'),true);
  assert.equal(isHistoryRoute('/i/history/likes'),true);
  assert.equal(isHistoryRoute('/i/history-other'),false);
  assert.equal(resolveSource('/example/likes'),'likes');
  assert.equal(resolveSource('/i/bookmarks/folder1'),'bookmarks');
  assert.equal(resolveSource('/home'),null);
});
