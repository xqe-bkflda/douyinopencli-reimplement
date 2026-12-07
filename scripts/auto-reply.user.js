// ==UserScript==
// @name         抖音自动回复（自己视频下的评论）
// @namespace    douyin-open-cli
// @version      1.0
// @description  在真实登录态的抖音视频页里扫描评论，自动回复新评论。同源发请求，票据当场读。
// @match        *://www.douyin.com/video/*
// @match        *://www.douyin.com/user/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
 * 为什么是 userscript 而不是纯 Node：
 *   评论写接口（/aweme/v1/web/comment/publish）要求三件套——
 *     1) ticket / ts_sign / pubKey / aes_sign_safari 必须同一 session 当场读；
 *     2) ecdh_key 必须与该 session 的私钥配套；
 *     3) 必须同源（带 HttpOnly sessionid + 真实 UA/IP/指纹）。
 *   离线用 Node 复现过 57 组变体，全部 1002/1205（服务端判跨设备重放）。
 *   只有在真实浏览器页面里发，SDK 才会补全套头，服务端按同源可信直接放行。
 *
 * 用法：
 *   1) Via 浏览器登录抖音，确认是我账号；
 *   2) 从 live.douyin.com/ucenter/security/storage-bridge 拿一次 ecdh_key
 *      （security-sdk/s_sdk_sign_data_key/web_protect 的 ecdh_key 字段），填到下面 ECDH_KEY；
 *      复用已知配对也行，换 session 必须重拿。
 *   3) 打开自己的视频页，点面板「开始扫描」；脚本读当前视频评论并逐条回复；
 *   4) 换下一个视频：直接改地址栏导航，脚本会自动重跑。
 *
 * 去重：回复过的 cid 存 localStorage（key: dy_replied_cids），不会重复回。
 * 节流：两条之间 ≥2.5 秒（比 CLI 的 1 秒更保守，评论属高风控接口）。
 * 失败不连刷：连续失败 3 次自动停，避免触发账号级限制 / 二次验证。
 */

