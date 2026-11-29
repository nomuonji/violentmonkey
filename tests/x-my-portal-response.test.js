const {test}=require('node:test');
const assert=require('node:assert/strict');
const {extract}=require('../scripts/x-my-portal-response.user.js');
const tweet={rest_id:'123',legacy:{full_text:'short',favorite_count:0,entities:{}},core:{user_results:{result:{core:{screen_name:'test'}}}},note_tweet:{note_tweet_results:{result:{text:'full long text'}}}};
const entries=[{entryId:'tweet-123',content:{itemContent:{tweet_results:{result:tweet}}}},{entryId:'tweet-999',content:{itemContent:{tweet_results:{result:tweet}}}}];
const timeline={instructions:[{entries}]};
test('verified bookmark shape, exact ID match, note body and zero count',()=>{const a=extract({data:{bookmark_timeline_v2:{timeline}}},'Bookmarks');assert.equal(a.length,1);assert.equal(a[0].text,'full long text');assert.equal(a[0].counters.favorite_count,0);});
test('candidate Likes shape is supported, mismatched shape ignored',()=>{assert.equal(extract({data:{user:{result:{timeline_v2:{timeline}}}}},'Likes').length,1);assert.deepEqual(extract({data:{bookmark_timeline_v2:{timeline}}},'Likes'),[]);});
