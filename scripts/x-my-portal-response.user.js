// ==UserScript==
// @name         My Portal X Response Companion
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      1.1.1
// @description  Observe normal X saved-post responses locally; no requests or credentials.
// @match        https://x.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/x-my-portal-response.user.js
// @downloadURL  https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/x-my-portal-response.user.js
// ==/UserScript==
(() => {
  'use strict';
  function asObject(value) {
    return value && typeof value === 'object' ? value : null;
  }

  function unwrapTweet(result) {
    const object = asObject(result);
    if (!object) return null;
    if (object.__typename === 'TweetWithVisibilityResults') {
      return asObject(object.tweet);
    }
    return object;
  }

  function textInfo(tweet) {
    const legacyText = tweet?.legacy?.full_text;
    const noteText = tweet?.note_tweet?.note_tweet_results?.result?.text;
    if (typeof noteText === 'string') {
      return {
        text: noteText,
        sourceField: 'note_tweet.note_tweet_results.result.text',
        legacyPreviewLength: typeof legacyText === 'string' ? legacyText.length : null,
      };
    }
    if (typeof legacyText === 'string') {
      return {
        text: legacyText,
        sourceField: 'legacy.full_text',
        legacyPreviewLength: null,
      };
    }
    return { text: null, sourceField: null, legacyPreviewLength: null };
  }

  function userInfo(tweet) {
    const result = tweet?.core?.user_results?.result;
    const core = result?.core;
    const profile = result?.profile_bio;
    return {
      userId: result?.rest_id || result?.id || null,
      handle: core?.screen_name || null,
      name: core?.name || null,
      verified: typeof result?.is_blue_verified === 'boolean' ? result.is_blue_verified : null,
      bio: typeof profile?.description === 'string' ? profile.description : null,
      avatarUrl: result?.avatar?.image_url || null,
      followersCount: result?.relationship_counts?.followers_count ?? null,
      followingCount: result?.relationship_counts?.following_count ?? null,
    };
  }

  function counters(legacy) {
    const fields = [
      'reply_count', 'retweet_count', 'favorite_count', 'quote_count', 'bookmark_count',
    ];
    return Object.fromEntries(fields.map((field) => [
      field,
      Number.isFinite(legacy?.[field]) ? legacy[field] : null,
    ]));
  }

  function mediaInfo(legacy) {
    const entities = legacy?.extended_entities || legacy?.entities;
    const media = Array.isArray(entities?.media) ? entities.media : [];
    return media.map((item) => {
      const video = asObject(item.video_info);
      const variants = Array.isArray(video?.variants) ? video.variants : [];
      return {
        type: item.type || null,
        mediaId: item.id_str || null,
        mediaUrl: item.media_url_https || null,
        displayUrl: item.display_url || null,
        expandedUrl: item.expanded_url || null,
        altText: item.ext_alt_text || null,
        width: item.original_info?.width ?? null,
        height: item.original_info?.height ?? null,
        durationMs: video?.duration_millis ?? null,
        videoVariants: variants.map((variant) => ({
          contentType: variant.content_type || null,
          bitrate: Number.isFinite(variant.bitrate) ? variant.bitrate : null,
        })),
      };
    });
  }

  function normalizeTweet(result, entryId = null, depth=0) {
    const tweet = unwrapTweet(result);
    const legacy = asObject(tweet?.legacy);
    const postId = typeof tweet?.rest_id === 'string' && /^\d{1,24}$/.test(tweet.rest_id)
      ? tweet.rest_id
      : null;
    if (!postId || !legacy) return null;

    const body = textInfo(tweet);
    const entitySet = tweet?.note_tweet?.note_tweet_results?.result?.entity_set || legacy.entities || {};
    const quoteResult = tweet.quoted_status_result?.result;
    const quote = quoteResult && depth===0 ? normalizeTweet(quoteResult,null,1) : null;
    const viewCount = tweet.views?.count;

    return {
      postId,
      entryId,
      entryIdMatchesPostId: entryId ? entryId === `tweet-${postId}` : null,
      author: userInfo(tweet),
      createdAt: legacy.created_at || null,
      language: legacy.lang || null,
      text: body.text,
      textSourceField: body.sourceField,
      textLengthUtf16: typeof body.text === 'string' ? body.text.length : null,
      textLengthCodePoints: typeof body.text === 'string' ? Array.from(body.text).length : null,
      legacyPreviewLength: body.legacyPreviewLength,
      counters: counters(legacy),
      viewCount: viewCount == null ? null : String(viewCount),
      isBookmarked: typeof legacy.bookmarked === 'boolean' ? legacy.bookmarked : null,
      isLiked: typeof legacy.favorited === 'boolean' ? legacy.favorited : null,
      isRetweeted: typeof legacy.retweeted === 'boolean' ? legacy.retweeted : null,
      replyToPostId: legacy.in_reply_to_status_id_str || null,
      entities: {
        urls: (Array.isArray(entitySet.urls) ? entitySet.urls : []).map((item) => ({
          url: item.url || null,
          expandedUrl: item.expanded_url || null,
          displayUrl: item.display_url || null,
        })),
        hashtags: (Array.isArray(entitySet.hashtags) ? entitySet.hashtags : []).map((item) => item.text || ''),
        mentions: (Array.isArray(entitySet.user_mentions) ? entitySet.user_mentions : []).map((item) => ({
          userId: item.id_str || null,
          handle: item.screen_name || null,
          name: item.name || null,
        })),
      },
      media: mediaInfo(legacy),
      quote,
    };
  }


  const EVENT='mp-x-normal-response-v1', REQUEST='mp-x-normal-response-replay-v1';
  const MAX_CACHE=2000;
  const cache=new Map();
  const counts={Bookmarks:{responses:0,parsed:0,empty:0,errors:0},Likes:{responses:0,parsed:0,empty:0,errors:0}};
  function status(){document.dispatchEvent(new CustomEvent('mp-x-normal-response-status-v1',{detail:JSON.stringify({version:'1.1.1',counts})}));}
  function extract(data,operation) {
    const d=data?.data;
    const instructions=operation==='Bookmarks'?d?.bookmark_timeline_v2?.timeline?.instructions:
      operation==='Likes'?(d?.user?.result?.timeline_v2?.timeline?.instructions||d?.user?.result?.timeline?.timeline?.instructions||d?.likes_timeline?.timeline?.instructions):null;
    if(!Array.isArray(instructions))return [];
    const items=[];
    for(const instruction of instructions)for(const entry of Array.isArray(instruction?.entries)?instruction.entries:[]){
      const item=normalizeTweet(entry?.content?.itemContent?.tweet_results?.result,entry?.entryId||null);
      if(item?.entryIdMatchesPostId===true && item.author.handle && typeof item.text==='string')items.push(item);
    }
    return items;
  }
  if(typeof module==='object'&&module.exports)module.exports={extract};
  if(typeof window==='undefined'||!window.document||window.top!==window.self)return;
  function operation(value) {
    try{
      const u=new URL(typeof value?.url==='string'?value.url:String(value),location.href);
      return u.origin==='https://x.com'?(/^\/i\/api\/graphql\/[^/]+\/(Bookmarks|Likes)\/?$/.exec(u.pathname)?.[1]||null):null;
    }catch{return null;}
  }
  function emit(items){if(items.length)document.dispatchEvent(new CustomEvent(EVENT,{detail:JSON.stringify(items)}));}
  function accept(data,op){
    counts[op].responses++;
    try{
      const items=extract(data,op).map(item=>({...item,operation:op,observedAt:new Date().toISOString()}));
      for(const item of items){const key=op+':'+item.postId;cache.delete(key);cache.set(key,item);}
      while(cache.size>MAX_CACHE)cache.delete(cache.keys().next().value);
      counts[op].parsed+=items.length;if(!items.length)counts[op].empty++;
      emit(items);
    }catch{counts[op].errors++;}finally{status();}
  }
  document.addEventListener(REQUEST,()=>{status();const items=[...cache.values()];for(let i=0;i<items.length;i+=20)emit(items.slice(i,i+20));});
  if(typeof window.fetch==='function'){
    const original=window.fetch;
    window.fetch=function(...args){
      const op=operation(args[0]),promise=Reflect.apply(original,this,args);
      if(op)promise.then(r=>{if(r?.ok)r.clone().json().then(d=>accept(d,op)).catch(()=>{});}).catch(()=>{});
      return promise;
    };
  }
  const proto=window.XMLHttpRequest?.prototype;
  if(proto){
    const open=proto.open,send=proto.send,ops=new WeakMap();
    proto.open=function(method,url,...rest){ops.set(this,operation(url));return Reflect.apply(open,this,[method,url,...rest]);};
    proto.send=function(...args){
      const op=ops.get(this);
      if(op)this.addEventListener('load',()=>{try{if(this.status>=200&&this.status<300){if(this.responseType==='json')accept(this.response,op);else if(!this.responseType||this.responseType==='text')accept(JSON.parse(this.responseText),op);}}catch{}},{once:true});
      return Reflect.apply(send,this,args);
    };
  }
})();
