// ==UserScript==
// @name         My Portal X Saved Posts
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      1.0.0
// @description  Manually save displayed X likes/bookmarks to your private My Portal inbox.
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
  const ENDPOINT = 'https://my-portal-agent.netlify.app/api/x-saved-posts/capture';
  const KEY = 'xSavedCaptureKey';
  const KEY_RE = /^xcap\.[a-f0-9]{64}\.[a-f0-9]{64}$/;
  const BUTTON_CLASS = 'mp-x-saved-capture';
  const saved = new Set();
  const pending = new Set();
  function source() {
    const path = location.pathname.replace(/\/$/, '');
    if (path === '/i/bookmarks' || /^\/i\/bookmarks\/[A-Za-z0-9_-]+$/.test(path)) return 'bookmarks';
    if (/^\/[A-Za-z0-9_]{1,15}\/likes$/.test(path)) return 'likes';
    return null;
  }
  function setKey() {
    const value = prompt('My PortalのX投稿保存専用キーを入力（Violentmonkey内にのみ保存）', '');
    if (value === null) return false;
    const key = value.trim();
    if (!KEY_RE.test(key)) { alert('送信キーの形式が正しくありません'); return false; }
    GM_setValue(KEY, key);
    return true;
  }
  GM_registerMenuCommand('My Portal X保存：送信キー設定', setKey);
  GM_registerMenuCommand('My Portal X保存：送信キー削除', () => GM_setValue(KEY, ''));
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
  function extract(article, origin) {
    const id = identity(article);
    if (!id) throw Error('投稿IDを確認できません');
    const text = displayedText(one(article,'[data-testid="tweetText"]'));
    const media = [...article.querySelectorAll('[data-testid="tweetPhoto"] img, video[poster]')]
      .filter(n=>own(article,n)).map(n=>n.tagName==='VIDEO'?n.poster:n.currentSrc||n.src)
      .filter(u=>{try{return new URL(u).hostname==='pbs.twimg.com';}catch{return false;}});
    if (!text && !media.length) throw Error('表示中の本文・画像を確認できません');
    const metrics = {};
    for (const [field,selector] of Object.entries({likes:'[data-testid="like"],[data-testid="unlike"]',reposts:'[data-testid="retweet"],[data-testid="unretweet"]',replies:'[data-testid="reply"]',bookmarks:'[data-testid="bookmark"],[data-testid="removeBookmark"]',views:'a[href$="/analytics"]'})) {
      const el = one(article, selector);
      const value = (el?.innerText || '').trim();
      if (value) metrics[field] = value;
    }
    return {...id, source:origin,text,media:[...new Set(media)].slice(0,8),metrics,truncated:Boolean(one(article,'[data-testid="tweet-text-show-more-link"]'))};
  }
  function send(payload,key) {
    return new Promise((resolve,reject)=>GM_xmlhttpRequest({
      method:'POST',url:ENDPOINT,anonymous:true,timeout:20000,redirect:'error',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      data:JSON.stringify(payload),
      onload:r=>{
        let data;try{data=JSON.parse(r.responseText);}catch{reject(Error('受信APIが未公開か、応答形式が不正です'));return;}
        if(r.status===401){reject(Error('送信キーが無効です。再設定してください'));return;}
        if(r.status<200||r.status>=300||data.ok!==true||data.postId!==payload.postId){reject(Error(data.error||'HTTP '+r.status));return;}
        resolve(data);
      },
      onerror:()=>reject(Error('My Portalとの通信に失敗しました')),
      ontimeout:()=>reject(Error('通信がタイムアウトしました'))
    }));
  }
  function paint(button,id) {
    button.disabled=pending.has(id);
    button.textContent=pending.has(id)?'保存中…':saved.has(id)?'Portal ✓':'＋ Portal';
    button.title=saved.has(id)?'My Portalに保存済み（再保存可能）':'表示中の投稿をMy Portalへ保存';
  }
  function scan() {
    const origin=source();
    if(!origin){document.querySelectorAll('.'+BUTTON_CLASS).forEach(n=>n.remove());return;}
    for(const article of document.querySelectorAll('article[data-testid="tweet"]')) {
      const id=identity(article);
      const existing=article.querySelector('.'+BUTTON_CLASS);
      if(!id){existing?.remove();continue;}
      const composite=origin+':'+id.postId;
      if(existing && existing.dataset.capture===composite)continue;
      existing?.remove();
      const group=one(article,'[role="group"]');
      if(!group)continue;
      const button=document.createElement('button');
      button.type='button';button.className=BUTTON_CLASS;button.dataset.capture=composite;
      button.style.cssText='border:1px solid currentColor;border-radius:12px;background:transparent;color:inherit;padding:3px 7px;font:inherit;font-size:12px;cursor:pointer;flex-shrink:0;white-space:nowrap;';
      paint(button,composite);
      button.addEventListener('click',async event=>{
        event.preventDefault();event.stopPropagation();
        const current=source();const fresh=identity(article);
        if(current!==origin||fresh?.postId!==id.postId||pending.has(composite))return;
        if(!KEY_RE.test(String(GM_getValue(KEY,'')||''))&&!setKey())return;
        let payload;
        try{payload=extract(article,current);}catch(e){alert(e.message);return;}
        pending.add(composite);paint(button,composite);
        try{await send(payload,String(GM_getValue(KEY,'')));saved.add(composite);}
        catch(e){alert('My Portal：'+e.message);}
        finally{pending.delete(composite);paint(button,composite);const live=article.querySelector('.'+BUTTON_CLASS);if(live?.dataset.capture===composite)paint(live,composite);}
      });
      group.appendChild(button);
    }
  }
  let queued=false;
  function schedule(){if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;scan();});}
  new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});
  window.addEventListener('popstate',schedule);
  schedule();
})();
