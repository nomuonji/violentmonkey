// ==UserScript==
// @name         ChatGPT bounded continuation
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      0.2.1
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
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;right:16px;top:90px;z-index:2147483647;background:#202124;color:#fff;border:1px solid #777;border-radius:10px;padding:10px;width:245px;font:13px sans-serif;box-shadow:0 3px 16px #0004';
  panel.innerHTML = '<strong>継続補助 v0.2.1</strong><div style="margin-top:8px">最大再開回数 <select data-count style="background:#fff;color:#111;border:1px solid #777"><option>1</option><option selected>3</option><option>5</option></select></div><div style="margin:8px 0">終了後の待機 <select data-delay style="background:#fff;color:#111;border:1px solid #777"><option>10</option><option selected>15</option><option>30</option></select> 秒</div><textarea data-message rows="4" style="width:100%;box-sizing:border-box;color:#111;background:#fff"></textarea><div style="margin-top:8px"><button data-start>継続開始</button> <button data-stop>停止</button></div><div data-detection style="margin-top:8px;font-size:11px;opacity:.85"></div><div data-status role="status" style="margin-top:8px;overflow-wrap:anywhere">停止中</div>';
  document.body.append(panel);
  const $ = s => panel.querySelector(s);
  $('[data-message]').value = MESSAGE;
  const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const one = s => { const matches = [...document.querySelectorAll(s)].filter(visible); return matches.length === 1 ? matches[0] : null; };
  const composer = () => one('#prompt-textarea[contenteditable="true"], textarea#prompt-textarea');
  const STOP = 'button[data-testid="stop-button"],button[data-testid="stop-generating-button"],button[aria-label="Stop streaming" i],button[aria-label="Stop generating" i],button[aria-label="Stop response" i],button[aria-label="Stop" i],button[aria-label="生成を停止"],button[aria-label="回答を停止"],button[aria-label="応答を停止"],button[aria-label="停止"],button[title="Stop streaming" i]';
  const SEND = 'button[data-testid="send-button"],button[aria-label="Send prompt" i],button[aria-label="Send message" i],button[aria-label="Send" i],button[aria-label="送信"],button[aria-label="プロンプトを送信"],button[aria-label="メッセージを送信"]';
  const IDLE = 'button[data-testid="voice-mode-button"],button[data-testid="composer-voice-button"],button[data-testid="voice-mode-start-button"],button[aria-label="Start voice mode" i],button[aria-label="Voice mode" i],button[aria-label="音声モードを開始"],button[aria-label="音声モード"]';
  const area = () => composer()?.closest('form') || composer()?.closest('main') || document.querySelector('main');
  const matching = selector => {
    const root = area();
    return root ? [...root.querySelectorAll(selector)].filter(visible) : [];
  };
  const stopButton = () => matching(STOP)[0] || null;
  const sendButton = () => { const found = matching(SEND); return found.length === 1 ? found[0] : null; };
  const isEnabled = b => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const chatRoute = () => new RegExp('^/(?:g/[^/]+/)?c/[^/]+/?$').test(location.pathname);
  const hasWarning = () => [...document.querySelectorAll('[role="alertdialog"],[role="dialog"],[data-testid="error-message"],[role="alert"]')].some(el => visible(el) && (el.getAttribute('role') !== 'alert' || !!el.textContent.trim()));
  const value = el => (el?.value ?? el?.textContent ?? '').trim();
  const empty = el => !!el && !value(el) && !el.querySelector('img, [contenteditable="false"]');
  function detect() {
    if (!composer() || !area()) return 'unknown';
    if (stopButton()) return 'generating';
    if (sendButton() || matching(IDLE).length) return 'idle';
    return 'unknown';
  }
  function showDetection(state) {
    const controls = area() ? [...area().querySelectorAll('button')].filter(visible).map(b => b.getAttribute('data-testid') || b.getAttribute('aria-label')).filter(Boolean).slice(-8) : [];
    $('[data-detection]').textContent = '画面状態：' + ({generating:'生成中',idle:'待機中',unknown:'判定不能'}[state]);
    $('[data-detection]').title = controls.join(' / ');
  }
  let job = null;
  let inserting = false;
  const status = s => { $('[data-status]').textContent = s; };
  function halt(reason) {
    job = null;
    status('停止：' + reason);
    $('[data-start]').disabled = false;
  }
  $('[data-stop]').onclick = () => halt('手動停止');
  $('[data-start]').onclick = () => {
    if (!chatRoute()) return halt('既存チャットで開始してください');
    if (hasWarning()) return halt('警告またはダイアログを閉じてください');
    const detected = detect();
    if (detected === 'unknown') return halt('画面状態を判定できません（画面状態にマウスを置くと診断情報を表示）');
    if (detected === 'idle' && !empty(composer())) return halt('既存の下書きを保護するため停止');
    const message = $('[data-message]').value.trim();
    if (!message) return halt('メッセージが空です');
    job = { path: location.pathname, max: +$('[data-count]').value,
      delay: +$('[data-delay]').value * 1000, message, sent: 0,
      state: detected === 'generating' ? 'generating' : 'cooldown', since: Date.now(), expires: Date.now() + 60 * 60 * 1000 };
    $('[data-start]').disabled = true;
    status(detected === 'generating' ? '生成終了を監視中' : '待機後に初回の再開メッセージを送信');
  };
  document.addEventListener('click', e => {
    if (!job || !e.isTrusted || !(e.target instanceof Element)) return;
    if (e.target.closest(STOP + ',' + SEND) || composer()?.closest('form')?.contains(e.target)) halt('手動操作');
  }, true);
  document.addEventListener('input', e => {
    if (job && !inserting && e.isTrusted && e.target instanceof Element && e.target.closest('#prompt-textarea')) halt('手動入力');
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
    if (job.state === 'prepared') return;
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
    if (job.state !== 'cooldown' || now - job.since < job.delay) return;
    if (document.visibilityState !== 'visible') return halt('タブが非表示');
    const el = composer();
    if (!empty(el)) return halt('空の入力欄を確認できません');
    const active = job;
    el.focus();
    let inserted = false;
    inserting = true;
    try { inserted = document.execCommand('insertText', false, active.message); }
    finally { inserting = false; }
    if (job !== active) return;
    if (!inserted || value(el) !== active.message) return halt('入力確認失敗。送信しません');
    // Allow the ordinary composer to update its send-button state before checking it.
    job.state = 'prepared';
    setTimeout(() => {
      if (job !== active) return;
      const b = sendButton();
      if (location.pathname !== active.path || document.visibilityState !== 'visible' || hasWarning() || detect() !== 'idle' || composer() !== el || value(el) !== active.message || !isEnabled(b)) return halt('送信条件を確認できません。下書きは残します');
      active.sent++; active.state = 'awaiting-start'; active.since = Date.now();
      status(`再開メッセージ送信操作 (${active.sent}/${active.max})`);
      b.click();
    }, 400);
  }
  tick();
  setInterval(() => { try { tick(); } catch (e) { halt('例外：' + e.message); } }, 1000);
})();
