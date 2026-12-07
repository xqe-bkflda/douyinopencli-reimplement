// ==UserScript==
// @name         抖音密钥导出（根治版 · 一次导出永久重签）
// @namespace    dy-export-key
// @version      1
// @description  导出浏览器跨域存储里的 EC 私钥 + ecdh_key，供纯 Node CLI 永久重签发评论，不再依赖每日新曲奇
// @match        *://*.douyin.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';
  if (window.__dy_export_loaded) return;
  window.__dy_export_loaded = true;

  var KEYS = ['s_sdk_crypt_sdk', 's_sdk_cert_key', 's_sdk_sign_data_key/web_protect'];

  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;' +
    'background:#111;color:#0f0;font:12px/1.5 ui-monospace,Menlo,monospace;padding:12px;' +
    'border-radius:10px;max-height:60vh;overflow:auto;white-space:pre-wrap;display:none';
  var btn = document.createElement('div');
  btn.textContent = '导出密钥';
  btn.style.cssText = 'position:fixed;right:14px;top:14px;z-index:2147483647;' +
    'background:#fe2c55;color:#fff;font:600 14px/1 sans-serif;padding:12px 16px;' +
    'border-radius:22px;cursor:pointer;user-select:none';
  function log(s) {
    if (!box.parentNode) document.body.appendChild(box);
    box.style.display = 'block';
    box.textContent += s + '\n';
    box.scrollTop = box.scrollHeight;
  }
  btn.onclick = function () { run().catch(function (e) { log('异常: ' + (e && e.stack || e)); }); };
  function mount() { if (!document.body) return setTimeout(mount, 300); document.body.appendChild(btn); }
  mount();

  function unwrap(raw) {
    if (!raw) return null;
    try { var o = JSON.parse(raw); return (o && 'data' in o) ? o.data : o; }
    catch (e) { return raw; }
  }
  function findPriv(o, depth) {
    if (!o || depth > 8) return '';
    if (typeof o === 'string') {
      if (o.indexOf('PRIVATE KEY') >= 0) return o;
      try { return findPriv(JSON.parse(o), depth + 1); } catch (e) { return ''; }
    }
    if (typeof o === 'object') {
      for (var k in o) {
        if (/private/i.test(k) && typeof o[k] === 'string' && o[k].indexOf('PRIVATE KEY') >= 0) return o[k];
        var r = findPriv(o[k], depth + 1);
        if (r) return r;
      }
    }
    return '';
  }
  function findEcdh(o, depth) {
    if (!o || depth > 8) return '';
    if (typeof o === 'string') {
      try { return findEcdh(JSON.parse(o), depth + 1); } catch (e) { return ''; }
    }
    if (typeof o === 'object') {
      for (var k in o) {
        if (/ecdh/i.test(k) && typeof o[k] === 'string' && o[k].length > 20) return o[k];
        var r = findEcdh(o[k], depth + 1);
        if (r) return r;
      }
    }
    return '';
  }

  async function readStore(w) {
    var out = {};
    for (var i = 0; i < KEYS.length; i++) {
      var k = KEYS[i];
      try { var raw = w.localStorage.getItem(k); if (raw) out[k] = unwrap(raw); } catch (e) {}
    }
    try {
      var db = await new Promise(function (res, rej) {
        var q = w.indexedDB.open('secure-store');
        q.onsuccess = function () { res(q.result); };
        q.onerror = function () { rej(q.error); };
      });
      var names = [].slice.call(db.objectStoreNames);
      for (var n = 0; n < names.length; n++) {
        var rows = await new Promise(function (res) {
          var t = db.transaction(names[n], 'readonly').objectStore(names[n]).getAll();
          t.onsuccess = function () { res(t.result); };
          t.onerror = function () { res([]); };
        });
        out['idb:' + names[n]] = rows.map(function (r) {
          return unwrap(r && typeof r === 'object' && ('value' in r) ? r.value : r);
        });
      }
    } catch (e) { out.idbErr = String(e); }
    return out;
  }

  async function run() {
    if (!box.parentNode) document.body.appendChild(box);
    box.textContent = '';
    var all = {};
    try { all.self = await readStore(window); } catch (e) { all.selfErr = String(e); }
    try {
      var f = document.createElement('iframe');
      f.src = 'https://' + location.hostname + '/ucenter/security/storage-bridge/index.html';
      f.style.display = 'none';
      document.body.appendChild(f);
      await new Promise(function (r) { f.onload = r; setTimeout(r, 3000); });
      all.bridge = await readStore(f.contentWindow);
      f.remove();
    } catch (e) { all.bridgeErr = String(e); }

    log('=== 存储快照（截断） ===');
    log(JSON.stringify(all).slice(0, 1500));
    var priv = findPriv(all, 0);
    var ecdh = findEcdh(all, 0);
    log('私钥: ' + (priv ? priv.slice(0, 44) + '… (' + priv.length + ')' : '❌未找到'));
    log('ecdh: ' + (ecdh ? ecdh.slice(0, 44) + '… (' + ecdh.length + ')' : '❌未找到'));
    if (!priv && !ecdh) {
      log('读不到。请先登录抖音，然后直接打开这个页面再点导出：');
      log('https://www.douyin.com/ucenter/security/storage-bridge/index.html');
      log('如果 www 读不到，再试 https://live.douyin.com/ucenter/security/storage-bridge/index.html');
      return;
    }
    var dump = { ec_privateKey: priv, ecdh_key: ecdh, raw: all, host: location.hostname };
    var s = JSON.stringify(dump);
    var ta = document.createElement('textarea');
    ta.value = s; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); log('✅ 已复制完整密钥 JSON 到剪贴板'); }
    catch (e) { log('复制失败，手动选中下面文本：\n' + s); }
    document.body.removeChild(ta);
  }
})();
