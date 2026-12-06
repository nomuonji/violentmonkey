// ==UserScript==
// @name         ChatGPT bounded continuation
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      0.3.2
// @description  Opt-in, bounded follow-ups through the ordinary ChatGPT composer.
// @author       nomuonji
// @match        https://chatgpt.com/*
// @updateURL    https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/chatgpt-resume.user.js
// @downloadURL  https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/chatgpt-resume.user.js
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==
(() => {
  'use strict';
  const MESSAGE = '現在のイマココと終了条件を照合してください。未達で実行可能な作業が残っている場合は、報告ではなく実作業を再開してください。完了済み・承認待ち・利用制限・安全上の停止条件がある場合は、それを尊重して停止してください。';
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:16px;top:90px;z-index:2147483647;width:265px';
  const panel = host.attachShadow({mode:'open'});
  panel.innerHTML = `<style>
    :host{color-scheme:dark;font:13px system-ui,sans-serif}
    section{background:#202124;color:#fff;border:1px solid #777;border-radius:10px;padding:12px;box-shadow:0 3px 16px #0004}
    label{display:flex;justify-content:space-between;align-items:center;margin:8px 0}
    input,textarea,button{box-sizing:border-box;font:inherit;color:#fff;background:#36383c;border:1px solid #777;border-radius:5px;padding:5px}
    input{width:64px}textarea{width:100%;resize:vertical}button{cursor:pointer;margin:5px 4px 0 0}button:disabled{opacity:.5;cursor:default}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px;max-height:180px;overflow:auto;margin:6px 0}details{margin-top:8px}
    [data-status]{margin-top:8px;overflow-wrap:anywhere}
  </style><section><strong>継続補助 v0.3.2</strong>
  <label>最大再開回数 <input data-count type="number" min="1" max="5" value="3"></label>
  <label>2回目以降の待機（秒） <input data-delay type="number" min="10" max="120" value="15"></label>
  <textarea data-message rows="4"></textarea><div><button data-start>継続開始</button><button data-stop>停止</button></div>
  <div data-progress>今回の再開回数：0</div><div data-status role="status">停止中</div><div data-detection></div>
  <details><summary>検出診断</summary><pre data-debug></pre><button data-copy>診断をコピー</button></details></section>`;
  document.body.append(host);
  const $ = s => panel.querySelector(s);
  $('[data-message]').value = MESSAGE;
  $('[data-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText($('[data-debug]').textContent); }
    catch { status('診断欄の内容を手動でコピーしてください'); }
  };
  const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const one = (root,s) => { const matches = [...root.querySelectorAll(s)].filter(visible); return matches.length === 1 ? matches[0] : null; };
  const newForm = () => one(document,'form[data-chatgpt-composer]');
  const composer = () => {
    const f = newForm();
    return f ? one(f,'[data-composer-markdown][contenteditable="true"],.ProseMirror[contenteditable="true"],textarea#prompt-textarea') :
      one(document,'#prompt-textarea[contenteditable="true"],textarea#prompt-textarea');
  };
  const STOP = 'button[data-testid="stop-button"],button[data-testid="stop-generating-button"],button[data-composer-stop],button[data-composer-stop-generation],button[aria-label*="Stop streaming" i],button[aria-label*="Stop generating" i],button[aria-label*="Stop response" i],button[aria-label="Stop" i],button[aria-label*="生成を停止"],button[aria-label*="回答を停止"],button[aria-label*="応答を停止"],button[aria-label="停止"],button[title="Stop streaming" i]';
  const SEND = 'button[data-testid="send-button"],button[data-testid="composer-send-button"],button[aria-label="Send prompt" i],button[aria-label="Send message" i],button[aria-label="Send" i],button[aria-label="送信"],button[aria-label="プロンプトを送信"],button[aria-label="メッセージを送信"]';
  const IDLE = 'button[data-composer-voice-start="true"],button[data-testid="voice-mode-button"],button[data-testid="composer-voice-button"],button[data-testid="voice-mode-start-button"],button[aria-label="Start Voice" i],button[aria-label="Start voice mode" i],button[aria-label="Voice mode" i],button[aria-label="音声モードを開始"],button[aria-label="音声モード"]';
  const area = () => newForm() || composer()?.closest('form') || null;
  const trailing = () => area()?.querySelector('[data-composer-trailing-controls]') || area();
  const matching = (selector,root=trailing()) => root ? [...root.querySelectorAll(selector)].filter(visible) : [];
  const isEnabled = b => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const iconIds = b => [...b.querySelectorAll('svg use')].map(u => (u.getAttribute('href') || u.getAttribute('xlink:href') || '').split('#').pop());
  const stopButton = () => matching(STOP)[0] || matching('button').find(b=>iconIds(b).some(id=>/^(?:codex-)?icon-(?:stop|square-stop|stop-square)(?:-|$)/i.test(id))) || null;
  const sendButton = () => {
    if (stopButton()) return null;
    const explicit = matching(SEND);
    if (explicit.length === 1) return explicit[0];
    if (explicit.length > 1) return null;
    const submit = matching('button[type="submit"]');
    return submit.length === 1 ? submit[0] : null;
  };
  const chatRoute = () => new RegExp('^/(?:g/[^/]+/)?c/[^/]+/?$').test(location.pathname);
  const hasWarning = () => [...document.querySelectorAll('[role="alertdialog"],[role="dialog"],[data-testid="error-message"],[role="alert"]')].some(el => visible(el) && (el.getAttribute('role') !== 'alert' || !!el.textContent.trim()));
  const value = el => (el?.value ?? el?.textContent ?? '').trim();
  const empty = el => !!el && !value(el) && !el.querySelector('img, [contenteditable="false"]');
  function detect() {
    if (!area()) return 'unknown';
    if (stopButton()) return 'generating';
    if (!composer()) return 'unknown';
    if (isEnabled(sendButton()) || matching(IDLE).some(isEnabled)) return 'idle';
    return 'unknown';
  }
  function showDetection(state) {
    $('[data-detection]').textContent = '画面状態：' + ({generating:'生成中',idle:'待機中',unknown:'判定不能'}[state]);
    const controls = matching('button').map(b=>({id:b.id||undefined,testid:b.getAttribute('data-testid')||undefined,label:b.getAttribute('aria-label')||undefined,type:b.getAttribute('type')||undefined,voice:b.getAttribute('data-composer-voice-start')||undefined,icons:iconIds(b),disabled:!isEnabled(b)}));
    $('[data-debug]').textContent = JSON.stringify({state,composer:!!composer(),newForm:!!newForm(),trailing:!!area()?.querySelector('[data-composer-trailing-controls]'),controls},null,2);
  }
  let job = null;
  let inserting = false;
  const status = s => { $('[data-status]').textContent = s; };
  const progress = () => { if (job) $('[data-progress]').textContent = '今回の再開回数：' + job.sent + ' / ' + job.max; };
  function halt(reason) {
    job = null;
    status('停止：' + reason);
    $('[data-start]').textContent = '継続開始';
  }
  $('[data-stop]').onclick = () => halt('手動停止');
  $('[data-start]').onclick = () => {
    if (!chatRoute()) return halt('既存チャットで開始してください');
    if (hasWarning()) return halt('警告またはダイアログを閉じてください');
    const detected = detect();
    const previous = job?.path === location.pathname ? job : null;
    const pending = previous && ['prepared', 'awaiting-start'].includes(previous.state);
    if (detected === 'unknown' && !pending) return halt('画面状態が不明です。検出診断を開いてください');
    const message = $('[data-message]').value.trim();
    if (!message) return halt('メッセージが空です');
    const max = Number($('[data-count]').value), delay = Number($('[data-delay]').value);
    if (!Number.isInteger(max) || max < 1 || max > 5 || !Number.isInteger(delay) || delay < 10 || delay > 120) return halt('設定範囲外');
    // An outstanding click belongs to the previous run; do not click again
    // until its generation start has been observed. Preserve its timeout.
    const awaiting = previous?.state === 'awaiting-start' && detected !== 'generating';
    const prepared = previous?.state === 'prepared' && detected !== 'generating';
    if (prepared && (previous.message !== message || value(composer()) !== previous.message)) return halt('送信準備中の下書きが変更されました。内容を確認してください');
    if (detected === 'idle' && !prepared && !awaiting && !empty(composer())) return halt('既存の下書きを保護するため停止');
    const now = Date.now();
    job = { path: location.pathname, max,
      delay: delay * 1000, message, sent: 0,
      state: awaiting ? 'awaiting-start' : prepared ? 'prepared' : detected === 'generating' ? 'generating' : 'cooldown',
      since: awaiting || prepared ? previous.since : now - (detected === 'idle' ? delay * 1000 : 0),
      expires: now + 60 * 60 * 1000 };
    $('[data-start]').textContent = '継続開始（回数リセット）';
    progress();
    status(awaiting ? '前回送信の生成開始を確認中' : prepared ? '送信ボタン確認中' : detected === 'generating' ? '生成終了を監視中' : '初回送信を準備中');
    if (!awaiting && !prepared && detected === 'idle') safeTick();
  };
  document.addEventListener('click', e => {
    if (!job || !e.isTrusted || !(e.target instanceof Element)) return;
    if (e.target.closest(STOP + ',' + SEND) || area()?.contains(e.target)) halt('手動操作');
  }, true);
  document.addEventListener('input', e => {
    if (job && !inserting && e.isTrusted && e.target instanceof Element && composer()?.contains(e.target)) halt('手動入力');
  }, true);
  function tick() {
    const detected = detect();
    showDetection(detected);
    if (!job) return;
    const now = Date.now();
    if (location.pathname !== job.path) return halt('チャット移動');
    if (now >= job.expires) return halt('監視時間の上限');
    if (hasWarning()) return halt('警告またはダイアログを検出');
    const generating = detected === 'generating';
    if (job.state === 'awaiting-start') {
      if (generating) { job.state = 'generating'; status(`生成中 (${job.sent}/${job.max})`); }
      else if (now - job.since >= 12000) halt('送信後の生成開始を確認できません。再送しません');
      return;
    }
    if (job.state === 'prepared') {
      if (document.visibilityState !== 'visible') return halt('タブが非表示');
      const el = composer(), b = sendButton();
      if (generating) return halt('別の回答生成が始まりました');
      if (!el || value(el) !== job.message) return halt('入力内容が変わりました。送信しません');
      if (detected === 'idle' && isEnabled(b)) {
        job.sent++; progress(); job.state = 'awaiting-start'; job.since = now;
        status('再開メッセージを送信 (' + job.sent + '/' + job.max + ')');
        b.click();
        return;
      }
      if (now - job.since >= 10000) return halt('送信ボタンが有効になりません。下書きは残します');
      status('送信ボタンの有効化を待機中');
      return;
    }
    if (detected === 'unknown') {
      if (!job.unknownSince) job.unknownSince = now;
      if (now - job.unknownSince > 15000) return halt('画面状態が判定不能のままです');
      if (job.state === 'cooldown') job.since = now;
      status('画面状態の確認中（送信しません）');
      return;
    }
    job.unknownSince = null;
    if (generating) { job.state = 'generating'; status('生成終了を監視中'); return; }
    if (job.state === 'generating') {
      if (job.sent >= job.max) return halt('設定回数に到達');
      job.state = 'cooldown'; job.since = now;
      status('生成終了を検知。待機中');
      return;
    }
    if (job.state !== 'cooldown') return;
    const remaining = Math.ceil((job.delay - (now - job.since)) / 1000);
    if (remaining > 0) { status('次の送信まで ' + remaining + ' 秒'); return; }
    if (document.visibilityState !== 'visible') return halt('タブが非表示');
    const el = composer();
    if (!empty(el)) return halt('空の入力欄を確認できません');
    const active = job;
    el.focus();
    if (document.activeElement !== el && !el.contains(document.activeElement)) return halt('入力欄にフォーカスできません');
    let inserted = false;
    inserting = true;
    try { inserted = document.execCommand('insertText', false, active.message); }
    finally { inserting = false; }
    if (job !== active) return;
    if (!inserted || value(el) !== active.message) return halt('入力確認失敗。送信しません');
    job.state = 'prepared';
    job.since = Date.now();
    status('入力済み・送信ボタン確認中');
    setTimeout(() => { if (job === active) safeTick(); }, 300);
  }
  function safeTick() {
    try { tick(); } catch (e) { halt('例外：' + e.message); }
  }
  safeTick();
  setInterval(safeTick, 500);
})();
