// ==UserScript==
// @name         My Portal X Saved Posts
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      1.7.1
// @description  Save displayed X likes/bookmarks and opt-in text research candidates to private My Portal datasets.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://mobile.x.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      my-portal-agent.netlify.app
// @noframes
// @updateURL    https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/x-my-portal-capture.user.js
// @downloadURL  https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/x-my-portal-capture.user.js
// ==/UserScript==
(() => {
  'use strict';

  const BATCH_LIMIT=20, BATCH_BYTES=380000;
  function nextBatch(posts,start){
    const batch=[],encoder=new TextEncoder();
    for(let i=start;i<posts.length&&batch.length<BATCH_LIMIT;i++){
      const candidate=[...batch,posts[i]];
      if(encoder.encode(JSON.stringify({posts:candidate})).length>BATCH_BYTES)break;
      batch.push(posts[i]);
    }
    return batch;
  }
  function validateBatchResponse(data,batch){
    if(data?.ok!==true||!Array.isArray(data.results)||data.results.length!==batch.length)throw Error('一括API応答を確認できません');
    for(let i=0;i<batch.length;i++){
      const r=data.results[i];
      if(r?.index!==i||!(r.ok===true&&r.postId===batch[i].postId&&typeof r.duplicate==='boolean'||r.ok===false&&r.status===400&&typeof r.error==='string'))throw Error('一括APIの投稿別応答が不正です');
    }
    return data.results;
  }
  function isHistoryRoute(pathname){
    return /^\/i\/history(?:\/|$)/.test(pathname);
  }
  function resolveSource(pathname,selected=null){
    const path=pathname.replace(/\/$/,'');
    if(path==='/i/history')return ['likes','bookmarks'].includes(selected)?selected:null;
    if(path==='/i/history/likes'||path==='/i/history/bookmarks'){
      const route=path.endsWith('/likes')?'likes':'bookmarks';
      // During SPA transitions, conflicting tab selection must not permit a misclassified write.
      return selected&&selected!==route?null:route;
    }
    if(path==='/i/bookmarks'||/^\/i\/bookmarks\/[A-Za-z0-9_-]+$/.test(path))return 'bookmarks';
    if(/^\/[A-Za-z0-9_]{1,15}\/likes$/.test(path))return 'likes';
    return null;
  }

  const RESEARCH_PRESETS={
    discovery:{likes:50,reposts:5,alternative:150},
    balanced:{likes:100,reposts:10,alternative:300},
    strict:{likes:500,reposts:30,alternative:1000}
  };
  function parseDisplayedCount(value){
    if(typeof value!=='string')return null;
    const m=/^(\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+)\s*(万|億|[KMB])?$/i.exec(value.normalize('NFKC').trim());
    if(!m)return null;
    const multiplier={万:10000,億:100000000,K:1000,M:1000000,B:1000000000}[m[2]?.toUpperCase()]||1;
    const n=Number(m[1].replace(/,/g,''))*multiplier;
    return Number.isFinite(n)&&n>=0?n:null;
  }
  function researchCandidate(post,preset,now=Date.now()){
    const rule=RESEARCH_PRESETS[preset];
    if(!rule||typeof post?.text!=='string'||post.truncated||post.media?.length||post.context?.mediaDetails?.length||post.context?.quote||post.context?.links?.length)return null;
    const text=post.text.trim(),len=Array.from(text).length;
    if(len<12||len>500||!/\p{L}/u.test(text)||/https?:\/\/|www\./i.test(text)||/^@/.test(text))return null;
    const ageHours=(now-Date.parse(post.postedAt))/3600000;
    if(!Number.isFinite(ageHours)||ageHours< -0.1||ageHours>14*24)return null;
    const likes=parseDisplayedCount(post.metrics?.likes),reposts=parseDisplayedCount(post.metrics?.reposts),views=parseDisplayedCount(post.metrics?.views);
    if(likes===null||likes<rule.likes||!(likes>=rule.alternative||reposts!==null&&reposts>=rule.reposts))return null;
    if(views!==null&&views>=1000&&likes/views<0.003)return null;
    return {version:1,preset,ageHours:Math.max(0,ageHours)};
  }
  if(typeof module==='object'&&module.exports){module.exports={nextBatch,validateBatchResponse,resolveSource,isHistoryRoute,parseDisplayedCount,researchCandidate};return;}

  const ENDPOINT = 'https://my-portal-agent.netlify.app/api/x-saved-posts/capture';
  const KEY = 'xSavedCaptureKey';
  const KEY_RE = /^xcap\.[a-f0-9]{64}\.[a-f0-9]{64}$/;
  const BUTTON_CLASS = 'mp-x-saved-capture';
  const saved = new Map(); // source:postId -> outcome from the latest confirmed Portal response
  const pending = new Set();
  const PANEL_ID = 'mp-x-bulk-sync';
  let bulk = null;
  let lastResult = '';
  let panelPath = '';
  let collection = null;
  const COLLECTION_LIMIT = 2000;
  const RESPONSE_CACHE_LIMIT = 2000;
  const RECEIPT_LIMIT = 2000;
  const responseCache=new Map();
  const receipts=new Map();
  let companionStatus=null;
  document.addEventListener('mp-x-normal-response-status-v1',event=>{
    try{if(typeof event.detail!=='string'||event.detail.length>4096)return;const v=JSON.parse(event.detail);if(['1.1.0','1.1.1'].includes(v?.version)&&v.counts){companionStatus=v;schedule();}}catch{}
  });
  const RESPONSE_EVENT='mp-x-normal-response-v1';
  document.addEventListener(RESPONSE_EVENT,event=>{
    try{
      if(typeof event.detail!=='string'||event.detail.length>16000000)return;
      const items=JSON.parse(event.detail);
      if(!Array.isArray(items)||items.length>400)return;
      for(const item of items){
        if(!['Bookmarks','Likes'].includes(item?.operation)||!/^\d{1,24}$/.test(item.postId)||item.entryIdMatchesPostId!==true||!['legacy.full_text','note_tweet.note_tweet_results.result.text'].includes(item.textSourceField)||typeof item.text!=='string')continue;
        const key=item.operation+':'+item.postId;
        const old=responseCache.get(key);
        if(old?.textSourceField?.startsWith('note_tweet')&&!item.textSourceField.startsWith('note_tweet'))continue;
        responseCache.delete(key);responseCache.set(key,item);
      }
      while(responseCache.size>RESPONSE_CACHE_LIMIT)responseCache.delete(responseCache.keys().next().value);
      schedule();
    }catch{}
  });
  function historySource(){
    const tabs=[...document.querySelectorAll('[role="tab"][aria-selected="true"],[role="tab"][aria-current="page"]')];
    for(const tab of tabs){
      const label=(tab.innerText||tab.getAttribute('aria-label')||'').trim();
      if(/^(いいね|Likes)$/.test(label))return 'likes';
      if(/^(ブックマーク|Bookmarks)$/.test(label))return 'bookmarks';
    }
    return null;
  }
  function source() {
    const path = location.pathname.replace(/\/$/, '');
    return resolveSource(path, isHistoryRoute(path) ? historySource() : null);
  }
  function setKey() {
    const value = prompt('My PortalのX投稿保存専用キーを入力（Violentmonkey内にのみ保存）', '');
    if (value === null) return false;
    const key = value.trim();
    if (!KEY_RE.test(key)) { alert('送信キーの形式が正しくありません'); return false; }
    GM_setValue(KEY, key);
    saved.clear();receipts.clear();
    lastResult='';
    repaint();
    return true;
  }
  GM_registerMenuCommand('My Portal X保存：送信キー設定', setKey);
  GM_registerMenuCommand('My Portal X保存：送信キー削除', () => { GM_setValue(KEY, ''); saved.clear(); receipts.clear(); lastResult=''; repaint(); });
  GM_registerMenuCommand('My Portal X保存：受信箱を開く', () => window.open('https://my-portal-agent.netlify.app/social-archive', '_blank', 'noopener,noreferrer'));
  // Only the outer post. Never expand a quoted card or click "Show more".
  const own = (article, node) => node.closest('article') === article && !node.closest('div[role="link"]');
  const one = (article, selector) => [...article.querySelectorAll(selector)].find(node => own(article,node));
  function displayedText(node) {
    if (!node) return '';
    // innerText excludes hidden DOM; emoji images retain their visible alt text.
    const walk = n => {
      if (n.nodeType === Node.TEXT_NODE) return n.nodeValue || '';
      if (n.nodeType !== Node.ELEMENT_NODE || n.hidden || n.getAttribute('aria-hidden') === 'true') return '';
      const style = getComputedStyle(n);
      if (style.display === 'none' || style.visibility === 'hidden') return '';
      if (n.tagName === 'IMG') return n.getAttribute('alt') || '';
      if (n.tagName === 'BR') return '\n';
      if (['BUTTON','SVG','SCRIPT','STYLE'].includes(n.tagName.toUpperCase())) return '';
      const text = [...n.childNodes].map(walk).join('');
      return style.display === 'block' ? text+'\n' : text;
    };
    return walk(node).trim();
  }
  function identity(article) {
    const time = one(article,'a[href*="/status/"] time');
    const link = time?.closest('a');
    if (!link) return null;
    let url;
    try { url = new URL(link.getAttribute('href'), location.origin); } catch { return null; }
    if (!['x.com','twitter.com','mobile.x.com'].includes(url.hostname)) return null;
    const m = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,24})\/?$/.exec(url.pathname);
    return m ? {handle:m[1],postId:m[2],postedAt:time.getAttribute('datetime')} : null;
  }

  function typedMedia(root,accept) {
    const items=[];
    for(const n of root.querySelectorAll('[data-testid="tweetPhoto"] img, video[poster], video')){
      if(!accept(n))continue;
      const isVideo=n.tagName==='VIDEO';
      const url=isVideo?n.poster:n.currentSrc||n.src;
      const videoUrl=isVideo?(n.currentSrc||n.src||''):'';
      const type=isVideo?(n.closest('[data-testid="videoPlayer"]')?.querySelector('[aria-label="GIF"],[data-testid="gifLabel"]')?'gif':'video'):'photo';
      let image='',video='';
      try{const u=new URL(url);if(u.protocol==='https:'&&u.hostname==='pbs.twimg.com')image=u.href;}catch{}
      try{const u=new URL(videoUrl);if(u.protocol==='https:'&&u.hostname==='video.twimg.com')video=u.href;}catch{}
      if(image||video)items.push({type,...(image?{url:image}:{}),...(video?{videoUrl:video}:{}),alt:n.getAttribute('alt')||''});
    }
    return items.slice(0,12);
  }
  function displayedContext(article,id) {
    const ctx={}, missing=[];
    const user=one(article,'[data-testid="User-Name"]');
    const author={};
    if(user){
      const link=[...user.querySelectorAll('a[href]')].find(n=>n.getAttribute('href')?.toLowerCase()==='/'+id.handle.toLowerCase()&&!displayedText(n).startsWith('@'));
      const displayName=displayedText(link);
      if(displayName)author.displayName=displayName;
      if(user.querySelector('[data-testid="icon-verified"],[aria-label="Verified account"],[aria-label="認証済みアカウント"]'))author.verified=true;
    }
    const avatar=one(article,'[data-testid="Tweet-User-Avatar"] img,[data-testid="Tweet-User-Avatar"] [role="img"] img');
    if(avatar)author.avatarUrl=avatar.currentSrc||avatar.src;
    if(Object.keys(author).length)ctx.author=author;
    if(!author.displayName)missing.push('投稿者表示名');
    if(!author.avatarUrl)missing.push('プロフィール画像');
    const textNode=one(article,'[data-testid="tweetText"]');
    const links=[],hashtags=[],mentions=[];
    for(const a of textNode?.querySelectorAll('a[href]')||[]){
      if(!own(article,a))continue;
      const label=displayedText(a);
      if(label.startsWith('#'))hashtags.push(label);
      else if(label.startsWith('@'))mentions.push(label);
      else {
        const target=a.getAttribute('href');
        try{const u=new URL(target,location.origin);if(u.protocol==='https:')links.push({url:u.href,label});}catch{}
      }
    }
    ctx.links=links.slice(0,30);ctx.hashtags=hashtags.slice(0,30);ctx.mentions=mentions.slice(0,30);
    ctx.mediaDetails=typedMedia(article,n=>own(article,n));
    // A quoted card is a distinct visible role=link region; never follow its URL.
    for(const card of article.querySelectorAll('div[role="link"]')){
      if(card.closest('article')!==article)continue;
      const time=card.querySelector('a[href*="/status/"] time');
      const anchor=time?.closest('a');
      if(!anchor)continue;
      let m;try{const u=new URL(anchor.getAttribute('href'),location.origin);if(['x.com','twitter.com','mobile.x.com'].includes(u.hostname))m=/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,24})\/?$/.exec(u.pathname);}catch{}
      if(!m||m[2]===id.postId)continue;
      ctx.quote={handle:m[1],postId:m[2],postedAt:time.getAttribute('datetime'),text:displayedText(card.querySelector('[data-testid="tweetText"]')),truncated:Boolean(card.querySelector('[data-testid="tweet-text-show-more-link"]')),mediaDetails:typedMedia(card,n=>n.closest('article')===article)};
      if(!ctx.quote.text&&!ctx.quote.mediaDetails.length)missing.push('引用本文');
      break;
    }
    if(!ctx.quote&&article.querySelector('div[role="link"] [data-testid="tweetText"]'))missing.push('引用投稿ID');
    const social=one(article,'[data-testid="socialContext"]');
    if(social)ctx.threadContext=displayedText(social);
    const reply=one(article,'[data-testid="replyingTo"],[data-testid="replyingToContext"]');
    if(reply){ctx.replyContext=displayedText(reply);ctx.replyTo=[...reply.querySelectorAll('a[href]')].map(displayedText).filter(v=>v.startsWith('@'));}
    if(ctx.mediaDetails.some(m=>m.type!=='photo'&&!m.videoUrl))missing.push('動画URL（未表示）');
    ctx.missing=missing;
    return ctx;
  }


  function responsePayload(item){
    const author=item.author||{};
    const mediaDetails=(Array.isArray(item.media)?item.media:[]).map(m=>({
      type:m.type==='animated_gif'?'gif':m.type,url:m.mediaUrl,alt:m.altText,mediaId:m.mediaId,width:m.width,height:m.height,durationMs:m.durationMs,videoVariants:m.videoVariants
    })).filter(m=>['photo','gif','video'].includes(m.type));
    const metrics={};
    for(const [k,v] of Object.entries({replies:item.counters?.reply_count,reposts:item.counters?.retweet_count,likes:item.counters?.favorite_count,quotes:item.counters?.quote_count,bookmarks:item.counters?.bookmark_count,views:item.viewCount})){
      if(v!==null&&v!==undefined&&/^\d+$/.test(String(v)))metrics[k]=String(v);
    }
    const provenance={textSourceField:item.textSourceField,observedAt:item.observedAt,operation:item.operation};
    const ctx={author:{displayName:author.name,userId:author.userId,avatarUrl:author.avatarUrl,bio:author.bio,verified:author.verified,followersCount:author.followersCount,followingCount:author.followingCount},language:item.language,replyToPostId:item.replyToPostId,mediaDetails,
      links:(item.entities?.urls||[]).map(u=>({url:u.expandedUrl||u.url,label:u.displayUrl||''})),
      hashtags:(item.entities?.hashtags||[]).map(t=>'#'+t),mentions:(item.entities?.mentions||[]).filter(m=>m.handle).map(m=>'@'+m.handle)};
    if(item.quote?.author?.handle&&item.quote.postId!==item.postId){
      const q=responsePayload({...item.quote,quote:null,operation:item.operation,observedAt:item.observedAt});
      ctx.quote={postId:item.quote.postId,handle:item.quote.author.handle,postedAt:item.quote.createdAt,text:q.text,truncated:q.truncated,provenance:q.provenance,mediaDetails:q.context.mediaDetails};
    }
    return {text:item.text,metrics,media:mediaDetails.map(m=>m.url).filter(Boolean).slice(0,8),context:ctx,provenance,truncated:!item.textSourceField?.startsWith('note_tweet')};
  }
  function matchingResponse(id,origin){
    if(origin!=='likes'&&origin!=='bookmarks')return null;
    const item=responseCache.get((origin==='likes'?'Likes':'Bookmarks')+':'+id.postId);
    if(!item||item.author?.handle?.toLowerCase()!==id.handle.toLowerCase())return null;
    return item;
  }

  function extract(article, origin) {
    const id = identity(article);
    if (!id) throw Error('投稿IDを確認できません');
    const text = displayedText(one(article,'[data-testid="tweetText"]'));
    const media = [...article.querySelectorAll('[data-testid="tweetPhoto"] img, video[poster]')]
      .filter(n=>own(article,n)).map(n=>n.tagName==='VIDEO'?n.poster:n.currentSrc||n.src)
      .filter(u=>{try{return new URL(u).hostname==='pbs.twimg.com';}catch{return false;}});
    const response=matchingResponse(id,origin);
    if (!text && !media.length && !response?.text) throw Error('表示中の本文・画像を確認できません');
    const metrics = {};
    for (const [field,selector] of Object.entries({likes:'[data-testid="like"],[data-testid="unlike"]',reposts:'[data-testid="retweet"],[data-testid="unretweet"]',replies:'[data-testid="reply"]',bookmarks:'[data-testid="bookmark"],[data-testid="removeBookmark"]',views:'a[href$="/analytics"]',quotes:'[data-testid="quoteCount"]'})) {
      const el = one(article, selector);
      const value = (el?.innerText || '').trim();
      if (value) metrics[field] = value;
    }
    const dom={...id,source:origin,text,media:[...new Set(media)].slice(0,8),metrics,context:displayedContext(article,id),truncated:Boolean(one(article,'[data-testid="tweet-text-show-more-link"]')),provenance:{textSourceField:'dom'}};
    if(!response)return dom;
    const r=responsePayload(response);
    const useResponse=r.provenance.textSourceField.startsWith('note_tweet')||(!text||r.text.length>=text.length);
    const context={...dom.context,...r.context,author:{...dom.context.author,...Object.fromEntries(Object.entries(r.context.author).filter(([,v])=>v!==null&&v!==undefined))}};
    for(const k of ['links','hashtags','mentions','mediaDetails'])if(!r.context[k]?.length&&dom.context[k]?.length)context[k]=dom.context[k];
    if(context.quote&&dom.context.quote?.postId===context.quote.postId&&dom.context.quote.text?.length>context.quote.text?.length&&!context.quote.provenance?.textSourceField?.startsWith('note_tweet'))context.quote=dom.context.quote;
    if(context.missing)context.missing=context.missing.filter(m=>!(m==='投稿者表示名'&&context.author.displayName)&&!(m==='プロフィール画像'&&context.author.avatarUrl)&&!(m==='引用投稿ID'&&context.quote));
    return {...dom,postedAt:response.createdAt||dom.postedAt,text:useResponse?r.text:dom.text,truncated:useResponse?r.truncated:dom.truncated,provenance:useResponse?r.provenance:dom.provenance,metrics:{...dom.metrics,...r.metrics},media:r.media.length?r.media:dom.media,context};
  }
  function send(payload,key) {
    return new Promise((resolve,reject)=>GM_xmlhttpRequest({
      method:'POST',url:ENDPOINT,anonymous:true,timeout:20000,redirect:'error',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      data:JSON.stringify(payload),
      onload:r=>{
        let data;try{data=JSON.parse(r.responseText);}catch{reject(Error('受信APIが未公開か、応答形式が不正です'));return;}
        if(r.status===401){reject(Object.assign(Error('送信キーが無効です。再設定してください'),{status:401}));return;}
        if(r.status<200||r.status>=300||data.ok!==true||data.postId!==payload.postId||typeof data.duplicate!=='boolean'){reject(Object.assign(Error(data.error||'HTTP '+r.status),{status:r.status}));return;}
        resolve(data);
      },
      onerror:()=>reject(Error('My Portalとの通信に失敗しました')),
      ontimeout:()=>reject(Error('通信がタイムアウトしました'))
    }));
  }

  function sendBatch(batch,key){
    return new Promise((resolve,reject)=>GM_xmlhttpRequest({
      method:'POST',url:ENDPOINT+'-batch',anonymous:true,timeout:60000,redirect:'error',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      data:JSON.stringify({posts:batch}),
      onload:r=>{
        if(r.status===401){reject(Error('送信キーが無効です。再設定してください'));return;}
        if(r.status===404||r.status===405){reject(Error('一括同期APIが未反映です。My Portalの更新を確認してください'));return;}
        let data;try{data=JSON.parse(r.responseText);}catch{reject(Error('一括API応答が不正です'));return;}
        if(r.status<200||r.status>=300){reject(Error(data.error||'HTTP '+r.status));return;}
        try{resolve(validateBatchResponse(data,batch));}catch(e){reject(e);}
      },
      onerror:()=>reject(Error('My Portalとの通信に失敗しました')),
      ontimeout:()=>reject(Error('通信がタイムアウトしました'))
    }));
  }

  // Snapshot the articles that X has already rendered, without fetching or navigating.
  function collectDisplayed(origin) {
    const result = new Map();
    let skipped = 0;
    for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
      try {
        const post = extract(article,origin);
        const previous = result.get(post.postId);
        if (!previous || (previous.truncated && !post.truncated)) result.set(post.postId,post);
      } catch { skipped++; }
    }
    return {posts:result,skipped};
  }
  function mergeCollection(posts) {
    if (!collection) return;
    for (const [id,post] of posts) {
      if (collection.done.has(id)) continue;
      const previous = collection.posts.get(id);
      if (previous && !previous.truncated && post.truncated) continue;
      if (!previous && collection.posts.size >= COLLECTION_LIMIT) { collection.full=true; continue; }
      collection.posts.set(id,post);
    }
  }
  function updateText(node,text) {
    if (node.textContent !== text) node.textContent=text;
  }
  function repaint() {
    for (const button of document.querySelectorAll('.'+BUTTON_CLASS)) paint(button,button.dataset.capture);
    schedule();
  }
  function recordOutcome(id,response,key,payload) {
    if (GM_getValue(KEY,'')!==key) return;
    saved.set(id,response.duplicate?'existing':'new');
    receipts.set(id,{sentField:payload.provenance?.textSourceField||'dom',sentLength:payload.text.length,verification:response.verification?.version===1?response.verification:null});
    while(receipts.size>RECEIPT_LIMIT)receipts.delete(receipts.keys().next().value);
  }
  function runSummary(run) {
    return '新規保存 '+run.created+'件｜既存登録済み '+run.updated+'件｜失敗 '+run.failed+'件';
  }
  async function bulkSync(event) {
    event.preventDefault(); event.stopPropagation();
    if (!event.isTrusted || bulk || pending.size) return;
    const origin=source();
    if (!origin) return;
    const path=location.pathname;
    const snapshot=collectDisplayed(origin);
    mergeCollection(snapshot.posts);
    const posts=[...(collection?.posts || snapshot.posts).values()];
    if (!posts.length) {lastResult='保存対象の投稿がありません';schedule();return;}
    if (!KEY_RE.test(String(GM_getValue(KEY,'')||''))&&!setKey()) return;
    const key=String(GM_getValue(KEY,''));
    const run={path,origin,total:posts.length,processed:0,created:0,updated:0,failed:0,unknown:0,existingStreak:0,firstExisting:null,cancelled:false,error:''};
    bulk=run; lastResult=''; repaint();
    // Sequential bounded batches go only to My Portal. No automatic retries or X requests.
    try {
      for(let offset=0;offset<posts.length;){
        if(run.cancelled||location.pathname!==path||source()!==origin||GM_getValue(KEY,'')!==key)break;
        const batch=nextBatch(posts,offset);
        if(!batch.length){
          const payload=posts[offset++];
          run.failed++;run.processed++;run.existingStreak=0;run.error='投稿データが一括APIのサイズ上限を超過';
          saved.set(origin+':'+payload.postId,'failed');repaint();continue;
        }
        for(const payload of batch)pending.add(origin+':'+payload.postId);
        repaint();
        try{
          const results=await sendBatch(batch,key);
          for(let i=0;i<batch.length;i++){
            const payload=batch[i],response=results[i],id=origin+':'+payload.postId;
            if(response.ok){
              if(response.duplicate){
                run.updated++;run.existingStreak++;
                if(run.firstExisting===null)run.firstExisting=run.processed+1;
              }else{run.created++;run.existingStreak=0;}
              recordOutcome(id,response,key,payload);
              if(collection?.path===path&&source()===origin){collection.posts.delete(payload.postId);collection.done.add(payload.postId);}
            }else{
              run.failed++;run.existingStreak=0;run.error=response.error;
              if(GM_getValue(KEY,'')===key)saved.set(id,'failed');
            }
            run.processed++;
          }
          offset+=batch.length;
        }catch(error){
          // A lost reply may follow a committed transaction. Never report these as definitely failed or auto-retry.
          run.unknown=batch.length;run.error=error.message;run.existingStreak=0;
          for(const payload of batch)if(GM_getValue(KEY,'')===key)saved.delete(origin+':'+payload.postId);
          break;
        }finally{
          for(const payload of batch)pending.delete(origin+':'+payload.postId);
          repaint();
        }
      }
    } finally {
      const remaining=run.total-run.processed-run.unknown;
      if(location.pathname===path&&source()===origin&&GM_getValue(KEY,'')===key){
        const complete=remaining===0&&!run.unknown&&!run.failed&&!snapshot.skipped&&!collection?.full;
        const status=complete
          ? (run.created===0?'今回の対象は全件登録済みでした。':'今回の対象は全件同期完了。')
          : '未確認・未送信の投稿が残っています。';
        lastResult=runSummary(run)+'｜結果未確認 '+run.unknown+'件｜未送信 '+remaining+'件｜取得不可 '+snapshot.skipped+'件。'+status
          +(run.firstExisting!==null?' 最初の既存投稿：'+run.firstExisting+'件目。':'')
          +(run.existingStreak?' 末尾の連続既存：'+run.existingStreak+'件。':'')
          +(collection?.full?' 収集上限に到達。':'')
          +(run.error?'｜'+run.error:'');
      }
      bulk=null;repaint();
    }
  }

  function diagnosticText(origin){
    const lines=['同期 v1.7.1｜補助 '+(companionStatus?.version||'未確認'),'選択中：'+(origin||'判別不能')+'｜経路 '+location.pathname];
    if(companionStatus){
      for(const op of ['Bookmarks','Likes']){
        const c=companionStatus.counts?.[op]||{};
        lines.push(op+' 応答 '+(c.responses||0)+'／解析投稿 '+(c.parsed||0)+'／空 '+(c.empty||0)+'／エラー '+(c.errors||0));
      }
    }else lines.push('補助スクリプト未確認。導入後、通常のページ再読み込みで確認。');
    if(!origin){
      lines.push('タブ：'+[...document.querySelectorAll('[role="tab"]')].slice(0,12).map(t=>((t.innerText||t.getAttribute('aria-label')||'').trim().slice(0,80))+' [selected='+t.getAttribute('aria-selected')+']').join(' / '));
      return lines.join('\n');
    }
    let matched=0,note=0,dom=0;
    const entries=[];
    for(const article of document.querySelectorAll('article[data-testid="tweet"]')){
      const id=identity(article);if(!id)continue;
      const item=matchingResponse(id,origin);
      const shown=displayedText(one(article,'[data-testid="tweetText"]')).length;
      if(item){matched++;if(item.textSourceField.startsWith('note_tweet'))note++;}else dom++;
      const receipt=receipts.get(origin+':'+id.postId);
      const v=receipt?.verification;
      entries.push(id.postId+'｜DOM '+shown+'｜'+(item?item.textSourceField+' '+item.text.length+(item.quote?'｜引用 '+item.quote.postId+' '+(item.quote.text?.length||0):''):'応答未捕捉')
        +(receipt?'｜送信 '+receipt.sentLength+' '+receipt.sentField+'｜'+(v?'保存 '+v.storedLengthUtf16+' '+v.completeness+'｜本文一致 '+(v.submittedTextMatches?'YES':'NO（既存本文保持等）')+'｜指標 '+(v.metricFields||[]).join(',')+'｜投稿者ID '+(v.hasAuthorId?'あり':'なし')+'｜媒体 '+v.mediaCount:'保存応答あり・検証情報なし（旧API等）'):'｜未同期'));
    }
    lines.push('表示投稿：応答一致 '+matched+'／NoteTweet '+note+'／DOMのみ '+dom);
    lines.push(...entries.slice(0,50));
    if(entries.length>50)lines.push('表示上限50件');
    return lines.join('\n');
  }


  // One visual shell for both mutually exclusive panels. Never dock over the bottom-right Grok/chat controls.
  function mountCompactPanel(panel,label){
    const styleId='mp-x-compact-panel-style';
    if(!document.getElementById(styleId)){
      const style=document.createElement('style');style.id=styleId;
      style.textContent=`
        .mp-x-compact-panel{position:fixed;top:14px;right:14px;bottom:auto;z-index:9999;box-sizing:border-box;width:228px;max-width:calc(100vw - 24px);padding:9px 10px;border:1px solid #7383aa55;border-radius:15px;background:linear-gradient(145deg,#20243af5,#151c2bf5);color:#eef0ff;box-shadow:0 4px 18px #0005;font:11px/1.45 system-ui,sans-serif;color-scheme:dark}
        .mp-x-compact-panel *{box-sizing:border-box}
        .mp-x-compact-panel [hidden]{display:none!important}
        .mp-x-compact-panel .mp-head{display:flex;align-items:center;gap:6px;min-height:20px}
        .mp-x-compact-panel .mp-star{color:#f8d18d;font-size:15px;line-height:1}
        .mp-x-compact-panel .mp-title{flex:1;min-width:0;font-size:12px;font-weight:750;letter-spacing:.02em}
        .mp-x-compact-panel .mp-body{display:grid;gap:6px;margin-top:6px}
        .mp-x-compact-panel .mp-row{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
        .mp-x-compact-panel button,.mp-x-compact-panel select{font:600 11px/1.35 system-ui,sans-serif;color:#eef0ff;background:#30374b;border:1px solid #7b89ab38;border-radius:999px;padding:4px 8px;cursor:pointer;min-height:25px}
        .mp-x-compact-panel button:hover,.mp-x-compact-panel select:hover{border-color:#a6b4e3}
        .mp-x-compact-panel button:focus-visible,.mp-x-compact-panel select:focus-visible,.mp-x-compact-panel summary:focus-visible{outline:2px solid #d3b8ff;outline-offset:2px}
        .mp-x-compact-panel button:disabled{opacity:.45;cursor:default}
        .mp-x-compact-panel [data-action="sync"],.mp-x-compact-panel [data-action="toggle"][aria-pressed="true"],.mp-x-compact-panel [data-action="collect"][aria-pressed="true"]{background:#c4b5fd;color:#241c3f;border-color:transparent}
        .mp-x-compact-panel [data-action="toggle"]{min-width:45px}
        .mp-x-compact-panel [data-action="collapse"]{min-height:20px;padding:0 6px;font-size:14px;background:transparent;border-color:transparent}
        .mp-x-compact-panel select{flex:1;min-width:0;max-width:100%;padding:4px 6px}
        .mp-x-compact-panel .mp-status{color:#c8d0e5;font-size:10px;line-height:1.45;overflow-wrap:anywhere}
        .mp-x-compact-panel details{color:#c8d0e5;border-top:1px solid #8794b32b;padding-top:5px}
        .mp-x-compact-panel summary{cursor:pointer;font-size:10px}
        .mp-x-compact-panel pre{margin:5px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;max-height:min(36vh,280px);overflow:auto;font:10px/1.5 monospace}
        .mp-x-compact-panel.mp-collapsed{width:auto;padding:6px 9px}
        @media(max-width:1399px){.mp-x-compact-panel{top:64px;right:12px}}
        @media(max-width:600px){.mp-x-compact-panel{top:104px;right:8px;max-width:calc(100vw - 16px)}}
      `;
      document.head.append(style);
    }
    panel.classList.add('mp-x-compact-panel');
    panel.setAttribute('aria-label',label);
    const head=document.createElement('div');head.className='mp-head';
    const star=document.createElement('span');star.className='mp-star';star.textContent='✦';star.setAttribute('aria-hidden','true');
    const title=document.createElement('strong');title.className='mp-title';title.textContent=label;
    const toggle=document.createElement('button');toggle.type='button';toggle.dataset.action='collapse';
    const body=document.createElement('div');body.className='mp-body';
    function setCollapsed(collapsed){
      body.hidden=collapsed;panel.classList.toggle('mp-collapsed',collapsed);
      toggle.setAttribute('aria-expanded',String(!collapsed));
      toggle.setAttribute('aria-label',collapsed?'パネルを開く':'パネルを折りたたむ');
      toggle.textContent=collapsed?'+':'−';
    }
    setCollapsed(window.matchMedia('(max-width: 1399px)').matches);
    toggle.addEventListener('click',event=>{if(event.isTrusted)setCollapsed(!body.hidden);});
    head.append(star,title,toggle);panel.append(head,body);return body;
  }

  function ensurePanel(origin, count) {
    let panel=document.getElementById(PANEL_ID);
    if(!panel){
      panel=document.createElement('section');panel.id=PANEL_ID;
      const body=mountCompactPanel(panel,'履歴同期');
      const row=document.createElement('div');row.className='mp-row';
      const button=(name,fn)=>{
        const b=document.createElement('button');b.type='button';b.dataset.action=name;
        b.addEventListener('click',fn);row.appendChild(b);return b;
      };
      button('sync',bulkSync);
      button('collect',event=>{
        event.preventDefault();event.stopPropagation();
        if(!event.isTrusted||bulk)return;
        if(collection){collection=null;lastResult='手動収集を終了しました（未送信の一時データは破棄）';}
        else {collection={path:location.pathname,posts:new Map(),done:new Set(),full:false};lastResult='手動でスクロールしてください。表示済みの投稿を一時収集します。';}
        schedule();
      });
      button('cancel',event=>{event.preventDefault();event.stopPropagation();if(event.isTrusted&&bulk){bulk.cancelled=true;schedule();}});
      const detail=document.createElement('div');detail.dataset.role='status';detail.setAttribute('aria-live','polite');detail.className='mp-status';
      const diagnostic=document.createElement('details');diagnostic.id='mp-x-sync-diagnostics';
      const summary=document.createElement('summary');summary.textContent='同期診断（エージェント検証）';
      const pre=document.createElement('pre');pre.dataset.role='diagnostics';
      diagnostic.append(summary,pre);diagnostic.addEventListener('toggle',schedule);
      body.append(row,detail,diagnostic);document.body.appendChild(panel);
    }
    updateText(panel.querySelector('.mp-title'),origin==='likes'?'いいね同期':origin==='bookmarks'?'ブックマーク同期':'履歴同期');
    const sync=panel.querySelector('[data-action="sync"]');
    const collect=panel.querySelector('[data-action="collect"]');
    const cancel=panel.querySelector('[data-action="cancel"]');
    const detail=panel.querySelector('[data-role="status"]');
    const total=collection?collection.posts.size:count;
    updateText(sync,bulk?'同期中 '+bulk.processed+'/'+bulk.total:'一括同期（'+total+'件）');
    sync.disabled=!origin||Boolean(bulk)||pending.size>0||!total;
    collect.disabled=!origin||Boolean(bulk);
    collect.setAttribute('aria-pressed',String(Boolean(collection)));
    updateText(collect,collection?'収集終了':'手動収集');
    collect.title=collection?'手動収集を終了':'手動スクロール収集';
    cancel.hidden=!bulk;cancel.disabled=Boolean(bulk?.cancelled);
    updateText(cancel,bulk?.cancelled?'停止中…':'停止');
    const diagnostic=panel.querySelector('#mp-x-sync-diagnostics');
    if(diagnostic?.open)updateText(diagnostic.querySelector('pre'),diagnosticText(origin));
    const observed=[...responseCache.values()].filter(p=>p.operation===(origin==='likes'?'Likes':'Bookmarks')).length;
    updateText(detail,bulk?runSummary(bulk)+(bulk.existingStreak?'｜連続既存 '+bulk.existingStreak+'件':''):(collection?'手動収集 '+total+'/'+COLLECTION_LIMIT+'件'+(collection.full?'（上限到達）':'')+'。'+(lastResult?' '+lastResult:''):(lastResult||'通常応答 '+observed+'件観測｜未観測はDOM取得（追加X通信なし）')));
  }

  function paint(button,id) {
    button.disabled=Boolean(bulk)||pending.has(id);
    const status=saved.get(id);
    const labels={existing:'既存 ✓',new:'新規 ✓',failed:'同期失敗'};
    const titles={existing:'同期前からMy Portalに登録されていた投稿（再保存可能）',new:'今回My Portalに新規保存した投稿（再保存可能）',failed:'直近の同期に失敗。再試行できます'};
    updateText(button,pending.has(id)?'保存中…':labels[status]||'＋ Portal');
    button.title=titles[status]||'表示中の投稿をMy Portalへ保存（未確認）';
    button.style.color=status==='existing'?'#0a9b70':status==='new'?'#1d9bf0':status==='failed'?'#e5484d':'inherit';
    button.style.fontWeight=status?'700':'400';
  }

  // Opt-in home feed research. Inspect only visible, already rendered posts; no X requests or interactions.
  const RESEARCH_PANEL='mp-x-text-research';
  const RESEARCH_ENABLED='xTextResearchEnabled';
  const RESEARCH_PRESET='xTextResearchPreset';
  const RESEARCH_DAILY=50;
  const RESEARCH_HISTORY=5000;
  const researchQueue=new Map();
  const researchAttempted=new Set();
  let researchTimer=null,researchBusy=false,researchMessage='',researchOwner='',researchLastScan=0;
  const homeRoute=()=>location.pathname.replace(/\/$/,'')==='/home';
  const researchActive=()=>homeRoute()&&document.visibilityState==='visible'&&GM_getValue(RESEARCH_ENABLED,false)===true;
  const researchKey=()=>String(GM_getValue(KEY,'')||'');
  const ownerOf=key=>KEY_RE.test(key)?key.split('.')[1]:'';
  const dayKey=()=>new Date().toISOString().slice(0,10);
  function researchState(owner){
    const raw=GM_getValue('xTextResearchHistory:'+owner,{});
    return {day:dayKey(),attempts:raw?.day===dayKey()&&Number.isInteger(raw.attempts)?Math.max(0,raw.attempts):0,ids:Array.isArray(raw?.ids)?raw.ids.filter(id=>typeof id==='string'&&/^\d{1,24}$/.test(id)).slice(-RESEARCH_HISTORY):[]};
  }
  function clearResearchQueue(){researchQueue.clear();if(researchTimer!==null){clearTimeout(researchTimer);researchTimer=null;}}
  function pauseResearch(message){GM_setValue(RESEARCH_ENABLED,false);clearResearchQueue();researchMessage=message;schedule();}
  function researchPreset(){const p=GM_getValue(RESEARCH_PRESET,'balanced');return Object.hasOwn(RESEARCH_PRESETS,p)?p:'balanced';}
  function viewportVisible(article){
    const r=article.getBoundingClientRect(),height=Math.min(r.bottom,innerHeight)-Math.max(r.top,0),width=Math.min(r.right,innerWidth)-Math.max(r.left,0);
    return width>0&&height>=Math.min(100,r.height*0.5)&&r.height>0;
  }
  function mediaOrContext(article){
    // Reject known media/cards, ads, quotes, polls, protected indicators and replies. Unknown DOM shapes remain a limitation.
    if(article.querySelector('video,[data-testid="tweetPhoto"],[data-testid="videoPlayer"],[data-testid="card.wrapper"],[data-testid="card.layoutLarge.media"],[data-testid="poll"],[data-testid="poll2Choice"],[data-testid="poll3Choice"],[data-testid="poll4Choice"],[data-testid="tweet-text-show-more-link"],[data-testid="promotedIndicator"],[data-testid="placementTracking"],[data-testid="icon-lock"],[aria-label="Protected account"],[aria-label="非公開アカウント"],[data-testid="replyingTo"],[data-testid="replyingToContext"],div[role="link"]'))return true;
    return [...article.querySelectorAll('span')].some(n=>n.childElementCount===0&&/^(Ad|Promoted|広告|プロモーション)$/.test(n.textContent.trim()));
  }
  function ensureResearchPanel(){
    if(!homeRoute()){document.getElementById(RESEARCH_PANEL)?.remove();return;}
    let panel=document.getElementById(RESEARCH_PANEL);
    if(!panel){
      panel=document.createElement('section');panel.id=RESEARCH_PANEL;
      const body=mountCompactPanel(panel,'バズ文章研究');
      const row=document.createElement('div');row.className='mp-row';
      const toggle=document.createElement('button');toggle.type='button';toggle.dataset.action='toggle';
      toggle.addEventListener('click',e=>{
        if(!e.isTrusted)return;
        if(GM_getValue(RESEARCH_ENABLED,false)){pauseResearch('停止しました（未送信候補を破棄）');return;}
        if(!KEY_RE.test(researchKey())){researchMessage='先にViolentmonkeyメニューでMy Portal送信キーを設定してください';schedule();return;}
        GM_setValue(RESEARCH_ENABLED,true);researchMessage='閲覧中の文章候補をMy Portalへ自動保存';researchLastScan=0;schedule();
      });
      const preset=document.createElement('select');preset.dataset.action='preset';preset.setAttribute('aria-label','文章研究の選別基準');
      for(const [value,label] of [['balanced','標準：100いいね＋反応'],['strict','厳選：500いいね＋反応'],['discovery','発掘：50いいね＋反応']]){const o=document.createElement('option');o.value=value;o.textContent=label;preset.append(o);}
      preset.addEventListener('change',e=>{if(!e.isTrusted)return;GM_setValue(RESEARCH_PRESET,preset.value);clearResearchQueue();researchLastScan=0;schedule();});
      const detail=document.createElement('div');detail.dataset.role='research-status';detail.className='mp-status';
      row.append(toggle,preset);body.append(row,detail);document.body.append(panel);
    }
    const enabled=GM_getValue(RESEARCH_ENABLED,false)===true;
    const toggle=panel.querySelector('[data-action="toggle"]');
    toggle.setAttribute('aria-pressed',String(enabled));
    toggle.setAttribute('aria-label',enabled?'自動保存 ON・停止':'自動保存 OFF・開始');
    toggle.title=enabled?'自動保存 ON・停止':'自動保存 OFF・開始';
    updateText(toggle,enabled?'ON':'OFF');
    const preset=panel.querySelector('[data-action="preset"]');if(preset.value!==researchPreset())preset.value=researchPreset();
    const owner=ownerOf(researchKey()),state=owner?researchState(owner):{attempts:0};
    updateText(panel.querySelector('[data-role="research-status"]'),'v1.7.1｜今日 '+state.attempts+'/'+RESEARCH_DAILY+'件｜候補 '+researchQueue.size+'件'+(researchBusy?'｜送信中':'')+'。'+researchMessage);
  }
  function scheduleResearchSend(){
    if(researchTimer!==null||researchBusy||!researchQueue.size)return;
    // Batch UI work and Portal requests; no request to X is created.
    researchTimer=setTimeout(()=>{researchTimer=null;void flushResearch();},10000);
  }
  async function flushResearch(){
    if(!researchActive()||researchBusy){clearResearchQueue();schedule();return;}
    const key=researchKey(),owner=ownerOf(key);
    if(!owner||owner!==researchOwner){clearResearchQueue();schedule();return;}
    const state=researchState(owner),known=new Set(state.ids);
    for(const id of researchQueue.keys())if(known.has(id))researchQueue.delete(id);
    const available=Math.max(0,RESEARCH_DAILY-state.attempts);
    if(!available){clearResearchQueue();researchMessage='本日の送信上限に達しました';schedule();return;}
    const batch=nextBatch([...researchQueue.values()].slice(0,Math.min(10,available)),0);
    if(!batch.length){clearResearchQueue();schedule();return;}
    // Reserve the daily budget before send. A lost reply is not automatically retried.
    state.attempts+=batch.length;GM_setValue('xTextResearchHistory:'+owner,state);
    for(const p of batch){researchQueue.delete(p.postId);researchAttempted.add(p.postId);}
    researchBusy=true;schedule();
    try{
      const results=await sendBatch(batch,key);
      const latest=researchState(owner),ids=new Set(latest.ids);
      let created=0,existing=0,failed=0;
      for(let i=0;i<results.length;i++){
        const r=results[i];if(r.ok){ids.add(batch[i].postId);if(r.duplicate)existing++;else created++;}else failed++;
      }
      latest.ids=[...ids].slice(-RESEARCH_HISTORY);GM_setValue('xTextResearchHistory:'+owner,latest);
      researchMessage='新規 '+created+'｜既存 '+existing+'｜拒否 '+failed;
      if(failed)pauseResearch(researchMessage+'。APIの対応状況を確認してください');
    }catch(e){pauseResearch('送信結果未確認。自動保存を停止：'+e.message);}
    finally{researchBusy=false;schedule();if(researchActive())scheduleResearchSend();}
  }
  function scanResearch(){
    ensureResearchPanel();
    if(!researchActive()){clearResearchQueue();return;}
    const owner=ownerOf(researchKey());
    if(!owner){pauseResearch('送信キー未設定');return;}
    if(researchOwner!==owner){researchOwner=owner;clearResearchQueue();researchAttempted.clear();}
    const now=Date.now();if(now-researchLastScan<350)return;researchLastScan=now;
    const state=researchState(owner);
    if(state.attempts>=RESEARCH_DAILY){clearResearchQueue();researchMessage='本日の送信上限に達しました';ensureResearchPanel();return;}
    const known=new Set(state.ids);
    const preset=researchPreset();
    for(const article of document.querySelectorAll('article[data-testid="tweet"]')){
      if(researchQueue.size>=Math.min(50,RESEARCH_DAILY-state.attempts))break;
      if(!viewportVisible(article)||mediaOrContext(article))continue;
      const id=identity(article);
      if(!id||known.has(id.postId)||researchAttempted.has(id.postId)||researchQueue.has(id.postId))continue;
      try{
        const post=extract(article,'timeline');
        const rule=researchCandidate(post,preset,now);
        if(rule)researchQueue.set(post.postId,{...post,research:rule,provenance:{textSourceField:'dom',observedAt:new Date(now).toISOString()}});
      }catch{}
    }
    ensureResearchPanel();scheduleResearchSend();
  }

  function scan() {
    scanResearch();
    const origin=source();
    const scope=location.pathname+':'+(origin||'');
    if(panelPath!==scope){
      if(bulk)bulk.cancelled=true;
      collection=null;lastResult='';panelPath=scope;
    }
    if(!origin){if(isHistoryRoute(location.pathname))ensurePanel(null,0);else document.getElementById(PANEL_ID)?.remove();document.querySelectorAll('.'+BUTTON_CLASS).forEach(n=>n.remove());return;}
    // Collect only after the user explicitly enables temporary manual-scroll collection.
    // No scrolling, clicking, or network activity is generated here.
    const candidates=new Set([...document.querySelectorAll('article[data-testid="tweet"]')].map(identity).filter(Boolean).map(p=>p.postId));
    if(collection&&!bulk)mergeCollection(collectDisplayed(origin).posts);
    ensurePanel(origin,candidates.size);
    for(const article of document.querySelectorAll('article[data-testid="tweet"]')) {
      const id=identity(article);
      const existing=article.querySelector('.'+BUTTON_CLASS);
      if(!id){existing?.remove();continue;}
      const composite=origin+':'+id.postId;
      if(existing && existing.dataset.capture===composite){paint(existing,composite);continue;}
      existing?.remove();
      const group=one(article,'[role="group"]');
      if(!group)continue;
      const button=document.createElement('button');
      button.type='button';button.className=BUTTON_CLASS;button.dataset.capture=composite;
      button.style.cssText='border:1px solid currentColor;border-radius:12px;background:transparent;color:inherit;padding:3px 7px;font:inherit;font-size:12px;cursor:pointer;flex-shrink:0;white-space:nowrap;';
      paint(button,composite);
      button.addEventListener('click',async event=>{
        event.preventDefault();event.stopPropagation();
        if(!event.isTrusted || bulk)return;
        const current=source();const fresh=identity(article);
        if(current!==origin||fresh?.postId!==id.postId||pending.has(composite))return;
        if(!KEY_RE.test(String(GM_getValue(KEY,'')||''))&&!setKey())return;
        let payload;
        try{payload=extract(article,current);}catch(e){alert(e.message);return;}
        pending.add(composite);paint(button,composite);schedule();
        const key=String(GM_getValue(KEY,''));
        try{recordOutcome(composite,await send(payload,key),key,payload);}
        catch(e){if(GM_getValue(KEY,'')===key)saved.set(composite,'failed');alert('My Portal：'+e.message);}
        finally{pending.delete(composite);paint(button,composite);const live=article.querySelector('.'+BUTTON_CLASS);if(live?.dataset.capture===composite)paint(live,composite);schedule();}
      });
      group.appendChild(button);
    }
  }
  let queued=false;
  function schedule(){if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;scan();});}
  new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-selected','aria-current']});
  window.addEventListener('popstate',schedule);
  window.addEventListener('scroll',()=>{if(collection&&!bulk||homeRoute()&&GM_getValue(RESEARCH_ENABLED,false))schedule();},{passive:true,capture:true});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')clearResearchQueue();else researchLastScan=0;schedule();});
  document.dispatchEvent(new CustomEvent('mp-x-normal-response-replay-v1'));
  schedule();
})();