(function () {
  'use strict';
  if (window.__dyAutoReplyLoaded) return;
  window.__dyAutoReplyLoaded = true;

  // ============ 配置区 ============
  var ECDH_KEY = 'aGZNFDjzin1iXs2h0nUR8Fql9m/WhtId49q45K9ZLVs='; // 32 字节 base64，换 session 必改
  var REPLY_TEXT = '谢谢支持';          // 回复文案（可按用户名定制见 buildText）
  var MAX_PER_VIDEO = 20;               // 每个视频最多回复条数
  var INTERVAL_MS = 2800;               // 两条间隔（≥2500）
  var SCAN_LIMIT = 50;                  // 每个视频读取评论数上限
  var AUTO_START = false;               // 打开视频页是否自动开始（false=手动点）
  // ================================

  var PATH = '/aweme/v1/web/comment/publish';
  var CMT_LIST = '/aweme/v1/web/comment/list/';
  var QS = 'device_platform=webapp&aid=6383&channel=channel_pc_web&pc_client_type=1&version_code=170400&version_name=17.4.0';
  var DEDUP_KEY = 'dy_replied_cids';

  var running = false, failStreak = 0;
  var stats = { scanned: 0, replied: 0, skipped: 0, failed: 0 };

  function gc(k) {
    var m = document.cookie.match(new RegExp('(?:^|;\\s*)' + k + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function b64d(s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); }
  function b64e(b) { return btoa(String.fromCharCode.apply(null, new Uint8Array(b))); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function vidFromUrl() {
    var m = location.pathname.match(/\/video\/(\d+)/);
    return m ? m[1] : '';
  }
  function getDedup() {
    try { return JSON.parse(localStorage.getItem(DEDUP_KEY) || '[]'); } catch (e) { return []; }
  }
  function addDedup(cid) {
    var a = getDedup();
    if (a.indexOf(cid) >= 0) return;
    a.push(cid);
    try { localStorage.setItem(DEDUP_KEY, JSON.stringify(a.slice(-5000))); } catch (e) {}
  }
  function buildText(cm) {
    // 想按用户名定制就改这里，例如：return '@' + (cm.user||{}).nickname + ' ' + REPLY_TEXT;
    return REPLY_TEXT;
  }

  // ---- 面板 ----
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;' +
    'background:rgba(17,17,17,.94);color:#eee;font:12px/1.55 ui-monospace,Menlo,monospace;' +
    'padding:10px 12px;border-radius:10px;max-height:44vh;overflow:auto;white-space:pre-wrap;' +
    'box-shadow:0 6px 24px rgba(0,0,0,.5)';

  var bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;display:flex;gap:8px';
  function mkBtn(txt, bg, fn) {
    var b = document.createElement('div');
    b.textContent = txt;
    b.style.cssText = 'background:' + bg + ';color:#fff;font:600 14px/1 sans-serif;padding:12px 16px;' +
      'border-radius:22px;cursor:pointer;user-select:none';
    b.onclick = fn;
    return b;
  }
  var btnStart = mkBtn('开始扫描', '#fe2c55', function () { start(); });
  var btnClear = mkBtn('清去重', '#444', function () {
    localStorage.removeItem(DEDUP_KEY);
    log('已清空去重记录');
  });
  bar.appendChild(btnClear);
  bar.appendChild(btnStart);

  function mount() {
    if (!box.parentNode) document.body.appendChild(box);
    if (!bar.parentNode) document.body.appendChild(bar);
  }
  function log(s) { mount(); box.textContent += s + '\n'; box.scrollTop = box.scrollHeight; }
  function refreshStats() {
    btnStart.textContent = running ? '停止' : '开始扫描';
    log('——  scanned ' + stats.scanned + '  replied ' + stats.replied +
      '  skipped ' + stats.skipped + '  failed ' + stats.failed + '  ——');
  }

  // ---- 票据六头（当场读 cookie + HMAC）----
  async function ticketHeaders(ts) {
    var TK = gc('bd_ticket_guard_ticket') || gc('_bd_ticket_crypt_cookie');
    var TS = '';
    try { TS = JSON.parse(gc('bd_ticket_guard_tssign')).value; } catch (e) { TS = gc('bd_ticket_guard_tssign'); }
    var PUB = '';
    try { PUB = JSON.parse(gc('bd_ticket_guard_pubKey')).value; } catch (e) {}
    var AES = '';
    try { AES = JSON.parse(atob(gc('bd-web-sign-page-guard'))).aes_sign_safari; } catch (e) {}
    if (!TK || !TS) throw new Error('没票：先确认当前页面已登录抖音');

    var key = await crypto.subtle.importKey('raw', b64d(ECDH_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    var ps = b64e(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(
      'ticket=' + TK + '&path=' + PATH + '&timestamp=' + ts)));

    var cd = b64e(new TextEncoder().encode(JSON.stringify({
      ts_sign: TS, req_content: 'ticket,path,timestamp', req_sign: ps,
      timestamp: ts, aes_sign_safari: AES, t_trust: 1
    })));
    return {
      'bd-ticket-guard-ree-public-key': PUB,
      'bd-ticket-guard-web-version': '2',
      'bd-ticket-guard-web-sign-type': '1',
      'bd-ticket-guard-version': '2',
      'bd-ticket-guard-iteration-version': '1',
      'bd-ticket-guard-client-data': cd,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'Accept': 'application/json, text/plain, */*',
      'x-secsdk-csrf-token': 'DOWNGRADE',
      'uifid': gc('UIFID')
    };
  }

  // ---- 读当前视频评论（页面 fetch，SDK 自动补签）----
  async function readComments(awemeId) {
    var u = CMT_LIST + '?device_platform=webapp&aid=6383&channel=channel_pc_web' +
      '&aweme_id=' + awemeId + '&cursor=0&count=' + SCAN_LIMIT + '&item_type=0';
    var r = await fetch(u, { credentials: 'include', headers: { Accept: 'application/json' } });
    var t = await r.text();
    var j = {};
    try { j = JSON.parse(t); } catch (e) {}
    if (j.status_code && j.status_code !== 0) throw new Error('读评论 sc=' + j.status_code);
    return j.comments || [];
  }

  // ---- 发一条回复 ----
  async function replyOne(awemeId, cid, text) {
    var ts = Math.floor(Date.now() / 1000);
    var h = await ticketHeaders(ts);
    // 回复主楼：只带 reply_id，不带 reply_to_reply_id（楼中楼才带）
    var body = 'aweme_id=' + awemeId +
      '&reply_id=' + cid +
      '&text=' + encodeURIComponent(text) +
      '&text_extra=[]&comment_send_celltime=0&comment_video_celltime=0' +
      '&one_level_comment_rank=-1&paste_edit_method=non_paste';
    var r = await fetch(PATH + '?' + QS, {
      method: 'POST', credentials: 'include', headers: h, body: body
    });
    var t = await r.text();
    var j = {};
    try { j = JSON.parse(t); } catch (e) {}
    return { http: r.status, sc: j.status_code,
      guard: r.headers.get('bd-ticket-guard-result') || '-',
      cid: (j.comment || {}).cid || null,
      needVerify: !!r.headers.get('x-tt-verify-passport-decision'),
      raw: t.slice(0, 120) };
  }

  // ---- 主流程 ----
  async function start() {
    if (running) { running = false; log('已停止'); return; }
    var awemeId = vidFromUrl();
    if (!awemeId) { log('当前不是视频页，请先打开自己的视频'); return; }
    running = true; failStreak = 0;
    stats = { scanned: 0, replied: 0, skipped: 0, failed: 0 };
    mount();
    box.textContent = '';
    log('视频 ' + awemeId + '  文案「' + REPLY_TEXT + '」');
    log('ECDH_KEY ' + (ECDH_KEY ? ECDH_KEY.slice(0, 10) + '…' : '❌ 未填'));

    var dedup = getDedup();
    var comments;
    try {
      comments = await readComments(awemeId);
    } catch (e) {
      running = false; refreshStats(); log('读评论失败：' + e.message); return;
    }
    log('读到 ' + comments.length + ' 条评论');

    for (var i = 0; i < comments.length && running; i++) {
      if (stats.replied >= MAX_PER_VIDEO) { log('达到每视频上限 ' + MAX_PER_VIDEO); break; }
      var cm = comments[i];
      var cid = cm.cid;
      stats.scanned++;
      if (!cid || dedup.indexOf(cid) >= 0) { stats.skipped++; continue; }
      // 跳过自己发的评论
      try {
        var selfId = JSON.parse(localStorage.getItem('user_info') || '{}').uid;
        if (selfId && String((cm.user || {}).id) === String(selfId)) { stats.skipped++; continue; }
      } catch (e) {}

      var text = buildText(cm);
      log('回复 ' + cid + ' ← ' + ((cm.user || {}).nickname || '?') + '：' + String(cm.text || '').slice(0, 18));
      var r;
      try {
        r = await replyOne(awemeId, cid, text);
      } catch (e) {
        stats.failed++; failStreak++;
        log('  异常 ' + e.message);
      }
      if (r) {
        if (r.sc === 0 && r.cid) {
          stats.replied++; failStreak = 0;
          addDedup(cid); dedup.push(cid);
          log('  ✅ 成功 cid=' + r.cid);
        } else {
          stats.failed++; failStreak++;
          log('  ✗ HTTP ' + r.http + ' 守卫 ' + r.guard + ' sc ' + r.sc +
            (r.needVerify ? ' [需二次验证]' : '') + ' ' + r.raw);
        }
      }
      if (failStreak >= 3) { log('连续失败 3 次，自动停止（防连刷）'); running = false; break; }
      refreshStats();
      if (running) await sleep(INTERVAL_MS);
    }
    running = false;
    refreshStats();
    log('扫描完成');
  }

  if (document.body) mount();
  else setTimeout(mount, 500);
  if (AUTO_START) setTimeout(function () { start(); }, 1500);
})();
