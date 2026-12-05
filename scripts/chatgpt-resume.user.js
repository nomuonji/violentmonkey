// ==UserScript==
// @name         ChatGPT bounded continuation
// @namespace    https://github.com/nomuonji/violentmonkey
// @version      0.1.0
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
  panel.innerHTML = '<strong>継続補助（試作）</strong><div style="margin-top:8px">最大再開回数 <select data-count><option>1</option><option selected>3</option><option>5</option></select></div><div style="margin:8px 0">終了後の待機 <select data-delay><option>10</option><option selected>15</option><option>30</option></select> 秒</div><textarea data-message rows="4" style="width:100%;box-sizing:border-box;color:#111;background:#fff"></textarea><div style="margin-top:8px"><button data-start>監視開始</button> <button data-stop>停止</button></div><div data-status role="status" style="margin-top:8px;overflow-wrap:anywhere">停止中</div>';
  document.body.append(panel);
  const $ = s => panel.querySelector(s);
  $('[data-message]').value = MESSAGE;
  const visible = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const one = s => { const matches = [...document.querySelectorAll(s)].filter(visible); return matches.length === 1 ? matches[0] : null; };
  const stopButton = () => one('button[data-testid="stop-button"]');
  const composer = () => one('#prompt-textarea[contenteditable="true"]');
  const sendButton = () => one('button[data-testid="send-button"]');
  const isEnabled = b => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const chatRoute = () => /^\/c\/[^/]+\/?$/.test(location.pathname);
  const hasWarning = () => [...document.querySelectorAll('[role="alert"], [role="alertdialog"], [role="dialog"], [data-testid="error-message"]')].some(visible);
  const empty = el => !!el && !el.textContent.trim() && !el.querySelector('img, [contenteditable="false"]');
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
    if (!stopButton() || hasWarning()) return halt('回答生成中に開始してください');
    const message = $('[data-message]').value.trim();
    if (!message) return halt('メッセージが空です');
    job = { path: location.pathname, max: +$('[data-count]').value,
      delay: +$('[data-delay]').value * 1000, message, sent: 0,
      state: 'generating', since: Date.now(), expires: Date.now() + 60 * 60 * 1000 };
    $('[data-start]').disabled = true;
    status('生成終了を監視中');
  };
  document.addEventListener('click', e => {
    if (!job || !e.isTrusted || !(e.target instanceof Element)) return;
    if (e.target.closest('button[data-testid="stop-button"],button[data-testid="send-button"]') || composer()?.closest('form')?.contains(e.target)) halt('手動操作');
  }, true);
  document.addEventListener('input', e => {
    if (job && !inserting && e.isTrusted && e.target instanceof Element && e.target.closest('#prompt-textarea')) halt('手動入力');
  }, true);
  function tick() {
    if (!job) return;
    const now = Date.now();
    if (location.pathname !== job.path) return halt('チャット移動');
    if (now >= job.expires) return halt('監視時間の上限');
    if (hasWarning()) return halt('警告またはダイアログを検出');
    const generating = !!stopButton();
    if (job.state === 'awaiting-start') {
      if (generating) { job.state = 'generating'; status(`生成中 (${job.sent}/${job.max})`); }
      else if (now - job.since >= 12000) halt('送信後の生成開始を確認できません。再送しません');
      return;
    }
    if (generating) { job.state = 'generating'; return; }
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
    if (!inserted || el.textContent.trim() !== active.message) return halt('入力確認失敗。送信しません');
    // Allow the ordinary composer to update its send-button state before checking it.
    job.state = 'prepared';
    setTimeout(() => {
      if (job !== active) return;
      const b = sendButton();
      if (location.pathname !== active.path || document.visibilityState !== 'visible' || hasWarning() || stopButton() || composer() !== el || el.textContent.trim() !== active.message || !isEnabled(b)) return halt('送信条件を確認できません。下書きは残します');
      active.sent++; active.state = 'awaiting-start'; active.since = Date.now();
      status(`再開メッセージ送信操作 (${active.sent}/${active.max})`);
      b.click();
    }, 400);
  }
  setInterval(() => { try { tick(); } catch (e) { halt('例外：' + e.message); } }, 1000);
})();
