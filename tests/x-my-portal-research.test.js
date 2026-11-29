const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseDisplayedCount,researchCandidate}=require('../scripts/x-my-portal-capture.user.js');
const now=Date.parse('2026-11-29T12:00:00Z');
const p={text:'文章だけで読んでも意味が通じる投稿です。',postedAt:'2026-11-29T09:00:00Z',metrics:{likes:'300',reposts:'15',views:'2万'},media:[],context:{}};
test('displayed counts including Japanese and English abbreviations',()=>{for(const [v,n] of [['1.2万',12000],['1.2K',1200],['2,300',2300],['１２３',123],['0',0]])assert.equal(parseDisplayedCount(v),n);assert.equal(parseDisplayedCount('12 likes'),null);assert.equal(parseDisplayedCount('unknown'),null);});
test('balanced text, relative engagement and age',()=>{assert.equal(researchCandidate(p,'balanced',now).preset,'balanced');assert.equal(researchCandidate(p,'strict',now),null);assert.equal(researchCandidate({...p,metrics:{likes:'50',reposts:'5'}},'discovery',now).preset,'discovery');assert.equal(researchCandidate({...p,metrics:{likes:'300',views:'100万'}},'balanced',now),null);assert.equal(researchCandidate({...p,postedAt:'2026-10-01'},'balanced',now),null);});
test('exclude media, quotes, links and collapsed previews',()=>{for(const patch of [{media:['a']},{context:{quote:{postId:'2'}}},{context:{mediaDetails:[{}]}},{context:{links:[{}]}},{truncated:true},{text:'This is a link https://x.com/test'},{text:'短い'}])assert.equal(researchCandidate({...p,...patch},'balanced',now),null);});
