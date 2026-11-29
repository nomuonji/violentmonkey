// ==UserScript==
// @name         X Bookmarks Passive Response Probe (visible, read-only)
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      0.1.0
// @description  Observe the normal Bookmarks response used by X and expose selected post data locally. No request, replay, auto-scroll, click, or page navigation is issued.
// @match        https://x.com/i/history*
// @run-at       document-start
// @inject-into  page
// @grant        none
// @noframes
// ==/UserScript==
(() => {
  'use strict';

  const PANEL_ID = 'x-bookmarks-passive-response-probe';
  const captured = new Map();
  const xhrUrls = new WeakMap();
  const watchedXhrs = new WeakSet();
  let responseCount = 0;
  let lastRequestTime = null;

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

  function normalizeTweet(result, entryId = null) {
    const tweet = unwrapTweet(result);
    const legacy = asObject(tweet?.legacy);
    const postId = typeof tweet?.rest_id === 'string' && /^\d{10,25}$/.test(tweet.rest_id)
      ? tweet.rest_id
      : null;
    if (!postId || !legacy) return null;

    const body = textInfo(tweet);
    const entitySet = legacy.entities || {};
    const quoteResult = tweet.quoted_status_result?.result;
    const quote = quoteResult ? normalizeTweet(quoteResult) : null;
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

  function extractBookmarks(data) {
    const instructions = data?.data?.bookmark_timeline_v2?.timeline?.instructions;
    if (!Array.isArray(instructions)) return null;

    const items = [];
    let skippedEntries = 0;
    for (const instruction of instructions) {
      const entries = Array.isArray(instruction?.entries) ? instruction.entries : [];
      for (const entry of entries) {
        const result = entry?.content?.itemContent?.tweet_results?.result;
        const item = normalizeTweet(result, entry?.entryId || null);
        if (item) items.push(item);
        else if (entry?.content?.entryType === 'TimelineTimelineItem') skippedEntries += 1;
      }
    }

    return {
      operation: 'Bookmarks',
      capturedAt: new Date().toISOString(),
      postCount: items.length,
      skippedTimelineItems: skippedEntries,
      items,
    };
  }

  const api = { extractBookmarks };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (typeof window === 'undefined' || !window.document || window.top !== window.self) return;

  function setStatus(message) {
    const status = document.querySelector(`#${PANEL_ID} [data-role="status"]`);
    if (status) status.textContent = message;
  }

  function isBookmarksRequest(value) {
    try {
      const rawUrl = value && typeof value.url === 'string' ? value.url : String(value);
      const url = new URL(rawUrl, location.href);
      return url.hostname === 'x.com' && /^\/i\/api\/graphql\/[^/]+\/Bookmarks\/?$/.test(url.pathname);
    } catch {
      return false;
    }
  }

  function acceptResponse(data) {
    const result = extractBookmarks(data);
    if (!result || !result.postCount) return;
    responseCount += 1;
    lastRequestTime = result.capturedAt;
    for (const item of result.items) captured.set(item.postId, item);
    setStatus(`通常のBookmarks応答を${responseCount}件観測。投稿${captured.size}件をメモリに保持中。Xへの追加要求は送信していません。`);
  }

  function inspectXhr(xhr) {
    try {
      if (xhr.responseType === 'json') {
        acceptResponse(xhr.response);
        return;
      }
      if (xhr.responseType && xhr.responseType !== 'text') return;
      const raw = xhr.responseText;
      if (raw) acceptResponse(JSON.parse(raw));
    } catch { /* Ignore non-JSON or unavailable response bodies. */ }
  }

  function installFetchObserver() {
    if (typeof window.fetch !== 'function') return;
    const originalFetch = window.fetch;
    window.fetch = function (...args) {
      const target = isBookmarksRequest(args[0]);
      const promise = Reflect.apply(originalFetch, this, args);
      if (target && promise && typeof promise.then === 'function') {
        promise.then((response) => {
          if (!response?.ok || typeof response.clone !== 'function') return;
          response.clone().json().then(acceptResponse).catch(() => {});
        }).catch(() => {});
      }
      return promise;
    };
  }

  function installXhrObserver() {
    const prototype = window.XMLHttpRequest?.prototype;
    if (!prototype || typeof prototype.open !== 'function' || typeof prototype.send !== 'function') return;
    const originalOpen = prototype.open;
    const originalSend = prototype.send;

    prototype.open = function (method, url, ...rest) {
      try { xhrUrls.set(this, new URL(String(url), location.href).href); }
      catch { xhrUrls.set(this, ''); }
      return Reflect.apply(originalOpen, this, [method, url, ...rest]);
    };

    prototype.send = function (...args) {
      if (isBookmarksRequest(xhrUrls.get(this)) && !watchedXhrs.has(this)) {
        watchedXhrs.add(this);
        this.addEventListener('load', () => inspectXhr(this));
      }
      return Reflect.apply(originalSend, this, args);
    };
  }

  function serializableData() {
    return {
      probe: 'x-bookmarks-passive-response-probe 0.1.0',
      capturedAt: lastRequestTime,
      responseCount,
      postCount: captured.size,
      items: [...captured.values()],
      privacy: 'No request/response headers, cookies, or authentication values are read or exported. Data remains in this tab until cleared or closed.',
    };
  }

  function createPanel() {
    if (document.getElementById(PANEL_ID)) return;
    const panel = document.createElement('section');
    panel.id = PANEL_ID;
    panel.setAttribute('aria-label', 'Xブックマーク本文の受動取得検証');
    panel.style.cssText = 'position:fixed;right:16px;bottom:18px;z-index:2147483646;width:min(520px,92vw);max-height:65vh;padding:12px;border:2px solid #1d9bf0;border-radius:12px;background:#15202b;color:#fff;box-shadow:0 4px 22px #0008;font:13px/1.45 system-ui,sans-serif;';

    const title = document.createElement('strong');
    title.textContent = 'X Bookmarks 受動監視プローブ';
    const help = document.createElement('p');
    help.textContent = '表示中のXページが通常取得するBookmarks応答だけを読み取ります。隠蔽・回避は行いません。追加要求、再送、投稿操作、自動スクロールは行いません。';
    help.style.cssText = 'margin:6px 0;color:#c8d1d9;';
    const status = document.createElement('div');
    status.dataset.role = 'status';
    status.setAttribute('aria-live', 'polite');
    status.textContent = '監視中。初回応答が先に到着していた場合、このタブでは再取得しません。通常のXページ読み込みで再検証してください。';
    status.style.cssText = 'margin:8px 0;color:#9ad;';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;';
    const button = (label, action) => {
      const node = document.createElement('button');
      node.type = 'button';
      node.textContent = label;
      node.style.cssText = 'border:0;border-radius:16px;background:#eff3f4;color:#0f1419;padding:6px 10px;font:600 12px system-ui;cursor:pointer;';
      node.addEventListener('click', action);
      actions.appendChild(node);
    };
    const output = document.createElement('textarea');
    output.readOnly = true;
    output.setAttribute('aria-label', '抽出データ JSON');
    output.placeholder = '応答を観測後、「JSON表示」を押すと、投稿ID・本文・投稿者・反応数・メディア情報がこの欄に表示されます。';
    output.style.cssText = 'box-sizing:border-box;width:100%;height:28vh;resize:vertical;border:1px solid #536471;border-radius:8px;background:#0b1015;color:#d7e2ea;padding:8px;font:11px/1.4 ui-monospace,monospace;';
    button('JSON表示', () => { output.value = JSON.stringify(serializableData(), null, 2); });
    button('表示データ消去', () => { captured.clear(); responseCount = 0; lastRequestTime = null; output.value = ''; setStatus('タブ内の保持データを消去しました。'); });
    button('データ消去して閉じる', () => {
      captured.clear();
      responseCount = 0;
      lastRequestTime = null;
      panel.remove();
    });
    panel.append(title, help, status, actions, output);
    (document.body || document.documentElement).appendChild(panel);
  }

  installFetchObserver();
  installXhrObserver();

  if (document.body) createPanel();
  else new MutationObserver((_, observer) => {
    if (!document.body) return;
    observer.disconnect();
    createPanel();
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
