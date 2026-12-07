/* 抖音登录材料导出（浏览器控制台版）
 * 用法：浏览器打开抖音并登录 → F12 → Console → 粘贴本文件全部内容 → 回车
 * 输出会自动复制到剪贴板，把内容整段发给 AI 即可。
 * 若控制台提示 "allow pasting"，先输入 allow pasting 回车，再粘贴。
 */
(async function DYConsoleExport() {
  'use strict';
  var OUT = {
    __format: 'douyin-console-export/v1',
    ts: Date.now(),
    host: location.host,
    url: location.href,
    ua: navigator.userAgent,
    screen: screen.width + 'x' + screen.height,
    cookie: document.cookie,
    localStorage: {},
    indexedDB: {},
    bridgeLocalStorage: {},
    bridgeIndexedDB: {},
    notes: []
  };

  /* 1. localStorage —— ticket / ts_sign / 私钥 / ecdh_key 都在这里 */
  try {
    var RE = /security|ticket|webid|uid|fpk|odin|session|auth|dtrait|ab_version|web_protect|crypt|sysinfo/i;
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (RE.test(k)) OUT.localStorage[k] = localStorage.getItem(k);
    }
  } catch (e) { OUT.notes.push('localStorage: ' + e); }

  /* 2. HttpOnly cookie 提示 —— JS 读不到，给 AI 时按需补 Network 的 Cookie 头 */
  var ck = OUT.cookie || '';
  var need = ['sessionid', 'sessionid_ss', 'sid_tt', 'webid', 'web_sign_token', 'ttwid'];
  var miss = need.filter(function (n) { return ck.indexOf(n + '=') < 0; });
  if (miss.length) {
    OUT.notes.push('HttpOnly cookie 读不到: ' + miss.join(',') +
      '。若 AI 说会话无效，请到 Network 面板点任意 www.douyin.com 请求，复制 Request Headers 里整行 cookie: 一起贴过去。');
  }

  /* 3. IndexedDB —— secure-store / cryptvalues */
  async function dumpDB(win, slot) {
    var idb = win.indexedDB;
    if (!idb) return;
    var dbs = [];
    try { dbs = await idb.databases(); }
    catch (e) { dbs = [{ name: 'secure-store' }]; }
    for (var d = 0; d < dbs.length; d++) {
      var name = dbs[d].name;
      if (!name || !/secure|crypt|security/i.test(name)) continue;
      var db;
      try {
        db = await new Promise(function (res, rej) {
          var q = idb.open(name);
          q.onsuccess = function () { res(q.result); };
          q.onerror = function () { rej(q.error); };
        });
      } catch (e) { continue; }
      var stores = [].slice.call(db.objectStoreNames);
      var data = {};
      for (var s = 0; s < stores.length; s++) {
        try {
          var rows = await new Promise(function (res) {
            var t = db.transaction(stores[s], 'readonly').objectStore(stores[s]).getAll();
            t.onsuccess = function () { res(t.result); };
            t.onerror = function () { res([]); };
          });
          data[stores[s]] = rows;
        } catch (e) { data[stores[s]] = 'ERR: ' + e; }
      }
      db.close();
      OUT[slot][name] = data;
    }
  }
  try { await dumpDB(window, 'indexedDB'); } catch (e) { OUT.notes.push('indexedDB: ' + e); }

  /* 4. storage-bridge 跨域存储 */
  try {
    var f = document.createElement('iframe');
    f.src = 'https://' + location.hostname + '/ucenter/security/storage-bridge/index.html';
    f.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px';
    document.body.appendChild(f);
    await new Promise(function (r) { f.onload = r; setTimeout(r, 2500); });
    var w = f.contentWindow;
    try {
      for (var j = 0; j < w.localStorage.length; j++) {
        var bk = w.localStorage.key(j);
        OUT.bridgeLocalStorage[bk] = w.localStorage.getItem(bk);
      }
    } catch (e) { OUT.notes.push('bridge.localStorage: ' + e); }
    try { await dumpDB(w, 'bridgeIndexedDB'); } catch (e) { OUT.notes.push('bridge.indexedDB: ' + e); }
    f.remove();
  } catch (e) { OUT.notes.push('bridge: ' + e); }

  var text = JSON.stringify(OUT, null, 2);
  console.log('===== 抖音登录材料（整段复制发给 AI）=====');
  console.log(text);
  var copied = false;
  try { if (typeof copy === 'function') { copy(text); copied = true; } } catch (e) {}
  if (!copied) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px';
      document.body.appendChild(ta); ta.select();
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {}
  }
  console.log(copied ? '✅ 已自动复制到剪贴板，直接粘贴给 AI。' : '⚠️ 自动复制失败，请手动选中上面的输出复制。');
  return OUT;
})();
