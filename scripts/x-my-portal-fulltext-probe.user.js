// ==UserScript==
// @name         My Portal X Full-Text Probe (manual, read-only)
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      0.1.0
// @description  Compare an X list-card preview with its manually expanded text and inspect resource-timing deltas. No network calls, auto-scroll, auto-expand, or post navigation.
// @match        https://x.com/i/history*
// @match        https://x.com/i/bookmarks*
// @match        https://x.com/*/likes*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==
(() => {
  'use strict';

  const PANEL_ID = 'mp-x-fulltext-probe';
  const VERSION = '0.1.0';
  let before = null;

  if (window.top !== window.self || document.getElementById(PANEL_ID)) return;

  const trim = (value) => String(value || '').trim();

  function sourceName() {
    const path = location.pathname.replace(/\/$/, '');
    if (path === '/i/bookmarks' || path.startsWith('/i/bookmarks/')) return 'bookmarks';
    if (/^\/[A-Za-z0-9_]{1,15}\/likes$/.test(path) || path === '/i/history/likes') return 'likes';
    if (path === '/i/history') {
      const selected = document.querySelector('[role="tab"][aria-selected="true"]');
      const label = trim(selected?.innerText);
      if (label.includes('いいね')) return 'likes';
      if (label.includes('ブックマーク')) return 'bookmarks';
    }
    return null;
  }

  function isInsideQuote(node, article) {
    const region = node.closest('div[role="link"]');
    return Boolean(region && region.closest('article') === article);
  }

  function mainStatusLink(article) {
    return [...article.querySelectorAll('a[href*="/status/"]')].find((link) =>
      link.closest('article') === article &&
      !isInsideQuote(link, article) &&
      link.querySelector('time')
    ) || null;
  }

  function hiddenText(article) {
    return [...article.querySelectorAll('*')]
      .filter((node) => {
        if (!trim(node.textContent)) return false;
        const style = getComputedStyle(node);
        return node.hidden || node.getAttribute('aria-hidden') === 'true' ||
          style.display === 'none' || style.visibility === 'hidden';
      })
      .map((node) => ({
        tag: node.tagName.toLowerCase(),
        testId: node.getAttribute('data-testid'),
        text: trim(node.textContent).slice(0, 500),
      }))
      .slice(0, 12);
  }

  function mediaInfo(article) {
    const hostAndPath = (value) => {
      try {
        const url = new URL(value, location.origin);
        if (url.protocol !== 'https:') return null;
        return { host: url.hostname, path: url.pathname };
      } catch {
        return null;
      }
    };
    return [...article.querySelectorAll('img, video')]
      .filter((node) => !node.closest('[data-testid="Tweet-User-Avatar"]'))
      .map((node) => node.tagName === 'VIDEO'
        ? {
          kind: 'video',
          poster: hostAndPath(node.poster),
          source: hostAndPath(node.currentSrc || node.src),
          durationSeconds: Number.isFinite(node.duration) ? node.duration : null,
          alt: node.getAttribute('aria-label') || '',
        }
        : {
          kind: 'image',
          source: hostAndPath(node.currentSrc || node.src),
          alt: node.getAttribute('alt') || '',
        })
      .filter((item) => item.source || item.poster)
      .slice(0, 20);
  }

  function cardData(article) {
    const link = mainStatusLink(article);
    const href = link?.getAttribute('href') || '';
    let postId = null;
    let handle = null;
    try {
      const url = new URL(href, location.origin);
      const match = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,24})\/?$/.exec(url.pathname);
      if (['x.com', 'twitter.com', 'mobile.x.com'].includes(url.hostname) && match) {
        handle = match[1];
        postId = match[2];
      }
    } catch { /* Keep the post ID unknown. */ }
    if (!postId) return null;

    const user = article.querySelector('[data-testid="User-Name"]');
    const username = trim(user?.innerText).match(/@[A-Za-z0-9_]+/)?.[0] || (handle ? `@${handle}` : null);
    const authorLink = user && [...user.querySelectorAll('a[href]')]
      .find((node) => node.getAttribute('href')?.toLowerCase() === `/${handle?.toLowerCase()}` && !trim(node.innerText).startsWith('@'));
    const mainTextNode = [...article.querySelectorAll('[data-testid="tweetText"]')]
      .find((node) => node.closest('article') === article && !isInsideQuote(node, article));
    const body = trim(mainTextNode?.textContent);
    const renderedBody = trim(mainTextNode?.innerText);
    const showMore = Boolean([...article.querySelectorAll('button[data-testid="tweet-text-show-more-link"]')]
      .some((node) => node.closest('article') === article && !isInsideQuote(node, article)));
    const quoteRegions = [...article.querySelectorAll('div[role="link"]')]
      .filter((node) => node.closest('article') === article && node.querySelector('[data-testid="tweetText"]'));
    const quotes = quoteRegions.map((region) => {
      const timeLink = [...region.querySelectorAll('a[href*="/status/"]')].find((node) => node.querySelector('time'));
      const quoteHref = timeLink?.getAttribute('href') || null;
      const match = quoteHref && /\/status\/(\d{1,24})/.exec(quoteHref);
      return {
        postId: match?.[1] || null,
        href: quoteHref,
        text: trim(region.querySelector('[data-testid="tweetText"]')?.textContent),
        renderedText: trim(region.querySelector('[data-testid="tweetText"]')?.innerText),
        visuallyClamped: Boolean(getComputedStyle(region.querySelector('[data-testid="tweetText"]') || region).webkitLineClamp > 0),
        hasShowMore: Boolean(region.querySelector('button[data-testid="tweet-text-show-more-link"]')),
      };
    });
    const metricGroup = article.querySelector('[role="group"][aria-label]');
    const verified = Boolean(user?.querySelector('[data-testid="icon-verified"],[aria-label="認証済みアカウント"],[aria-label="Verified account"]'));
    const time = link?.querySelector('time');

    let completionSignal = 'no-show-more-marker; absence alone does not prove canonical completeness';
    if (showMore) completionSignal = 'collapsed-preview: X show-more control is present';
    else if (body.endsWith('…') || body.endsWith('...')) completionSignal = 'ambiguous-ellipsis: could be content or display truncation';

    return {
      postId,
      handle,
      username,
      authorName: trim(authorLink?.innerText) || null,
      verified,
      url: `https://x.com/${handle}/status/${postId}`,
      postedAt: time?.getAttribute('datetime') || null,
      source: sourceName(),
      body,
      renderedBody,
      bodyLength: body.length,
      renderedBodyLength: renderedBody.length,
      showMore,
      completionSignal,
      hiddenTextCandidates: hiddenText(article),
      quotes,
      metricGroupLabel: metricGroup?.getAttribute('aria-label') || null,
      metricButtonLabels: [...article.querySelectorAll('button[aria-label]')]
        .filter((node) => node.closest('article') === article && /返信|リポスト|いいね|ブックマーク|views|repl|repost|like|bookmark/i.test(node.getAttribute('aria-label') || ''))
        .map((node) => ({ testId: node.getAttribute('data-testid'), label: node.getAttribute('aria-label') })),
      media: mediaInfo(article),
    };
  }

  function visibleCards() {
    return [...document.querySelectorAll('article[data-testid="tweet"]')]
      .map(cardData)
      .filter(Boolean);
  }

  function resourceSnapshot() {
    try {
      if (!window.performance || typeof window.performance.getEntriesByType !== 'function') return null;
      return window.performance.getEntriesByType('resource').map((entry) => {
        let url;
        try { url = new URL(entry.name); } catch { return null; }
        return {
          key: `${entry.name}\u0000${entry.startTime}`,
          host: url.hostname,
          path: url.pathname,
          initiatorType: entry.initiatorType || null,
          durationMs: Math.round(entry.duration),
          transferSize: Number.isFinite(entry.transferSize) ? entry.transferSize : null,
        };
      }).filter(Boolean);
    } catch {
      return null;
    }
  }

  function firstPartyResource(item) {
    return item.host === 'x.com' || item.host.endsWith('.x.com') ||
      item.host === 'twitter.com' || item.host.endsWith('.twitter.com');
  }

  function setStatus(message) {
    const status = document.querySelector(`#${PANEL_ID} [data-role="status"]`);
    if (status) status.textContent = message;
  }

  function writeOutput(value) {
    const output = document.querySelector(`#${PANEL_ID} textarea`);
    if (output) output.value = JSON.stringify(value, null, 2);
  }

  function baseline() {
    const cards = visibleCards();
    const resources = resourceSnapshot();
    before = {
      capturedAt: new Date().toISOString(),
      pathname: location.pathname,
      source: sourceName(),
      cards: new Map(cards.map((card) => [card.postId, card])),
      resources,
    };
    writeOutput({
      probe: VERSION,
      capturedAt: before.capturedAt,
      page: { pathname: before.pathname, source: before.source },
      cardCount: cards.length,
      cards: cards.map((card) => ({
        postId: card.postId,
        handle: card.handle,
        bodyLength: card.bodyLength,
        showMore: card.showMore,
        completionSignal: card.completionSignal,
        hiddenTextCandidateCount: card.hiddenTextCandidates.length,
        quoteCards: card.quotes.map((quote) => ({ postId: quote.postId, textLength: quote.text.length, visuallyClamped: quote.visuallyClamped })),
      })),
      resourceTimingAvailable: resources !== null,
      resourceTimingEntryCount: resources?.length ?? null,
      note: 'This snapshot reads only currently rendered cards and resource-timing metadata. It does not expand, scroll, navigate, or request data.',
    });
    setStatus(`比較前を保存しました：${cards.length}件。Xの「さらに表示」は手動で操作してください。`);
  }

  function compare() {
    if (!before) {
      setStatus('先に「比較前スナップショット」を押してください。');
      return;
    }
    const cards = visibleCards();
    const afterMap = new Map(cards.map((card) => [card.postId, card]));
    const comparisons = [];
    for (const [postId, oldCard] of before.cards) {
      const newCard = afterMap.get(postId);
      if (!newCard) continue;
      const expandedByUi = oldCard.showMore && !newCard.showMore && newCard.bodyLength > oldCard.bodyLength;
      comparisons.push({
        postId,
        handle: newCard.handle,
        before: {
          body: oldCard.body,
          bodyLength: oldCard.bodyLength,
          renderedBody: oldCard.renderedBody,
          showMore: oldCard.showMore,
          hiddenTextCandidates: oldCard.hiddenTextCandidates,
        },
        after: {
          body: newCard.body,
          bodyLength: newCard.bodyLength,
          renderedBody: newCard.renderedBody,
          showMore: newCard.showMore,
          hiddenTextCandidates: newCard.hiddenTextCandidates,
        },
        textChanged: oldCard.body !== newCard.body,
        expandedByXUiSignal: expandedByUi,
        quoteCards: newCard.quotes,
        metrics: newCard.metricGroupLabel,
        media: newCard.media,
        completionWarning: expandedByUi
          ? 'The X UI expansion control disappeared and text grew; this is UI evidence of expansion, not an independent comparison with the canonical source.'
          : newCard.completionSignal,
      });
    }

    const afterResources = resourceSnapshot();
    let resourceDiff = { available: afterResources !== null && before.resources !== null };
    if (resourceDiff.available) {
      const seen = new Set(before.resources.map((item) => item.key));
      const added = afterResources.filter((item) => !seen.has(item.key));
      resourceDiff = {
        available: true,
        beforeCount: before.resources.length,
        afterCount: afterResources.length,
        entriesWereClearedOrEvicted: afterResources.length < before.resources.length,
        newXOriginResourceTimingEntries: added.filter(firstPartyResource).map(({ host, path, initiatorType, durationMs, transferSize }) => ({ host, path, initiatorType, durationMs, transferSize })),
        newTwimgResourceTimingEntries: added.filter((item) => item.host === 'twimg.com' || item.host.endsWith('.twimg.com')).map(({ host, path, initiatorType, durationMs, transferSize }) => ({ host, path, initiatorType, durationMs, transferSize })),
        caveat: 'Resource timing shows newly observed resource entries, not request bodies or causation. A missing entry is not proof that no request occurred.',
      };
    }

    const report = {
      probe: VERSION,
      comparedAt: new Date().toISOString(),
      page: { beforePathname: before.pathname, afterPathname: location.pathname, source: sourceName() },
      comparisons,
      resourceTiming: resourceDiff,
      constraints: {
        probeIssuedNetworkRequests: false,
        automatedExpansionOrScrolling: false,
        postDetailNavigation: false,
        inspectedPageJavaScriptStateOrResponseBodies: false,
      },
      conclusion: 'Classify a post as expanded only when the same post ID was captured before and after, the X show-more control disappeared, and its body grew. Do not call other bodies complete without an independent source comparison.',
    };
    writeOutput(report);
    const expandedCount = comparisons.filter((item) => item.expandedByXUiSignal).length;
    setStatus(`比較完了：${comparisons.length}件を照合、Xの展開UIを確認できた投稿 ${expandedCount}件。結果はこのページ内だけに表示しています。`);
  }

  function createPanel() {
    const panel = document.createElement('section');
    panel.id = PANEL_ID;
    panel.setAttribute('aria-label', 'X本文の手動検証');
    panel.style.cssText = 'position:fixed;right:18px;bottom:24px;z-index:2147483646;width:min(560px,92vw);max-height:70vh;padding:12px;border:1px solid #536471;border-radius:12px;background:#15202b;color:#fff;box-shadow:0 4px 22px #0007;font:13px/1.45 system-ui,sans-serif;';
    const title = document.createElement('div');
    title.textContent = 'X本文検証（ローカル・読取専用）';
    title.style.cssText = 'font-weight:700;margin-bottom:6px;';
    const help = document.createElement('div');
    help.textContent = '比較前を押す → Xの「さらに表示」を手動で押す → 比較後を押す。投稿詳細への移動やスクロールはしません。';
    help.style.cssText = 'margin-bottom:8px;color:#c8d1d9;';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;';
    const makeButton = (label, action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = 'border:0;border-radius:16px;background:#eff3f4;color:#0f1419;padding:6px 10px;font:600 12px system-ui;cursor:pointer;';
      button.addEventListener('click', action);
      actions.appendChild(button);
    };
    makeButton('比較前スナップショット', baseline);
    makeButton('比較後スナップショット', compare);
    makeButton('消去', () => {
      before = null;
      const output = panel.querySelector('textarea');
      if (output) output.value = '';
      setStatus('スナップショットと表示結果を消去しました。');
    });
    const status = document.createElement('div');
    status.dataset.role = 'status';
    status.setAttribute('aria-live', 'polite');
    status.textContent = sourceName()
      ? 'このパネルは表示済みカードのDOMとresource timingだけを読み取ります。X API・My Portalへ通信しません。'
      : 'いいね／ブックマーク一覧で使用してください。';
    status.style.cssText = 'margin-bottom:6px;color:#9ad;';
    const output = document.createElement('textarea');
    output.readOnly = true;
    output.setAttribute('aria-label', '比較結果 JSON');
    output.style.cssText = 'box-sizing:border-box;width:100%;height:30vh;resize:vertical;border:1px solid #536471;border-radius:8px;background:#0b1015;color:#d7e2ea;padding:8px;font:11px/1.4 ui-monospace,monospace;';
    panel.append(title, help, actions, status, output);
    (document.body || document.documentElement).appendChild(panel);
  }

  function waitForBody() {
    if (document.body) {
      createPanel();
      return;
    }
    new MutationObserver((_, observer) => {
      if (document.body) {
        observer.disconnect();
        createPanel();
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  waitForBody();
})();
